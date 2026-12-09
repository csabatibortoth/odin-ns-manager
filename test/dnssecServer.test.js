// AES-34, AES-36: DNSSEC through the real server process. A zone is switched on over the API (its key is stored
// encrypted), and a query with the DO flag then gets signatures; one without it does not; a server that has lost
// its key answers SERVFAIL for the zone instead of serving it unsigned. Needs MongoDB (or ODIN_TEST_MONGO), else skipped.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

const mongoose = require('mongoose');

const ROOT = path.resolve(__dirname, '..');
const MONGO = process.env.ODIN_TEST_MONGO || 'mongodb://127.0.0.1:27017';
const DB = `odin_test_dnssec_${process.pid}`;
const soa = { host: 'ns1.example.test', admin: 'hostmaster.example.test', serial: 1, refresh: 3600, retry: 600, expire: 604800, ttl: 300 };
const KEY = crypto.randomBytes(32).toString('base64');

let up = false;
let zoneId;
const servers = [];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-dnssec-'));

const freePort = () => new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
        const { port } = probe.address();
        probe.close(() => resolve(port));
    });
});

async function start(name, extra) {
    const dns = await freePort();
    const http = await freePort();
    const dir = path.join(folder, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'settings.json'), '{}');
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (key.startsWith('ODIN_') || key.startsWith('FREYA_')) delete env[key];
    Object.assign(env, {
        ODIN_SETTINGS_FILE: path.join(dir, 'settings.json'), ODIN_LOG_FOLDER: dir, ODIN_DB_ADDRESS: '127.0.0.1', ODIN_DB_NAME: DB, ODIN_DB_USER: '', ODIN_DB_PWD: '',
        ODIN_NS_PORT: String(dns), ODIN_NS_ADDRESS: '127.0.0.1', ODIN_HTTP_PORT: String(http), ODIN_AUTH_ENABLED: 'false', ODIN_DOCS_ENABLED: 'false',
        ODIN_NS_ZONE_REFRESH: '1', ODIN_NS_UPSTREAM: '127.0.0.1:9', ODIN_NS_QUERY_LOG_ENABLED: 'false', ODIN_NS_RATE_LIMIT_ENABLED: 'false', ...extra,
    });
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: 'ignore' });
    servers.push(child);
    for (let i = 0; i < 80; i++) {
        if (await fetch(`http://127.0.0.1:${http}/api/service/status`).then((r) => r.ok).catch(() => false)) return { dns, http };
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`the server ${name} did not start`);
}

