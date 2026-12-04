// AES-27: zone transfers through the real server process. Closed by default; only the secondaries of
// nsTransferAllowed, only over TCP, only for the name of a zone; with a TSIG key set the request must be signed and
// every message of the answer is signed. Each transfer (and refusal) is in the security log.
// Needs MongoDB on 127.0.0.1:27017 (or ODIN_TEST_MONGO); without it the tests are skipped.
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
const DB = `odin_test_transfer_${process.pid}`;
const soa = { host: 'ns1.example.test', admin: 'hostmaster.example.test', serial: 42, refresh: 3600, retry: 600, expire: 604800, ttl: 3600 };
const RECORDS = 600; // more than one message of 64 KiB with the TXT data below
const SECRET = crypto.randomBytes(32).toString('base64');
const KEY = 'transfer.example.test';

let up = false;
const servers = [];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-transfer-'));

const freePort = () =>
    new Promise((resolve) => {
        const probe = net.createServer().listen(0, '127.0.0.1', () => {
            const { port } = probe.address();
            probe.close(() => resolve(port));
        });
    });

// Starts server.js with its own settings and ports; resolves when the API answers (zones are loaded by then)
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
        if (await fetch(`http://127.0.0.1:${http}/api/service/status`).then((r) => r.ok).catch(() => false)) return { dns, http };
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error(`the server ${name} did not start`);
}


