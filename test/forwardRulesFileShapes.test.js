// AES-44 review: a settings file whose JSON root is not an object, and a wrong rules value that the environment hides for now.
// Run as child processes: the settings file is read once, when the module is loaded.
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const script = (body) => `
const named = require('njord-ns-server');
const config = require('${path.join(__dirname, '../config/config').replace(/\\/g, '/')}');
const search = require('${path.join(__dirname, '../services/serverService/searchService').replace(/\\/g, '/')}');
const up = named.createServer(); const asked = [];
up.on('query', (q) => { asked.push(q.name()); if (q.type() === 1) q.addAnswer(q.name(), new named.ARecord('192.0.2.1'), 60); up.send(q); });
const ask = async (name) => { const labels = name.split('.').flatMap((l) => [Buffer.from([l.length]), Buffer.from(l)]);
  const buf = Buffer.concat([Buffer.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...labels, Buffer.from([0, 0, 1, 0, 1])]);
  const q = named.Query.createQuery(named.Query.parse({ buf }, { address: '127.0.0.1', port: 1 })); await search.resolve(q); return q._flags.rcode; };
up.listen(53591, '127.0.0.1', async () => { try { ${body} } finally { up.close(); } });`;

function run(file, env, body) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-forward-shapes-'));
    const settings = path.join(folder, 'settings.json');
    fs.writeFileSync(settings, file);
    const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('ODIN_')));
    const result = spawnSync(process.execPath, ['-e', script(body)], {
        cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 30000,
        env: { ...clean, ODIN_SETTINGS_FILE: settings, ODIN_NS_UPSTREAM: '127.0.0.1:53591', ODIN_NS_UPSTREAM_TIMEOUT: '500', ODIN_NS_UPSTREAM_TRIES: '1', ...env },
    });
    const out = { status: result.status, stdout: result.stdout.trim(), stderr: result.stderr, file: fs.readFileSync(settings, 'utf8') };
    fs.rmSync(folder, { recursive: true, force: true });
    return out;
}

test('a JSON root that is not an object, or a rules list with an item that is not text, loses the rules: every forwarded name fails, nothing reaches the default upstream', () => {
    for (const file of ['[]', 'null', '5', '"text"', '["corp.example=10.0.0.53"]', '{"nsForwardRules":[{"corp.example":"10.0.0.53"}]}', '{"nsForwardRules":["ok.example=10.0.0.1",null]}', '{"nsForwardRules":[7]}']) {
        const result = run(file, {}, 'console.log(JSON.stringify([await ask("www.example.org"), await ask("hr.corp.example"), asked.length]));');
        assert.equal(result.stdout, '[2,2,0]', `${file}: ${result.stderr.slice(0, 200)}`);
    }
});

test('a wrong rules value in the file with a good environment value: still fails closed, other saves keep the wrong value in the file', () => {
    const wrong = JSON.stringify({ nsForwardRules: { 'corp.example': '10.0.0.53' } });
    const body = 'console.log(JSON.stringify([await ask("www.example.org"), config.isUnreadable("nsForwardRules"), config.unreadableSettings.has("nsForwardRules")])); config.update({ nsCacheMaxEntries: 5000 });';
    const first = run(wrong, { ODIN_NS_FORWARD: 'x.example=127.0.0.1:53591' }, body);
    assert.equal(first.stdout, '[2,true,true]', first.stderr.slice(0, 300)); // a wrong file is not made right by the environment (AES-44 review): fail closed
    assert.deepEqual(JSON.parse(first.file).nsForwardRules, { 'corp.example': '10.0.0.53' }, 'the wrong value stayed in the file');
    // the restart without the environment, on the file the first run left behind
    const second = run(first.file, {}, 'console.log(JSON.stringify([await ask("www.example.org"), await ask("hr.corp.example"), asked.length]));');
    assert.equal(second.stdout, '[2,2,0]', second.stderr.slice(0, 300));
});

test('a file that is not JSON, with a good environment value: fails closed too; saving is refused (the file is not fixed by it) and the file is not rewritten', () => {
    const result = run('{ not json', { ODIN_NS_FORWARD: 'x.example=127.0.0.1:53591' },
        'try { config.update({ nsCacheMaxEntries: 5000 }); console.log("saved"); } catch (err) { console.log(JSON.stringify([err.details.nsForwardRules])); }');
    assert.match(result.stdout, /Fix the settings file/);
    assert.equal(result.file, '{ not json');
});

// A child that only loads the settings: cheap, so every form can be tried
function probe(file, env) {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-forward-probe-'));
    const settings = path.join(folder, 'settings.json');
    fs.writeFileSync(settings, file);
    const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('ODIN_')));
    const result = spawnSync(process.execPath, ['-e', `process.stdout.write(String(require('${path.join(__dirname, '../config/config').replace(/\\/g, '/')}').isUnreadable('nsForwardRules')))`], {
        cwd: path.join(__dirname, '..'), encoding: 'utf8', timeout: 30000, env: { ...clean, ODIN_SETTINGS_FILE: settings, ...env },
    });
    fs.rmSync(folder, { recursive: true, force: true });
    return result.stdout;
}

