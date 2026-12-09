// AES-44 review: an alias of our own zone that leads out of our zones (CNAME or DNAME) is followed at the upstream only for a client that may
// use the recursion. A client that may not gets the alias as it is, and no lookup is made for it. A fake upstream counts what it is asked.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

for (const name of Object.keys(process.env)) if (name.startsWith('ODIN_')) delete process.env[name];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-alias-'));
fs.writeFileSync(path.join(folder, 'settings.json'), '{}');
const UPSTREAM = 53601;
process.env.ODIN_SETTINGS_FILE = path.join(folder, 'settings.json');
process.env.ODIN_NS_UPSTREAM = `127.0.0.1:${UPSTREAM}`;
process.env.ODIN_NS_UPSTREAM_TIMEOUT = '500';
process.env.ODIN_NS_UPSTREAM_TRIES = '1';

const named = require('njord-ns-server');
const zoneService = require('../services/serverService/zoneService');

const soa = { host: 'ns1.own.test', admin: 'hostmaster.own.test', serial: 1, refresh: 3600, retry: 600, expire: 604800, ttl: 3600 };
const record = (name, type, data) => ({ name, type, data, ttl: null });
const zone = zoneService.buildZone({ name: 'own.test', ttl: 300, soa }, [
    record('own.test', 'NS', { target: 'ns1.own.test' }),
    record('away.own.test', 'CNAME', { target: 'host.example.net' }),
    record('inside.own.test', 'CNAME', { target: 'www.own.test' }),
    record('www.own.test', 'A', { target: '192.0.2.5' }),
    record('d.own.test', 'DNAME', { target: 'target.example.net' }),
]);

const asked = [];
const upstream = named.createServer();
upstream.on('query', (q) => {
    asked.push(q.name().toLowerCase());
    if (q.type() === 'A') q.addAnswer(q.name(), new named.ARecord('198.51.100.7'), 60);
    upstream.send(q);
});

function query(name) {
    const labels = name.split('.').flatMap((label) => [Buffer.from([label.length]), Buffer.from(label)]);
    const buf = Buffer.concat([Buffer.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...labels, Buffer.from([0, 0, 1, 0, 1])]);
    return named.Query.createQuery(named.Query.parse({ buf }, { address: '127.0.0.1', port: 1 }));
}
const shape = (q) => q._answers.map((a) => `${a.rdata.constructor.name.replace('Record', '')} ${a.rdata.target}`);

before(async () => {
    zoneService.replaceZones([zone]);
    await new Promise((resolve) => upstream.listen(UPSTREAM, '127.0.0.1', resolve));
});
after(async () => {
    await new Promise((resolve) => upstream.close(resolve));
    fs.rmSync(folder, { recursive: true, force: true });
});

test('a client that may recurse gets the alias followed out of the zone', async () => {
    asked.length = 0;
    const q = query('away.own.test');
    assert.equal(await zoneService.resolve(q, true), 'zones');
    assert.deepEqual(shape(q), ['CNAME host.example.net', 'A 198.51.100.7']);
    assert.deepEqual(asked, ['host.example.net']);
});

test('a client that may not recurse gets the CNAME as it is, and the upstream is not asked', async () => {
    asked.length = 0;
    const q = query('away.own.test');
    assert.equal(await zoneService.resolve(q, false), 'zones');
    assert.deepEqual(shape(q), ['CNAME host.example.net']);
    assert.deepEqual(asked, []);
});

test('the same for a name below a DNAME', async () => {
    asked.length = 0;
    const denied = query('x.d.own.test');
    await zoneService.resolve(denied, false);
    assert.deepEqual(shape(denied), ['DNAME target.example.net', 'CNAME x.target.example.net']);
    assert.deepEqual(asked, []);
    const allowed = query('x.d.own.test');
    await zoneService.resolve(allowed, true);
    assert.deepEqual(asked, ['x.target.example.net']);
});

test('an alias that stays inside our zones is answered in full for every client', async () => {
    asked.length = 0;
    const q = query('inside.own.test');
    await zoneService.resolve(q, false);
    assert.deepEqual(shape(q), ['CNAME www.own.test', 'A 192.0.2.5']);
    assert.deepEqual(asked, []);
});
