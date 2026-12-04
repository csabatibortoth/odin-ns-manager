// The limits of DNS over TCP and EDNS0 through the real server process (AES-30): the settings reach njord-ns-server, a
// connection over the cap is closed unread, a question that drips in is cut at its deadline, the counters are in
// /api/service/status; an answer to a question with EDNS0 has an OPT record, also when it is cut short to TC for UDP,
// and the OPT counts in its size. Needs MongoDB on 127.0.0.1:27017 (or ODIN_TEST_MONGO); without it the tests are skipped.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const dgram = require('node:dgram');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

const mongoose = require('mongoose');

const ROOT = path.resolve(__dirname, '..');
const MONGO = process.env.ODIN_TEST_MONGO || 'mongodb://127.0.0.1:27017';
const DB = `odin_test_tcplimits_${process.pid}`;
const soa = { host: 'ns1.example.test', admin: 'hostmaster.example.test', serial: 1, refresh: 3600, retry: 600, expire: 604800, ttl: 3600 };

let up = false;
const servers = [];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-tcplimits-'));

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
const status = async (http) => (await fetch(`http://127.0.0.1:${http}/api/service/status`)).json();

// a question for a name and type (1 A, 16 TXT), with an OPT record of the given UDP size when edns is set
function question(name, type, edns) {
    const labels = name.split('.').flatMap((label) => [Buffer.from([label.length]), Buffer.from(label)]);
    const parts = [Buffer.from([0x12, 0x34, 0x01, 0x00, 0, 1, 0, 0, 0, 0, 0, edns ? 1 : 0]), ...labels, Buffer.from([0, 0, type, 0, 1])];
    if (edns) {
        const opt = Buffer.alloc(11);
        opt.writeUInt16BE(41, 1);
        opt.writeUInt16BE(edns, 3);
        parts.push(opt);
    }
    return Buffer.concat(parts);
}
function ask(dns, packet) {
    return new Promise((resolve, reject) => {
        const socket = dgram.createSocket('udp4');
        const timer = setTimeout(() => { socket.close(); reject(new Error('no answer')); }, 2000);
        socket.on('message', (message) => { clearTimeout(timer); socket.close(); resolve(message); });
        socket.send(packet, dns, '127.0.0.1');
    });
}
// the OPT record at the end of an answer, or null
function opt(message) {
    if (message.readUInt16BE(10) === 0) return null;
    const at = message.length - 11;
    return message.readUInt16BE(at + 1) === 41 ? { size: message.readUInt16BE(at + 3), version: message[at + 6], flags: message.readUInt16BE(at + 7) } : null;
}
function connect(dns) {
    const socket = net.connect({ host: '127.0.0.1', port: dns });
    const received = [];
    socket.on('error', () => {});
    socket.on('data', (data) => received.push(data));
    return {
        socket,
        received,
        opened: new Promise((resolve) => socket.once('connect', resolve)),
        closed: new Promise((resolve) => socket.once('close', () => resolve(Date.now()))),
    };
}
async function until(check, ms = 5000) {
    const end = Date.now() + ms;
    while (!(await check())) {
        if (Date.now() > end) throw new Error('timed out waiting');
        await new Promise((resolve) => setTimeout(resolve, 50));
    }
}

before(async () => {
    try {
        await mongoose.connect(`${MONGO}/${DB}`, { serverSelectionTimeoutMS: 1500 });
        up = true;
    } catch {
        return;
    }
    const db = mongoose.connection;
    const zone = await db.collection('zones').insertOne({ name: 'example.test', ttl: 300, active: true, soa, createdAt: new Date(), updatedAt: new Date() });
    const record = (name, type, data) => ({ zone: zone.insertedId, name, type, ttl: null, data, active: true, createdAt: new Date(), updatedAt: new Date() });
    await db.collection('records').insertMany([
        record('www.example.test', 'A', { target: '192.0.2.10' }),
        // about 1.6 KB of TXT: more than the 1232 bytes of EDNS0
        ...Array.from({ length: 8 }, (_, n) => record('huge.example.test', 'TXT', { target: `${n}`.repeat(200) })),
    ]);
});

after(async () => {
    for (const child of servers) child.kill('SIGTERM');
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (up) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    fs.rmSync(folder, { recursive: true, force: true });
});