test('one wrong entry anywhere makes the whole setting unreadable, from the file or the environment: nothing is salvaged', () => {
    const forms = ['bad.example=not-an-address', 'corp.example', 'typo.example 10.0.0.53', 'colon.example:10.0.0.53', 'semi.example;10.0.0.53',
        '"quoted.example"=10.0.0.53', "'single.example'=10.0.0.53", 'https://url.example/=10.0.0.53', '*.wild.example=10.0.0.53', 'büro.example 10.0.0.53',
        '=10.0.0.1', 'two words.example=10.0.0.1', 'a.example=10.0.0.1;b', 'dup.example=10.0.0.1,DUP.example=10.0.0.2'];
    for (const form of forms) {
        // one good rule first, the wrong entry next to it
        const list = ['ok.example=127.0.0.1:53591', ...form.split(/,(?=DUP)/)];
        assert.equal(probe(JSON.stringify({ nsForwardRules: list }), {}), 'true', `file: ${form}`);
        assert.equal(probe('{}', { ODIN_NS_FORWARD: list.join(',') }), 'true', `environment: ${form}`);
    }
    assert.equal(probe('{}', {}), 'false');
    assert.equal(probe(JSON.stringify({ nsForwardRules: ['ok.example=127.0.0.1:53591'] }), {}), 'false');
});

test('wrong entries really fail every name (the behaviour, for three forms)', () => {
    const body = 'console.log(JSON.stringify([await ask("www.example.org"), await ask("hr.ok.example"), asked.length]));';
    for (const form of ['typo.example 10.0.0.53', '"quoted.example"=10.0.0.53', 'bad.example=not-an-address']) {
        const file = run(JSON.stringify({ nsForwardRules: ['ok.example=127.0.0.1:53591', form] }), {}, body);
        assert.equal(file.stdout, '[2,2,0]', `file: ${form}: ${file.stderr.slice(0, 200)}`);
    }
    const environment = run('{}', { ODIN_NS_FORWARD: 'ok.example=127.0.0.1:53591,bad.example' }, body);
    assert.equal(environment.stdout, '[2,2,0]', environment.stderr.slice(0, 200));
});

test('a good rule list works, from the file and from the environment', () => {
    const body = 'console.log(JSON.stringify([await ask("www.example.org"), await ask("hr.ok.example"), asked.length]));';
    // 4 questions: with rules the alias chain is walked first, so each name is asked for its CNAME and then for the address
    assert.equal(run(JSON.stringify({ nsForwardRules: ['ok.example=127.0.0.1:53591'] }), {}, body).stdout, '[0,0,4]');
    assert.equal(run('{}', { ODIN_NS_FORWARD: 'ok.example=127.0.0.1:53591' }, body).stdout, '[0,0,4]');
});

test('the same key twice in the settings file: which one was meant is not known, so it fails closed', () => {
    const file = '{ "nsForwardRules": ["a.example=127.0.0.1:53591"], "nsCacheMaxEntries": 100, "nsForwardRules": [] }';
    const result = run(file, {}, 'console.log(JSON.stringify([await ask("www.example.org"), asked.length]));');
    assert.equal(result.stdout, '[2,0]', result.stderr.slice(0, 200));
});

test('both sources are checked: a wrong saved list is not made right by a good environment value (and the other way round)', () => {
    const good = 'ok.example=127.0.0.1:53591';
    assert.equal(probe(JSON.stringify({ nsForwardRules: ['wrong entry'] }), { ODIN_NS_FORWARD: good }), 'true');
    assert.equal(probe(JSON.stringify({ nsForwardRules: [good] }), { ODIN_NS_FORWARD: 'wrong entry' }), 'true');
    assert.equal(probe(JSON.stringify({ nsForwardRules: [good] }), { ODIN_NS_FORWARD: good }), 'false');
});

test('a key written twice is found by what it decodes to, also when it is spelled with escapes', () => {
    const rules = '["a.example=127.0.0.1:53591"]';
    for (const file of [
        `{ "nsForwardRules": ${rules}, "nsForward\\u0052ules": [] }`,
        `{ "nsForward\\u0052ules": ${rules}, "nsForwardRules": [] }`,
        `{ "\\u006esForwardRules": ${rules}, "\\u006EsForwardRules": ${rules} }`,
        `{ "other": {"nsForwardRules": 1}, "nsForwardRules": ${rules}, "nsForwardRules": ${rules} }`,
    ]) assert.equal(probe(file, {}), 'true', file);
    // the same name deeper inside, or in a string, is not the key of the setting
    assert.equal(probe(`{ "other": {"nsForwardRules": 1}, "text": "\\"nsForwardRules\\": 2", "nsForwardRules": ${rules} }`, {}), 'false');
});
