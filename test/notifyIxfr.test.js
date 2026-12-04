// AES-28: NOTIFY and IXFR through the real server process. A secondary of nsNotifyTargets is told about every zone
// after the start and about each new serial; an IXFR gets the changes since the serial of the secondary, the SOA
// alone when it is up to date, the whole zone when its serial is not in the history. Other opcodes get NOTIMP.
// Needs MongoDB on 127.0.0.1:27017 (or ODIN_TEST_MONGO); without it the tests are skipped.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const dgram = require('node:dgram');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

const mongoose = require('mongoose');
const zoneService = require('../services/serverService/zoneService');
const named = require('njord-ns-server');

const ROOT = path.resolve(__dirname, '..');
const MONGO = process.env.ODIN_TEST_MONGO || 'mongodb://127.0.0.1:27017';
const DB = `odin_test_notify_${process.pid}`;
const soa = { host: 'ns1.example.test', admin: 'hostmaster.example.test', serial: 100, refresh: 3600, retry: 600, expire: 604800, ttl: 3600 };

let up = false;
let zoneId = null;
const servers = [];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-notify-'));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const freePort = () =>
    new Promise((resolve) => {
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
        ODIN_NS_ZONE_REFRESH: '1', ODIN_NS_UPSTREAM: '127.0.0.1:9', ODIN_NS_QUERY_LOG_ENABLED: 'false', ...extra,
    });
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: 'ignore' });
    servers.push(child);
    for (let i = 0; i < 80; i++) {
        if (await fetch(`http://127.0.0.1:${http}/api/service/status`).then((r) => r.ok).catch(() => false)) return { dns, http, dir };
        await wait(250);
    }
    throw new Error(`the server ${name} did not start`);
}