const withDb = (name, fn) => test(name, async (ctx) => {
    if (!up) return ctx.skip('no MongoDB');
    await fn();
});

withDb('the TCP settings reach the name server: the cap of all connections, the message deadline, the counters in the status', async () => {
    const { dns, http } = await start('tcp', { ODIN_NS_TCP_MAX_CONNECTIONS: '2', ODIN_NS_TCP_MESSAGE_TIMEOUT: '1', ODIN_NS_TCP_IDLE_TIMEOUT: '30' });
    const first = await status(http);
    assert.equal(first.dns.limits.limits.tcpMaxConnections, 2);
    assert.equal(first.dns.limits.limits.tcpMessageTimeout, 1000, 'seconds of the setting, milliseconds of njord');
    assert.equal(first.dns.limits.limits.tcpIdleTimeout, 30000);
    assert.equal(first.dns.limits.limits.tcpMaxBuffered, 256 * 1024);

    const a = connect(dns);
    const b = connect(dns);
    await Promise.all([a.opened, b.opened]);
    await until(async () => (await status(http)).dns.limits.tcp.open === 2);
    const c = connect(dns);
    await c.closed;
    assert.equal(c.received.length, 0, 'closed unread');

    const t0 = Date.now();
    a.socket.write(Buffer.from([0])); // the first byte of a length: then nothing more
    const closedAt = await a.closed;
    assert.ok(closedAt - t0 >= 900 && closedAt - t0 < 3000, `closed after ${closedAt - t0} ms`);
    b.socket.destroy();
    await until(async () => (await status(http)).dns.limits.tcp.open === 0);
    const tcp = (await status(http)).dns.limits.tcp;
    assert.equal(tcp.refused, 1);
    assert.equal(tcp.messageTimeouts, 1);
});

withDb('EDNS0: an OPT record in the answer, also when it is cut to TC for UDP; none without EDNS0; BADVERS counted', async () => {
    const { dns, http } = await start('edns', {});
    const plain = await ask(dns, question('www.example.test', 1));
    assert.equal(opt(plain), null);
    const withOpt = await ask(dns, question('www.example.test', 1, 4096));
    assert.deepEqual(opt(withOpt), { size: 1232, version: 0, flags: 0 });
    assert.equal(withOpt.readUInt16BE(6), 1);

    // 1.6 KB of TXT does not fit in the 1232 bytes the client announced: TC, no answers, and still the OPT record
    const cut = await ask(dns, question('huge.example.test', 16, 1232));
    assert.equal(Boolean(cut[2] & 0x02), true, 'TC');
    assert.equal(cut.readUInt16BE(6), 0);
    assert.deepEqual(opt(cut), { size: 1232, version: 0, flags: 0 });

    const v1 = question('www.example.test', 1, 4096);
    v1[v1.length - 5] = 1; // the version byte of the OPT TTL
    const badvers = await ask(dns, v1);
    assert.equal(badvers[3] & 0x0f, 0);
    assert.equal(badvers[badvers.length - 11 + 5], 1, 'extended rcode 1: BADVERS');
    assert.equal((await status(http)).dns.limits.edns.badvers, 1);
});

test('the defaults of the settings are the ones of njord-ns-server', () => {
    const Server = require('njord-ns-server/lib/server');
    const config = require('../config/config');
    const setting = (key) => config.describe().groups.flatMap((group) => group.settings).find((item) => item.key === key);
    const d = Server.TCP_DEFAULTS;
    assert.deepEqual({
        tcpMaxConnections: setting('nsTcpMaxConnections').fallback,
        tcpMaxPerClient: setting('nsTcpMaxPerClient').fallback,
        tcpIdleTimeout: setting('nsTcpIdleTimeout').fallback * 1000,
        tcpMessageTimeout: setting('nsTcpMessageTimeout').fallback * 1000,
        tcpLifetime: setting('nsTcpLifetime').fallback * 1000,
        tcpMaxQueries: setting('nsTcpMaxQueries').fallback,
        tcpMaxBuffered: setting('nsTcpMaxBufferedKb').fallback * 1024,
    }, d);
    assert.ok(['nsTcpMaxConnections', 'nsTcpMaxPerClient', 'nsTcpIdleTimeout'].every((key) => setting(key).live === false), 'they take effect at a restart');
});
