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

test('a wrong rules value hidden by the environment: other saves keep it in the file, so a restart without the environment still fails closed', () => {
    const wrong = JSON.stringify({ nsForwardRules: { 'corp.example': '10.0.0.53' } });
    const body = 'console.log(JSON.stringify([await ask("www.example.org"), config.isUnreadable("nsForwardRules"), config.unreadableSettings.has("nsForwardRules")])); config.update({ nsCacheMaxEntries: 5000 });';
    const first = run(wrong, { ODIN_NS_FORWARD: 'x.example=127.0.0.1:53591' }, body);
    assert.equal(first.stdout, '[0,false,true]', first.stderr.slice(0, 300)); // the environment is read; the file is still known to be wrong
    assert.deepEqual(JSON.parse(first.file).nsForwardRules, { 'corp.example': '10.0.0.53' }, 'the wrong value stayed in the file');
    // the restart without the environment, on the file the first run left behind
    const second = run(first.file, {}, 'console.log(JSON.stringify([await ask("www.example.org"), await ask("hr.corp.example"), asked.length]));');
    assert.equal(second.stdout, '[2,2,0]', second.stderr.slice(0, 300));
});

test('a file that is not JSON, with the environment set: saving is refused (the file is not fixed by it) and the file is not rewritten', () => {
    const result = run('{ not json', { ODIN_NS_FORWARD: 'x.example=127.0.0.1:53591' },
        'try { config.update({ nsCacheMaxEntries: 5000 }); console.log("saved"); } catch (err) { console.log(JSON.stringify([err.details.nsForwardRules])); }');
    assert.match(result.stdout, /Fix the settings file/);
    assert.equal(result.file, '{ not json');
});