// ---- DNS messages ----
const wire = (name) => Buffer.concat([...name.split('.').filter(Boolean).map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };
const question = (name, type, opcode = 0) => Buffer.concat([Buffer.from([0x43, 0x21, opcode << 3, 0, 0, 1, 0, 0, 0, 0, 0, 0]), wire(name), u16(type), u16(1)]);
function ixfr(name, serial) {
    const message = question(name, 251);
    message.writeUInt16BE(1, 8);
    const rdata = Buffer.concat([wire('ns1.' + name), wire('hostmaster.' + name), u32(serial), Buffer.alloc(16)]);
    return Buffer.concat([message, wire(name), u16(6), u16(1), Buffer.alloc(4), u16(rdata.length), rdata]);
}
function readName(message, at) {
    const labels = [];
    let end = -1;
    for (;;) {
        const length = message[at];
        if (length === 0) return { name: labels.join('.'), next: end === -1 ? at + 1 : end };
        if ((length & 0xc0) === 0xc0) {
            if (end === -1) end = at + 2;
            at = ((length & 0x3f) << 8) | message[at + 1];
            continue;
        }
        labels.push(message.toString('ascii', at + 1, at + 1 + length));
        at += 1 + length;
    }
}
// The answer records, short: 'SOA 101', 'TXT a.example.test one', 'A b.example.test 192.0.2.2'
function answers(message) {
    let at = readName(message, 12).next + 4;
    const out = [];
    for (let i = 0; i < message.readUInt16BE(6); i++) {
        const owner = readName(message, at);
        const type = message.readUInt16BE(owner.next);
        const rdata = owner.next + 10;
        const length = message.readUInt16BE(owner.next + 8);
        if (type === 6) out.push(`SOA ${message.readUInt32BE(readName(message, readName(message, rdata).next).next)}`);
        else if (type === 1) out.push(`A ${owner.name} ${[...message.subarray(rdata, rdata + 4)].join('.')}`);
        else if (type === 16) out.push(`TXT ${owner.name} ${message.toString('ascii', rdata + 1, rdata + 1 + message[rdata])}`);
        else out.push(`${type} ${owner.name}`);
        at = rdata + length;
    }
    return out;
}
// All messages of a TCP answer (until the server is quiet for 400 ms)
function tcp(dns, packet) {
    return new Promise((resolve, reject) => {
        const socket = net.connect({ port: dns, host: '127.0.0.1', localAddress: '127.0.0.2' }, () => socket.write(Buffer.concat([u16(packet.length), packet])));
        let buffer = Buffer.alloc(0);
        const messages = [];
        let quiet = null;
        const finish = () => { socket.destroy(); resolve(messages); };
        socket.on('error', reject);
        socket.on('data', (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            while (buffer.length >= 2 && buffer.length >= 2 + buffer.readUInt16BE(0)) {
                messages.push(buffer.subarray(2, 2 + buffer.readUInt16BE(0)));
                buffer = buffer.subarray(2 + buffer.readUInt16BE(0));
            }
            clearTimeout(quiet);
            quiet = setTimeout(finish, 400);
        });
        setTimeout(finish, 6000);
    });
}
const all = (messages) => messages.flatMap(answers);
function udp(dns, packet) {
    return new Promise((resolve, reject) => {
        const socket = dgram.createSocket('udp4');
        const timer = setTimeout(() => { socket.close(); reject(new Error('no answer')); }, 4000);
        socket.on('message', (message) => { clearTimeout(timer); socket.close(); resolve(message); });
        socket.bind(0, '127.0.0.2', () => socket.send(packet, dns, '127.0.0.1'));
    });
}

// A secondary that takes NOTIFY: it records the zone of each one and answers it (or not)
async function secondary({ answer = true } = {}) {
    const socket = dgram.createSocket('udp4');
    const received = [];
    socket.on('message', (message, from) => {
        // the serial of the SOA in the answer section (after the question, a pointer and 10 bytes)
        const question = readName(message, 12).next + 4;
        const serial = message.readUInt16BE(6) === 1 ? message.readUInt32BE(readName(message, readName(message, question + 12).next).next) : null;
        received.push({ zone: readName(message, 12).name, opcode: (message[2] >> 3) & 0x0f, aa: Boolean(message[2] & 0x04), from: from.address, serial });
        if (!answer) return;
        const reply = Buffer.from(message);
        reply[2] |= 0x80;
        socket.send(reply, from.port, from.address);
    });
    await new Promise((resolve) => socket.bind(0, '127.0.0.1', resolve));
    return { port: socket.address().port, received, close: () => socket.close() };
}
const until = async (check, ms = 6000) => {
    for (let waited = 0; waited < ms; waited += 100) {
        if (check()) return true;
        await wait(100);
    }
    return false;
};

const record = (name, type, data, ttl = 300) => ({ zone: zoneId, name, type, ttl, data, active: true, createdAt: new Date(), updatedAt: new Date() });
async function bump(serial) {
    await mongoose.connection.collection('zones').updateOne({ _id: zoneId }, { $set: { 'soa.serial': serial, updatedAt: new Date() } });
}

before(async () => {
    try {
        await mongoose.connect(`${MONGO}/${DB}`, { serverSelectionTimeoutMS: 1500 });
        up = true;
    } catch {
        return;
    }
    const zone = await mongoose.connection.collection('zones').insertOne({ name: 'example.test', ttl: 300, active: true, soa, createdAt: new Date(), updatedAt: new Date() });
    zoneId = zone.insertedId;
    await mongoose.connection.collection('records').insertMany([
        record('example.test', 'NS', { target: 'ns1.example.test' }),
        record('a.example.test', 'TXT', { target: 'one' }),
        record('b.example.test', 'A', { target: '192.0.2.1' }),
    ]);
});

after(async () => {
    for (const child of servers) child.kill('SIGTERM');
    await wait(500);
    if (up) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    fs.rmSync(folder, { recursive: true, force: true });
});

const withDb = (name, fn) =>
    test(name, async (ctx) => {
        if (!up) return ctx.skip('no MongoDB');
        await fn();
    });

test('history: the differences of each serial, carried over; dropped when the content changes without a serial; bounded', () => {
    const zoneOf = (serial, txt) => zoneService.buildZone({ name: 'h.test', soa: { host: 'ns.h.test', serial } }, txt.map((t) => ({ name: `${t}.h.test`, type: 'TXT', data: { target: t }, ttl: 60 })));
    let current = zoneOf(1, ['a', 'b']);
    let next = zoneOf(2, ['a', 'c']);
    next.history = zoneService.historyOf(current, next);
    assert.deepEqual(next.history.map((s) => [s.from, s.to, s.deleted.map((r) => r.name), s.added.map((r) => r.name)]), [[1, 2, ['b.h.test'], ['c.h.test']]]);
    current = next;
    next = zoneOf(3, ['a', 'c', 'd']);
    next.history = zoneService.historyOf(current, next);
    assert.deepEqual(next.history.map((s) => [s.from, s.to]), [[1, 2], [2, 3]]);
    // the same serial and the same content: kept; the same serial and other content: the history can not say it
    const same = zoneOf(3, ['a', 'c', 'd']);
    assert.equal(zoneService.historyOf(next, same), next.history);
    assert.deepEqual(zoneService.historyOf(next, zoneOf(3, ['a'])), []);
    // review AES-28 #1: serial 100 content A, still 100 with content B, then 101 with B+C. A secondary at 100 may hold
    // A: no change from 100 is described (an IXFR from 100 gets the whole zone); the history starts at 101
    const a = zoneOf(100, ['a']);
    const b = zoneOf(100, ['b']);
    b.history = zoneService.historyOf(a, b);
    assert.deepEqual([b.history, b.uncertain], [[], true]);
    const sameAgain = zoneOf(100, ['b']);
    sameAgain.history = zoneService.historyOf(b, sameAgain);
    assert.equal(sameAgain.uncertain, true, 'stays uncertain while the serial stays');
    const c = zoneOf(101, ['b', 'c']);
    c.history = zoneService.historyOf(sameAgain, c);
    assert.deepEqual([c.history, c.uncertain], [[], false]);
    const d = zoneOf(102, ['b', 'c', 'd']);
    d.history = zoneService.historyOf(c, d);
    assert.deepEqual(d.history.map((step) => [step.from, step.to]), [[101, 102]], 'a new history from 101; none from 100');
    // a change of more than 1000 records (and more than the zone): a whole transfer is as good, the history does not keep it
    const big = zoneOf(4, Array.from({ length: 600 }, (_, i) => `x${i}`));
    assert.deepEqual(zoneService.historyOf(zoneOf(3, Array.from({ length: 600 }, (_, i) => `w${i}`)), big), []);
    // at most 20 versions
    let zone = zoneOf(10, Array.from({ length: 50 }, (_, i) => `n${i}`));
    for (let serial = 11; serial < 40; serial++) {
        const later = zoneOf(serial, Array.from({ length: 50 }, (_, i) => `n${i}`).concat(`s${serial}`).filter((t) => t !== `s${serial - 1}`));
        later.history = zoneService.historyOf(zone, later);
        zone = later;
    }
    assert.equal(zone.history.length, 20);
    assert.equal(zone.history[0].from, 19);
});

withDb('NOTIFY to the secondaries after the start and for each new serial; IXFR with the changes; NOTIMP for other opcodes', async () => {
    const listening = await secondary();
    try {
        await notifyAndIxfr(listening);
    } finally {
        listening.close();
    }
});

async function notifyAndIxfr(listening) {
    const { dns, dir } = await start('notify', {
        ODIN_NS_TRANSFER_ALLOWED: '127.0.0.2', ODIN_NS_NOTIFY: `127.0.0.1:${listening.port}`,
    });
    // after the start: the zone, as a NOTIFY (opcode 4, AA), from the address the server listens on
    assert.ok(await until(() => listening.received.length >= 1), 'a NOTIFY after the start');
    assert.deepEqual(listening.received[0], { zone: 'example.test', opcode: 4, aa: true, from: '127.0.0.1', serial: 100 });

    // up to date: the SOA alone; a serial that is not in the history: the whole zone
    assert.deepEqual(all(await tcp(dns, ixfr('example.test', 100))), ['SOA 100']);
    assert.equal(all(await tcp(dns, ixfr('example.test', 99))).length, 5);

    // a change: b gets another address, c is new, a is gone; the serial 100 -> 101
    await mongoose.connection.collection('records').deleteOne({ name: 'a.example.test' });
    await mongoose.connection.collection('records').updateOne({ name: 'b.example.test' }, { $set: { data: { target: '192.0.2.2' } } });
    await mongoose.connection.collection('records').insertOne(record('c.example.test', 'TXT', { target: 'new' }));
    await bump(101);
    assert.ok(await until(() => listening.received.length >= 2), 'a NOTIFY for serial 101');
    assert.equal(listening.received[1].serial, 101);

    assert.deepEqual(all(await tcp(dns, ixfr('example.test', 100))), [
        'SOA 101',
        'SOA 100', 'TXT a.example.test one', 'A b.example.test 192.0.2.1',
        'SOA 101', 'A b.example.test 192.0.2.2', 'TXT c.example.test new',
        'SOA 101',
    ]);

    // a second change: two steps from 100, one from 101
    await mongoose.connection.collection('records').deleteOne({ name: 'c.example.test' });
    await bump(102);
    assert.ok(await until(() => listening.received.length >= 3), 'a NOTIFY for serial 102');
    assert.deepEqual(all(await tcp(dns, ixfr('example.test', 101))), ['SOA 102', 'SOA 101', 'TXT c.example.test new', 'SOA 102', 'SOA 102']);
    assert.equal(all(await tcp(dns, ixfr('example.test', 100))).filter((r) => r.startsWith('SOA')).length, 6);
    // a secondary that says it is newer: the SOA alone
    assert.deepEqual(all(await tcp(dns, ixfr('example.test', 103))), ['SOA 102']);

    // UPDATE and STATUS sent to this server: NOTIMP, nothing answered. A NOTIFY that is not from the primary of a
    // secondary zone (none is set here): REFUSED (AES-28, Odin as a secondary)
    for (const [opcode, code] of [[4, 5], [5, 4], [2, 4]]) {
        const reply = await udp(dns, question('example.test', 6, opcode));
        assert.deepEqual([reply[3] & 0x0f, reply.readUInt16BE(6), (reply[2] >> 3) & 0x0f], [code, 0, opcode], `opcode ${opcode}`);
    }

    await wait(300);
    const logs = fs.readdirSync(dir).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('');
    assert.match(logs, new RegExp(`NOTIFY example\\.test serial 102 to 127\\.0\\.0\\.1:${listening.port}: answered`));
    assert.match(logs, /Zone transfer \(IXFR\): example\.test serial 102, changes since 100, 11 records to 127\.0\.0\.2/);
}