// ---- the client side ----
const wire = (name) => Buffer.concat([...name.split('.').filter(Boolean).map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16BE(n); return b; };
const u48 = (n) => { const b = Buffer.alloc(6); b.writeUIntBE(n, 0, 6); return b; };
const TYPES = { AXFR: 252, IXFR: 251, SOA: 6, TXT: 16 };
// an IXFR: the question and, in the authority section, the SOA of the secondary with its serial (RFC 1995 3)
function ixfr(name, serial) {
    const message = question(name, 'IXFR');
    message.writeUInt16BE(1, 8);
    const rdata = Buffer.concat([wire('ns1.' + name), wire('hostmaster.' + name), Buffer.from([serial >>> 24, (serial >> 16) & 255, (serial >> 8) & 255, serial & 255]), Buffer.alloc(16)]);
    return Buffer.concat([message, wire(name), u16(6), u16(1), Buffer.alloc(4), u16(rdata.length), rdata]);
}
const question = (name, type) => Buffer.concat([Buffer.from([0x43, 0x21, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]), wire(name), u16(TYPES[type]), u16(1)]);
const vars = (time, key = KEY) => Buffer.concat([wire(key), u16(255), Buffer.alloc(4), wire('hmac-sha256'), u48(time), u16(300), u16(0), u16(0)]);
const hmac = (secret, ...parts) => crypto.createHmac('sha256', Buffer.from(secret, 'base64')).update(Buffer.concat(parts)).digest();
// the request signed with a secret (the right one or not)
function signed(message, secret, key = KEY) {
    const time = Math.floor(Date.now() / 1000);
    const mac = hmac(secret, message, vars(time, key));
    const rdata = Buffer.concat([wire('hmac-sha256'), u48(time), u16(300), u16(mac.length), mac, u16(message.readUInt16BE(0)), u16(0), u16(0)]);
    const out = Buffer.concat([message, wire(key), u16(250), u16(255), Buffer.alloc(4), u16(rdata.length), rdata]);
    out.writeUInt16BE(1, 10);
    return { buf: out, mac };
}

// Asks over TCP from a chosen local address; returns the messages of the answer (until its second SOA, or an error)
function tcp(dns, packet, from = '127.0.0.2') {
    return new Promise((resolve, reject) => {
        const socket = net.connect({ port: dns, host: '127.0.0.1', localAddress: from }, () => socket.write(Buffer.concat([u16(packet.length), packet])));
        let buffer = Buffer.alloc(0);
        const messages = [];
        let soas = 0;
        const timer = setTimeout(() => { socket.destroy(); reject(new Error('no complete answer')); }, 8000);
        socket.on('error', reject);
        socket.on('data', (chunk) => {
            buffer = Buffer.concat([buffer, chunk]);
            while (buffer.length >= 2 && buffer.length >= 2 + buffer.readUInt16BE(0)) {
                const message = buffer.subarray(2, 2 + buffer.readUInt16BE(0));
                buffer = buffer.subarray(2 + buffer.readUInt16BE(0));
                messages.push(message);
                soas += countSoa(message);
            }
            if (messages.length && ((messages[0][3] & 0x0f) !== 0 || soas >= 2)) {
                clearTimeout(timer);
                socket.destroy();
                resolve(messages);
            }
        });
    });
}
function udp(dns, packet, from = '127.0.0.2') {
    return new Promise((resolve, reject) => {
        const socket = dgram.createSocket('udp4');
        const timer = setTimeout(() => { socket.close(); reject(new Error('no answer')); }, 4000);
        socket.on('message', (message) => { clearTimeout(timer); socket.close(); resolve(message); });
        socket.bind(0, from, () => socket.send(packet, dns, '127.0.0.1'));
    });
}
// reads the answer records of a message: [{ type, start }] (start: offset of the record), and where the records end
function records(message) {
    const skipName = (at) => {
        while (message[at] !== 0) {
            if ((message[at] & 0xc0) === 0xc0) return at + 2;
            at += message[at] + 1;
        }
        return at + 1;
    };
    let at = skipName(12) + 4;
    const out = [];
    const total = message.readUInt16BE(6) + message.readUInt16BE(8) + message.readUInt16BE(10);
    for (let i = 0; i < total; i++) {
        const start = at;
        at = skipName(at);
        out.push({ type: message.readUInt16BE(at), start, section: i < message.readUInt16BE(6) ? 'answer' : 'other' });
        at += 10 + message.readUInt16BE(at + 8);
    }
    return out;
}
const countSoa = (message) => records(message).filter((r) => r.section === 'answer' && r.type === 6).length;
const rcode = (message) => message[3] & 0x0f;
const answers = (messages) => messages.reduce((n, m) => n + m.readUInt16BE(6), 0);
const securityLog = (dir) => fs.readdirSync(dir).filter((f) => f.startsWith('security')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('');
const REFUSED = 5;
const NOTAUTH = 9;

before(async () => {
    try {
        await mongoose.connect(`${MONGO}/${DB}`, { serverSelectionTimeoutMS: 1500 });
        up = true;
    } catch {
        return;
    }
    const zone = await mongoose.connection.collection('zones').insertOne({ name: 'example.test', ttl: 300, active: true, soa, createdAt: new Date(), updatedAt: new Date() });
    const now = new Date();
    await mongoose.connection.collection('records').insertMany([
        { zone: zone.insertedId, name: 'example.test', type: 'NS', ttl: null, data: { target: 'ns1.example.test' }, active: true, createdAt: now, updatedAt: now },
        { zone: zone.insertedId, name: 'ns1.example.test', type: 'A', ttl: null, data: { target: '192.0.2.53' }, active: true, createdAt: now, updatedAt: now },
        // two TXT records: 460 bytes unsigned, over 512 with the TSIG record (about 94 bytes)
        { zone: zone.insertedId, name: 'big.example.test', type: 'TXT', ttl: 60, data: { target: 'a'.repeat(200) }, active: true, createdAt: now, updatedAt: now },
        { zone: zone.insertedId, name: 'big.example.test', type: 'TXT', ttl: 60, data: { target: 'b'.repeat(200) }, active: true, createdAt: now, updatedAt: now },
        ...Array.from({ length: RECORDS }, (_, i) => ({ zone: zone.insertedId, name: `h${i}.example.test`, type: 'TXT', ttl: 60, data: { target: 'x'.repeat(150) }, active: true, createdAt: now, updatedAt: now })),
    ]);
});

after(async () => {
    for (const child of servers) child.kill('SIGTERM');
    await new Promise((resolve) => setTimeout(resolve, 500));
    if (up) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    fs.rmSync(folder, { recursive: true, force: true });
});

const withDb = (name, fn) =>
    test(name, async (ctx) => {
        if (!up) return ctx.skip('no MongoDB');
        await fn();
    });

withDb('closed by default: an AXFR is REFUSED, also to this machine', async () => {
    const { dns } = await start('default', {});
    const [answer] = await tcp(dns, question('example.test', 'AXFR'), '127.0.0.1');
    assert.equal(rcode(answer), REFUSED);
    assert.equal(answer.readUInt16BE(6), 0);
});

withDb('a secondary of the list gets the whole zone over TCP, between two SOAs; nobody else; never over UDP; logged', async () => {
    const { dns, http } = await start('list', { ODIN_NS_TRANSFER_ALLOWED: '127.0.0.2' });
    const messages = await tcp(dns, question('example.test', 'AXFR'));
    assert.ok(messages.length > 1, `${messages.length} messages`);
    assert.equal(answers(messages), RECORDS + 6, 'SOA, NS, A, the TXT records (and two of big), SOA');
    assert.ok(messages.every((m) => rcode(m) === 0 && (m[2] & 0x04)), 'NOERROR and AA in every message');
    assert.equal(records(messages[0])[0].type, 6, 'starts with the SOA');
    const last = records(messages.at(-1)).filter((r) => r.section === 'answer');
    assert.equal(last.at(-1).type, 6, 'ends with the SOA');

    // IXFR from a serial this process has no history of: the whole zone (RFC 1995 4); without the SOA of the
    // secondary: FORMERR
    assert.equal(answers(await tcp(dns, ixfr('example.test', 41))), RECORDS + 6);
    assert.equal(rcode((await tcp(dns, question('example.test', 'IXFR')))[0]), 1);
    // another client, UDP, a name inside the zone and a name that is not ours: REFUSED
    assert.equal(rcode((await tcp(dns, question('example.test', 'AXFR'), '127.0.0.3'))[0]), REFUSED);
    assert.equal(rcode(await udp(dns, question('example.test', 'AXFR'))), REFUSED);
    assert.equal(rcode((await tcp(dns, question('ns1.example.test', 'AXFR')))[0]), REFUSED);
    assert.equal(rcode((await tcp(dns, question('example.org', 'AXFR')))[0]), REFUSED, 'never forwarded');

    const status = await (await fetch(`http://127.0.0.1:${http}/api/service/status`)).json();
    assert.equal(status.dns.queries.refused, 5);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const log = securityLog(path.join(folder, 'list'));
    assert.match(log, /Zone transfer \(AXFR\): example\.test serial 42, whole zone, 606 records to 127\.0\.0\.2 \(no TSIG key\)/);
    assert.match(log, /Zone transfer \(IXFR\): example\.test serial 42, whole zone \(serial 41 not in the history\), 606 records/);
    assert.match(log, /Zone transfer refused: example\.test to 127\.0\.0\.3 - not in the list of secondaries/);
    // the second refusal of 127.0.0.2 (the name not ours) within ten minutes is not logged again
    assert.equal((log.match(/refused: [^\n]* to 127\.0\.0\.2/g) || []).length, 1);
});

withDb('with a TSIG key: unsigned REFUSED, a wrong secret NOTAUTH (BADSIG), the right key gets every message signed', async () => {
    const { dns } = await start('key', {
        ODIN_NS_TRANSFER_ALLOWED: '127.0.0.0/8', ODIN_NS_TRANSFER_KEY_NAME: KEY, ODIN_NS_TRANSFER_KEY_SECRET: SECRET,
    });
    assert.equal(rcode((await tcp(dns, question('example.test', 'AXFR')))[0]), REFUSED, 'not signed');

    const [bad] = await tcp(dns, signed(question('example.test', 'AXFR'), crypto.randomBytes(32).toString('base64')).buf);
    assert.equal(rcode(bad), NOTAUTH);
    assert.equal(bad.readUInt16BE(6), 0, 'no records');
    const tsigBad = records(bad).at(-1);
    assert.equal(tsigBad.type, 250);

    // the SOA query a secondary signs before a transfer, over UDP: answered, and signed (BIND trusts no unsigned answer)
    const soaAnswer = await udp(dns, signed(question('example.test', 'SOA'), SECRET).buf);
    assert.deepEqual([rcode(soaAnswer), soaAnswer.readUInt16BE(6), records(soaAnswer).at(-1).type], [0, 1, 250]);
    // any query signed with an unknown key: NOTAUTH (RFC 8945 5.2.1), not answered
    const otherKey = await udp(dns, signed(question('example.test', 'SOA'), SECRET, 'elsewhere.example.test').buf);
    assert.equal(rcode(otherKey), NOTAUTH);
    assert.equal(otherKey.readUInt16BE(6), 0);

    // a signed UDP answer that fits 512 bytes only without its TSIG record: TC, NOERROR, only the question and the TSIG
    const unsignedBig = await udp(dns, question('big.example.test', 'TXT'));
    assert.ok(unsignedBig.length <= 512 && unsignedBig.length + 94 > 512, `${unsignedBig.length} bytes unsigned`);
    assert.equal(unsignedBig.readUInt16BE(6), 2);
    const big = await udp(dns, signed(question('big.example.test', 'TXT'), SECRET).buf);
    assert.ok(big.length <= 512, `${big.length} bytes`);
    assert.deepEqual([rcode(big), Boolean(big[2] & 0x02), big.readUInt16BE(6), big.readUInt16BE(8), big.readUInt16BE(10)], [0, true, 0, 0, 1]);
    assert.equal(records(big).at(-1).type, 250, 'signed');

    // review AES-28 #3: a signed message of another opcode gets its error signed: UPDATE NOTIMP, a NOTIFY from no primary
    // REFUSED (Odin as a secondary); with an unknown key NOTAUTH
    for (const [opcode, code] of [[4, 5], [5, 4]]) {
        const other = question('example.test', 'SOA');
        other[2] = opcode << 3;
        const notimp = await udp(dns, signed(other, SECRET).buf);
        assert.deepEqual([rcode(notimp), (notimp[2] >> 3) & 0x0f, records(notimp).at(-1).type], [code, opcode, 250], `opcode ${opcode}: ${code === 4 ? 'NOTIMP' : 'REFUSED'}, signed`);
        const unknown = await udp(dns, signed(other, SECRET, 'elsewhere.example.test').buf);
        assert.equal(rcode(unknown), NOTAUTH, `opcode ${opcode}: unknown key`);
    }

    const request = signed(question('example.test', 'AXFR'), SECRET);
    const messages = await tcp(dns, request.buf);
    assert.equal(answers(messages), RECORDS + 6);
    // each MAC checked: the first over the request MAC, the message and the TSIG variables; the next ones chained
    let prior = request.mac;
    messages.forEach((message, index) => {
        const tsig = records(message).at(-1);
        assert.equal(tsig.type, 250, `message ${index + 1} is signed`);
        let p = tsig.start + wire(KEY).length + 10 + wire('hmac-sha256').length;
        const time = message.readUIntBE(p, 6);
        const mac = message.subarray(p + 10, p + 10 + message.readUInt16BE(p + 8));
        const body = Buffer.from(message.subarray(0, tsig.start));
        body.writeUInt16BE(body.readUInt16BE(10) - 1, 10);
        const expected = index === 0
            ? hmac(SECRET, u16(prior.length), prior, body, vars(time))
            : hmac(SECRET, u16(prior.length), prior, body, u48(time), u16(300));
        assert.deepEqual(mac, expected, `MAC of message ${index + 1}`);
        prior = mac;
    });
});
