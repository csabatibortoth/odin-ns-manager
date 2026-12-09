// AES-44 review: a settings file whose nsForwardRules has a wrong shape ({"corp.example": "10.0.0.53"}) can not tell which names are
// private. Then every name that is not an own zone fails (the user's decision), nothing goes to the default upstream, and setting the
// rules again repairs it. A small DNS server plays the default upstream; no network, no database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

for (const name of Object.keys(process.env)) if (name.startsWith('ODIN_')) delete process.env[name];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-forward-unreadable-'));
const DEFAULT = 53571;
fs.writeFileSync(path.join(folder, 'settings.json'), JSON.stringify({ nsForwardRules: { 'corp.example': '10.0.0.53' } }));
process.env.ODIN_SETTINGS_FILE = path.join(folder, 'settings.json');
process.env.ODIN_NS_UPSTREAM = `127.0.0.1:${DEFAULT}`;
process.env.ODIN_NS_UPSTREAM_TIMEOUT = '500';
process.env.ODIN_NS_UPSTREAM_TRIES = '1';

const named = require('njord-ns-server');
const config = require('../config/config');
const searchService = require('../services/serverService/searchService');

const asked = [];
const upstream = named.createServer();
upstream.on('query', (q) => {
    asked.push(q.name().toLowerCase());
    if (q.type() === 'A') q.addAnswer(q.name(), new named.ARecord('192.0.2.1'), 60);
    upstream.send(q);
});

function query(name) {
    const labels = name.split('.').flatMap((label) => [Buffer.from([label.length]), Buffer.from(label)]);
    const buf = Buffer.concat([Buffer.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...labels, Buffer.from([0, 0, 1, 0, 1])]);
    return named.Query.createQuery(named.Query.parse({ buf }, { address: '127.0.0.1', port: 1 }));
}
const ask = async (name) => {
    const q = query(name);
    await searchService.resolve(q);
    return q;
};

before(() => new Promise((resolve) => upstream.listen(DEFAULT, '127.0.0.1', resolve)));
after(async () => {
    await new Promise((resolve) => upstream.close(resolve));
    fs.rmSync(folder, { recursive: true, force: true });
});

test('an unreadable rules setting makes every forwarded name fail, and nothing reaches the default upstream', async () => {
    assert.ok(config.unreadableSettings.has('nsForwardRules'));
    for (const name of ['hr.corp.example', 'www.example.org']) {
        const q = await ask(name);
        assert.equal(q._flags.rcode, 2, name);
        assert.deepEqual(q._answers, [], name);
    }
    assert.deepEqual(asked, []);
});

test('saving another setting does not erase the wrong value: a restart still finds it wrong (AES-44 review)', async () => {
    config.update({ nsCacheMaxEntries: 5000 });
    assert.ok(config.unreadableSettings.has('nsForwardRules'), 'still unreadable');
    const saved = JSON.parse(fs.readFileSync(process.env.ODIN_SETTINGS_FILE, 'utf8'));
    assert.deepEqual(saved.nsForwardRules, { 'corp.example': '10.0.0.53' }, 'the file still holds the wrong value');
    assert.equal(saved.nsCacheMaxEntries, 5000);
    assert.equal((await ask('www.example.org'))._flags.rcode, 2);
    assert.deepEqual(asked, []);
});

test('setting the rules again repairs it: the default upstream answers the other names', async () => {
    config.update({ nsForwardRules: [] });
    assert.equal(config.unreadableSettings.has('nsForwardRules'), false);
    searchService.clearCache();
    const q = await ask('www.example.org');
    assert.equal(q._flags.rcode, 0);
    assert.deepEqual(q._answers.map((a) => a.rdata.target), ['192.0.2.1']);
    assert.deepEqual(JSON.parse(fs.readFileSync(process.env.ODIN_SETTINGS_FILE, 'utf8')).nsForwardRules, [], 'the file holds the rules now');
});