const wire = (name) => Buffer.concat([...name.split('.').filter(Boolean).map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);
const TYPES = { A: 1, MX: 15, DNSKEY: 48 };
// a query; edns: 0 none, else the UDP size of the OPT record with DO set
function question(name, type, edns) {
    const head = Buffer.from([0x12, 0x34, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, edns ? 1 : 0]);
    const q = Buffer.concat([wire(name), Buffer.from([0, TYPES[type], 0, 1])]);
    const opt = edns ? Buffer.from([0, 0, 41, edns >> 8, edns & 255, 0, 0, 0x80, 0, 0, 0]) : Buffer.alloc(0);
    return Buffer.concat([head, q, opt]);
}
function ask(dns, name, type, edns) {
    return new Promise((resolve, reject) => {
        const socket = dgram.createSocket('udp4');
        const timer = setTimeout(() => { socket.close(); reject(new Error('no answer')); }, 4000);
        socket.on('message', (message) => { clearTimeout(timer); socket.close(); resolve(message); });
        socket.send(question(name, type, edns), dns, '127.0.0.1');
    });
}
// the types of the records of a message (answer, authority), by walking the sections
function types(message) {
    const skip = (at) => { while (message[at] !== 0) { if ((message[at] & 0xc0) === 0xc0) return at + 2; at += message[at] + 1; } return at + 1; };
    let at = skip(12) + 4;
    const out = [];
    const total = message.readUInt16BE(6) + message.readUInt16BE(8);
    for (let i = 0; i < total; i++) {
        at = skip(at);
        out.push(message.readUInt16BE(at));
        at += 10 + message.readUInt16BE(at + 8);
    }
    return out;
}
const rcode = (message) => message[3] & 0x0f;
const settle = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

before(async () => {
    try {
        await mongoose.connect(`${MONGO}/${DB}`, { serverSelectionTimeoutMS: 1500 });
        up = true;
    } catch {
        return;
    }
    const now = new Date();
    const zone = await mongoose.connection.collection('zones').insertOne({ name: 'example.test', ttl: 300, active: true, soa, createdAt: now, updatedAt: now });
    zoneId = String(zone.insertedId);
    await mongoose.connection.collection('records').insertMany([
        { zone: zone.insertedId, name: 'example.test', type: 'NS', ttl: null, data: { target: 'ns1.example.test' }, active: true, createdAt: now, updatedAt: now },
        { zone: zone.insertedId, name: 'ns1.example.test', type: 'A', ttl: null, data: { target: '192.0.2.53' }, active: true, createdAt: now, updatedAt: now },
        { zone: zone.insertedId, name: 'www.example.test', type: 'A', ttl: null, data: { target: '192.0.2.2' }, active: true, createdAt: now, updatedAt: now },
    ]);
});
after(async () => {
    for (const child of servers) child.kill('SIGTERM');
    await settle(500);
    if (up) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    fs.rmSync(folder, { recursive: true, force: true });
});
const withDb = (name, fn) => test(name, async (ctx) => {
    if (!up) return ctx.skip('no MongoDB');
    await fn();
});

withDb('switched on over the API: signatures for DO, none without, the key is never in the status or in plain in the database', async () => {
    const { dns, http } = await start('on', { ODIN_DNSSEC_KEY: KEY });
    assert.deepEqual(types(await ask(dns, 'www.example.test', 'A', 1232)), [1], 'off by default: not signed');
    const res = await fetch(`http://127.0.0.1:${http}/api/zones/${zoneId}/dnssec`, { method: 'POST' });
    assert.equal(res.status, 201);
    const status = await res.json();
    assert.equal(status.enabled, true);
    assert.match(status.keys[0].ds, /^example\.test\. IN DS \d+ 13 2 [0-9A-F]{64}$/);
    assert.ok(!JSON.stringify(status).includes('PRIVATE'));
    const stored = (await mongoose.connection.collection('zonekeys').findOne({})).keys[0];
    assert.ok(!String(stored.secret).includes('PRIVATE') && stored.secret.startsWith('v1.'), 'encrypted');
    await settle(2500); // the zone is read again (refresh 1 s)

    assert.deepEqual(types(await ask(dns, 'www.example.test', 'A', 1232)), [1, 46], 'DO: the set and its signature');
    assert.deepEqual(types(await ask(dns, 'www.example.test', 'A', 0)), [1], 'no EDNS: unsigned');
    const dnskey = types(await ask(dns, 'example.test', 'DNSKEY', 1232));
    assert.deepEqual(dnskey, [48, 46]);
    const missing = await ask(dns, 'nothere.example.test', 'A', 1232);
    assert.equal(rcode(missing), 3);
    assert.ok(types(missing).filter((type) => type === 47).length >= 1 && types(missing).includes(46), 'NSEC and RRSIG in the denial');
});

withDb('a server without the key answers SERVFAIL for a signed zone, never unsigned', async () => {
    const { dns } = await start('lost', {});
    await settle(500);
    for (const edns of [0, 1232]) assert.equal(rcode(await ask(dns, 'www.example.test', 'A', edns)), 2, `edns ${edns}`);
});

withDb('switched off again: unsigned and served as before', async () => {
    const { dns, http } = await start('off', { ODIN_DNSSEC_KEY: KEY });
    const res = await fetch(`http://127.0.0.1:${http}/api/zones/${zoneId}/dnssec`, { method: 'DELETE' });
    assert.ok(res.status < 300, String(res.status));
    await settle(2500);
    assert.deepEqual(types(await ask(dns, 'www.example.test', 'A', 1232)), [1]);
});

withDb('the keys change without the zone changing (a failure after the key write): the refresh still follows', async () => {
    const { dns, http } = await start('late', { ODIN_DNSSEC_KEY: KEY });
    assert.ok((await fetch(`http://127.0.0.1:${http}/api/zones/${zoneId}/dnssec`, { method: 'POST' })).status < 300);
    await settle(2500);
    assert.deepEqual(types(await ask(dns, 'www.example.test', 'A', 1232)), [1, 46], 'signed');

    // the key set goes away, and nothing else changes: the zone and its serial are as they were
    const keys = mongoose.connection.collection('zonekeys');
    const stored = await keys.findOne({});
    await keys.deleteMany({});
    await settle(2500);
    assert.deepEqual(types(await ask(dns, 'www.example.test', 'A', 1232)), [1], 'unsigned again, as the database says');

    // and comes back the same way
    await keys.insertOne(stored);
    await settle(2500);
    assert.deepEqual(types(await ask(dns, 'www.example.test', 'A', 1232)), [1, 46], 'signed again');
});
