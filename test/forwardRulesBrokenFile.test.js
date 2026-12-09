// AES-44 review: a settings file that is not JSON loses every setting, among them the forwarding rules: nobody can tell which names
// were private, so every forwarded name fails until the rules are set again, and an unrelated save does not hide that.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

for (const name of Object.keys(process.env)) if (name.startsWith('ODIN_')) delete process.env[name];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-forward-brokenfile-'));
const DEFAULT = 53581;
fs.writeFileSync(path.join(folder, 'settings.json'), '{ "nsForwardRules": ["corp.example=10.0.0.53"], ');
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

test('a settings file that is not JSON: every forwarded name fails, nothing reaches the default upstream', async () => {
    assert.ok(config.unreadableSettings.has('nsForwardRules'));
    for (const name of ['hr.corp.example', 'www.example.org']) assert.equal((await ask(name))._flags.rcode, 2, name);
    assert.deepEqual(asked, []);
});

test('an unrelated save is refused until the rules are set in it; setting them repairs the file', async () => {
    assert.throws(() => config.update({ nsCacheMaxEntries: 5000 }), (err) => /not known/.test(err.details.nsForwardRules));
    assert.ok(config.unreadableSettings.has('nsForwardRules'));
    config.update({ nsCacheMaxEntries: 5000, nsForwardRules: [] });
    assert.equal(config.unreadableSettings.has('nsForwardRules'), false);
    assert.deepEqual(JSON.parse(fs.readFileSync(process.env.ODIN_SETTINGS_FILE, 'utf8')), { nsCacheMaxEntries: 5000, nsForwardRules: [] });
    searchService.clearCache();
    assert.equal((await ask('www.example.org'))._flags.rcode, 0);
});
