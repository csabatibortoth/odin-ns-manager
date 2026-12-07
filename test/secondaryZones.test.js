// AES-28: Odin as a DNS secondary. The copy of a zone of a primary is made with AXFR, kept up to date with IXFR
// (deletions applied), never written over a zone of this server, deleted when taken off the list, and no longer
// served when it could not be checked for the expire time of its SOA. End to end: one Odin is the primary of
// another, with TSIG and NOTIFY. Needs MongoDB on 127.0.0.1:27017 (or ODIN_TEST_MONGO); without it the tests are skipped.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

const mongoose = require('mongoose');
const named = require('njord-ns-server');

const ROOT = path.resolve(__dirname, '..');
const MONGO = process.env.ODIN_TEST_MONGO || 'mongodb://127.0.0.1:27017';
const DB_P = `odin_test_sec_p_${process.pid}`;
const DB_S = `odin_test_sec_s_${process.pid}`;
const SECRET = crypto.randomBytes(32).toString('base64');
const soaOf = (serial, extra = {}) => ({ host: 'ns1.copy.test', admin: 'hostmaster.copy.test', serial, refresh: 3600, retry: 600, expire: 604800, ttl: 300, ...extra });

let up = false;
const servers = [];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-secondary-'));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const db = (name) => mongoose.connection.useDb(name, { useCache: true });

const freePort = () =>
    new Promise((resolve) => {
        const probe = net.createServer().listen(0, '127.0.0.1', () => {
            const { port } = probe.address();
            probe.close(() => resolve(port));
        });
    });

async function start(name, dbName, extra) {
    const dns = await freePort();
    const http = await freePort();
    const dir = path.join(folder, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'settings.json'), '{}');
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (key.startsWith('ODIN_') || key.startsWith('FREYA_')) delete env[key];
    Object.assign(env, {
        ODIN_SETTINGS_FILE: path.join(dir, 'settings.json'), ODIN_LOG_FOLDER: dir, ODIN_DB_ADDRESS: '127.0.0.1', ODIN_DB_NAME: dbName, ODIN_DB_USER: '', ODIN_DB_PWD: '',
        ODIN_NS_PORT: String(dns), ODIN_NS_ADDRESS: '127.0.0.1', ODIN_HTTP_PORT: String(http), ODIN_AUTH_ENABLED: 'false', ODIN_DOCS_ENABLED: 'false',
        ODIN_NS_ZONE_REFRESH: '1', ODIN_NS_UPSTREAM: '127.0.0.1:9', ODIN_NS_QUERY_LOG_ENABLED: 'false', ...extra(dns),
    });
    const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env, stdio: 'ignore' });
    servers.push(child);
    for (let i = 0; i < 80; i++) {
        if (await fetch(`http://127.0.0.1:${http}/api/service/status`).then((r) => r.ok).catch(() => false)) return { dns, http, dir, child };
        await wait(250);
    }
    throw new Error(`the server ${name} did not start`);
}

// asks a server over UDP with njord's own client side
function ask(port, name, type) {
    return new Promise((resolve, reject) => {
        const socket = require('node:dgram').createSocket('udp4');
        const id = crypto.randomInt(65535);
        const labels = Buffer.concat([...name.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);
        const code = { A: 1, SOA: 6, TXT: 16 }[type];
        const message = Buffer.concat([Buffer.from([id >> 8, id & 255, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]), labels, Buffer.from([0, code, 0, 1])]);
        const timer = setTimeout(() => { socket.close(); reject(new Error('no answer')); }, 2000);
        socket.on('message', (answer) => {
            clearTimeout(timer);
            socket.close();
            resolve({ rcode: answer[3] & 15, count: answer.readUInt16BE(6), answer });
        });
        socket.send(message, port, '127.0.0.1');
    });
}

// explain: what to add to the error when the wait times out (the state of a server, its log), to find a rare failure
const until = async (what, check, ms = 15000, explain = async () => '') => {
    for (const end = Date.now() + ms; Date.now() < end; await wait(200)) if (await check()) return;
    throw new Error(`timed out: ${what}${await explain().then((text) => (text ? `\n${text}` : ''), () => '')}`);
};
const explainServer = (server) => async () => {
    const status = await fetch(`http://127.0.0.1:${server.http}/api/service/status`).then((r) => r.json()).catch((err) => ({ error: err.message }));
    const log = fs.readdirSync(server.dir, { recursive: true }).filter((f) => String(f).endsWith('.log'))
        .map((f) => fs.readFileSync(path.join(server.dir, String(f)), 'utf8')).join('\n').split('\n').slice(-15).join('\n');
    return `status.dns.secondary: ${JSON.stringify(status.dns?.secondary ?? status)}\nlog:\n${log}`;
};

before(async () => {
    try {
        await mongoose.connect(`${MONGO}/${DB_P}`, { serverSelectionTimeoutMS: 1500 });
        up = true;
    } catch {}
});

after(async () => {
    for (const child of servers) child.kill();
    if (up) {
        await db(DB_P).dropDatabase();
        await db(DB_S).dropDatabase();
        await db(`${DB_S}_unit`).dropDatabase();
    }
    await mongoose.disconnect();
    fs.rmSync(folder, { recursive: true, force: true });
});

const withDb = (name, fn) =>
    test(name, async (ctx) => {
        if (!up) return ctx.skip('no MongoDB');
        await fn();
    });

test('the IXFR steps are applied to the copy held; changes that do not fit it ask for the whole zone', () => {
    const { wanted } = require('../services/serverService/secondaryService');
    const rec = (name, type, data, ttl = 60) => ({ name, type, ttl, data });
    const axfr = wanted({ kind: 'axfr', records: [rec('a.t', 'A', { target: '192.0.2.1' }), rec('m.t', 'MX', { exchange: 'x.t', priority: 5 }), rec('c.t', 'TYPE257', { rdata: '00' })] }, new Map());
    assert.equal(axfr.map.size, 2);
    assert.deepEqual(axfr.skipped, ['TYPE257 c.t']);
    // todo 4.1: the new types and any other data type are kept, with their data as freya stores it
    const more = wanted({ kind: 'axfr', records: [
        rec('t', 'CAA', { flags: 0, tag: 'issue', value: 'ca.example' }),
        rec('t', 'HTTPS', { priority: 1, target: '.', params: { alpn: ['h2'] } }),
        rec('h.t', 'HINFO', { rdata: '0100' }),
        rec('p.t', 'TYPE65280', { rdata: '' }),
        rec('t', 'SOA', { host: 'ns.t' }),
        rec('x.t', 'TYPE1', { rdata: '7f000001' }),
    ] }, new Map());
    assert.deepEqual([...more.map.values()].map((r) => `${r.type} ${JSON.stringify(r.data)}`), [
        'CAA {"flags":0,"tag":"issue","value":"ca.example"}',
        'HTTPS {"priority":1,"target":".","params":{"alpn":["h2"]}}',
        'HINFO {"rdata":"0100"}',
        'TYPE65280 {"rdata":""}',
    ]);
    assert.deepEqual(more.skipped, ['SOA t', 'TYPE1 x.t']);
    const held = axfr.map;
    const ixfr = wanted({ kind: 'ixfr', steps: [{ deleted: [rec('a.t', 'A', { target: '192.0.2.1' })], added: [rec('a.t', 'A', { target: '192.0.2.2' })] }] }, held);
    assert.deepEqual([...ixfr.map.values()].map((r) => r.data.target ?? r.data.exchange).sort(), ['192.0.2.2', 'x.t']);
    // names outside the zone are not taken: a primary must not put names here it is not the primary of
    const outside = wanted({ kind: 'axfr', records: [rec('a.t', 'A', { target: '192.0.2.1' }), rec('www.example.org', 'A', { target: '192.0.2.66' }), rec('xa.t', 'A', { target: '192.0.2.67' })] }, new Map(), 'a.t');
    assert.deepEqual([...outside.map.values()].map((r) => r.name), ['a.t']);
    assert.deepEqual(outside.skipped, ['A www.example.org (outside the zone)', 'A xa.t (outside the zone)']);
    const outsideIxfr = wanted({ kind: 'ixfr', steps: [{ deleted: [], added: [rec('mail.example.org', 'MX', { exchange: 'x.t', priority: 1 })] }] }, new Map(), 'a.t');
    assert.equal(outsideIxfr.map.size, 0);
    // a deletion of a record that is not held: the copy differs from the primary's, so the whole zone is asked for
    assert.equal(wanted({ kind: 'ixfr', steps: [{ deleted: [rec('z.t', 'A', { target: '192.0.2.9' })], added: [] }] }, held), null);
});

withDb('in process: a zone of this server is never overwritten; an expired copy is no longer served; a copy taken off the list is deleted', async () => {
    const config = require('../config/config');
    const secondary = require('../services/serverService/secondaryService');
    await mongoose.disconnect();
    await mongoose.connect(`${MONGO}/${DB_S}_unit`, { serverSelectionTimeoutMS: 1500 });
    const { Zone, Record } = require('freya-ns-api/model/mongoDB/manager');
    await Record.init();
    await Zone.create({ name: 'own.test', soa: soaOf(1) });

    let fail = null;
    const calls = [];
    secondary.configure({
        transfer: async (options) => {
            calls.push(`${options.type} ${options.zone}`);
            if (fail) throw new Error(fail);
            return { kind: 'axfr', soa: { name: options.zone, type: 'SOA', ttl: 300, data: soaOf(5, { expire: 1 }) }, records: [{ name: `www.${options.zone}`, type: 'A', ttl: 60, data: { target: '192.0.2.1' } }] };
        },
    });
    config.nsSecondaryPrimary = '127.0.0.1:5399';
    config.nsSecondaryZones = ['own.test', 'copy.test'];
    let applied = 0;
    await secondary.start({ applied: () => void applied++ });
    await until('the copy', async () => (await Zone.findOne({ name: 'copy.test' }))?.active === true && (await Record.countDocuments({ name: 'www.copy.test' })) === 1);
    await until('own.test refused', async () => /a zone of this server is called own.test/.test(secondary.state().zones.find((z) => z.name === 'own.test').error ?? ''));
    assert.deepEqual(calls, ['AXFR copy.test'], 'the zone of this server is not even asked for');
    assert.equal(await Record.countDocuments({ name: 'www.own.test' }), 0);
    const copy = await Zone.findOne({ name: 'copy.test' });
    assert.equal(copy.secondary.primary, '127.0.0.1:5399');
    assert.equal(copy.soa.serial, 5);
    assert.ok(applied >= 1);

    // the primary can no longer be reached, and the expire time (1 s) has passed: the copy is no longer served
    fail = 'connect ECONNREFUSED 127.0.0.1:5399';
    await wait(1100);
    await secondary.refreshZone('copy.test');
    const expired = await Zone.findOne({ name: 'copy.test' });
    assert.equal(expired.active, false);
    assert.match(expired.secondary.error, /ECONNREFUSED/);
    // it comes back with the next transfer that works (IXFR from the serial held, answered with the whole zone here)
    fail = null;
    await secondary.refreshZone('copy.test');
    assert.equal((await Zone.findOne({ name: 'copy.test' })).active, true);
    assert.equal(calls.at(-1), 'IXFR copy.test');

    // review AES-97 #1: a delta that does not start from the serial held, and "current" from a newer primary: the whole zone
    const held = (await Zone.findOne({ name: 'copy.test' })).soa.serial;
    let answers = [
        { kind: 'ixfr', soa: { ttl: 300, data: soaOf(9) }, steps: [{ from: held - 1, to: 9, deleted: [], added: [{ name: 'evil.copy.test', type: 'A', ttl: 60, data: { target: '192.0.2.66' } }] }] },
    ];
    secondary.configure({
        transfer: async (options) => {
            calls.push(`${options.type} ${options.zone}`);
            if (answers.length) return answers.shift();
            return { kind: 'axfr', soa: { ttl: 300, data: soaOf(9) }, records: [{ name: 'www.copy.test', type: 'A', ttl: 60, data: { target: '192.0.2.9' } }] };
        },
    });
    calls.length = 0;
    await secondary.refreshZone('copy.test');
    assert.deepEqual(calls, ['IXFR copy.test', 'AXFR copy.test']);
    assert.equal(await Record.countDocuments({ name: 'evil.copy.test' }), 0, 'the delta of another base is not applied');
    assert.equal((await Zone.findOne({ name: 'copy.test' })).soa.serial, 9);
    answers = [{ kind: 'current', soa: { ttl: 300, data: soaOf(12) } }];
    calls.length = 0;
    await secondary.refreshZone('copy.test');
    assert.deepEqual(calls, ['IXFR copy.test', 'AXFR copy.test'], '"current" with a newer serial: the whole zone');

    // review AES-97 r2: an expired copy and "current" with an OLDER serial (a restore on the primary): not a
    // confirmation, the whole zone is asked for; with the very serial held, the copy is answered again without a transfer
    const expire = async () => Zone.updateOne({ name: 'copy.test' }, { $set: { active: false } });
    const serialNow = (await Zone.findOne({ name: 'copy.test' })).soa.serial;
    await expire();
    answers = [{ kind: 'current', soa: { ttl: 300, data: soaOf(serialNow - 3) } }, { kind: 'axfr', soa: { ttl: 300, data: soaOf(serialNow - 3) }, records: [] }];
    calls.length = 0;
    await secondary.refreshZone('copy.test');
    assert.deepEqual(calls, ['IXFR copy.test', 'AXFR copy.test'], '"current" with an older serial: the whole zone');
    assert.equal((await Zone.findOne({ name: 'copy.test' })).soa.serial, serialNow - 3, 'the copy is what the primary has now');
    await expire();
    answers = [{ kind: 'current', soa: { ttl: 300, data: soaOf(serialNow - 3) } }];
    calls.length = 0;
    await secondary.refreshZone('copy.test');
    assert.deepEqual(calls, ['IXFR copy.test'], 'the same serial: no transfer');
    assert.equal((await Zone.findOne({ name: 'copy.test' })).active, true, 'answered again');

    // review AES-97 #3: a TSIG key set by half: nothing is asked, no NOTIFY is taken, the status says why
    config.nsSecondaryKeyName = 'transfer.copy.test';
    config.nsSecondaryKeySecret = '';
    calls.length = 0;
    await secondary.refreshZone('copy.test');
    assert.deepEqual(calls, [], 'not asked unsigned');
    assert.match(secondary.state().keyError, /set by half/);
    assert.match(secondary.state().zones.find((z) => z.name === 'copy.test').error, /set by half/);
    assert.equal(secondary.notified('copy.test', '127.0.0.1'), false);
    config.nsSecondaryKeyName = '';
    config.nsSecondaryKeySecret = 'c2VjcmV0c2VjcmV0c2VjcmV0';
    assert.match(secondary.state().keyError, /set by half/);
    config.nsSecondaryKeySecret = '';
    assert.equal(secondary.state().keyError, null);
    assert.equal(secondary.notified('copy.test', '127.0.0.1'), true, 'no key at all: by address, as documented');

    // taken off the list: the copy and its records are deleted, the zone of this server stays
    config.nsSecondaryZones = ['own.test'];
    // (a saved setting calls the same through config.onChange; saving here would write the settings file of the repo)
    await secondary.start();
    await until('the copy deleted', async () => !(await Zone.exists({ name: 'copy.test' })));
    assert.equal(await Record.countDocuments({ name: 'www.copy.test' }), 0);
    assert.ok(await Zone.exists({ name: 'own.test' }));
    secondary.stop();
    await mongoose.disconnect();
    await mongoose.connect(`${MONGO}/${DB_P}`, { serverSelectionTimeoutMS: 1500 });
});

withDb('end to end: one Odin is the primary of another, with TSIG; NOTIFY brings the changes at once, deletions included', async () => {
    const P = db(DB_P);
    const zone = await P.collection('zones').insertOne({ name: 'copy.test', ttl: 300, active: true, soa: soaOf(100), createdAt: new Date(), updatedAt: new Date() });
    await P.collection('records').insertMany([
        { zone: zone.insertedId, name: 'copy.test', type: 'NS', ttl: null, data: { target: 'ns1.copy.test' }, active: true },
        { zone: zone.insertedId, name: 'www.copy.test', type: 'A', ttl: 60, data: { target: '192.0.2.1' }, active: true },
        { zone: zone.insertedId, name: 'old.copy.test', type: 'TXT', ttl: 60, data: { target: 'to be deleted' }, active: true },
    ]);
    const key = { name: 'transfer.copy.test', algorithm: 'hmac-sha256', secret: SECRET };

    const secondaryPort = await freePort();
    const primary = await start('primary', DB_P, () => ({
        ODIN_NS_TRANSFER_ALLOWED: '127.0.0.1', ODIN_NS_TRANSFER_KEY_NAME: key.name, ODIN_NS_TRANSFER_KEY_SECRET: SECRET, ODIN_NS_NOTIFY: `127.0.0.1:${secondaryPort}`,
    }));
    // the secondary listens on the port the primary sends its NOTIFY to
    // the secondary also has secondaries of its own, with another key: a NOTIFY signed with that key is not the primary's
    const OTHER = crypto.randomBytes(32).toString('base64');
    const secondary = await start('secondary', DB_S, () => ({
        ODIN_NS_PORT: String(secondaryPort), ODIN_NS_SECONDARY_PRIMARY: `127.0.0.1:${primary.dns}`, ODIN_NS_SECONDARY_ZONES: 'copy.test',
        ODIN_NS_SECONDARY_KEY_NAME: key.name, ODIN_NS_SECONDARY_KEY_SECRET: SECRET,
        ODIN_NS_TRANSFER_KEY_NAME: 'downstream.copy.test', ODIN_NS_TRANSFER_KEY_SECRET: OTHER,
    }));
    const S = db(DB_S);
    await until('the first copy', async () => (await S.collection('zones').findOne({ name: 'copy.test' }))?.active === true, 15000, explainServer(secondary));
    await until('served by the secondary', async () => (await ask(secondaryPort, 'www.copy.test', 'A').catch(() => ({}))).count === 1, 15000, explainServer(secondary));
    const copy = await S.collection('zones').findOne({ name: 'copy.test' });
    assert.equal(copy.soa.serial, 100);
    assert.equal(copy.secondary.primary, `127.0.0.1:${primary.dns}`);
    assert.equal(await S.collection('records').countDocuments({ zone: copy._id }), 3);

    // a change on the primary: a record deleted, one changed, one added; the new serial is sent with NOTIFY
    await P.collection('records').deleteOne({ name: 'old.copy.test' });
    await P.collection('records').updateOne({ name: 'www.copy.test' }, { $set: { data: { target: '192.0.2.2' } } });
    await P.collection('records').insertOne({ zone: zone.insertedId, name: 'new.copy.test', type: 'A', ttl: 60, data: { target: '192.0.2.3' }, active: true });
    await P.collection('zones').updateOne({ _id: zone.insertedId }, { $set: { 'soa.serial': 101, updatedAt: new Date() } });
    const changedAt = Date.now();
    await until('the change copied', async () => (await S.collection('zones').findOne({ name: 'copy.test' })).soa.serial === 101, 15000,
        async () => `${await explainServer(secondary)()}\nprimary log:\n${(await explainServer(primary)()).split('log:\n')[1]}`);
    // NOTIFY, not the refresh time of an hour
    assert.ok(Date.now() - changedAt < 10000);
    const records = (await S.collection('records').find({ zone: copy._id }).toArray()).map((r) => `${r.type} ${r.name} ${r.data.target}`).sort();
    assert.deepEqual(records, ['A new.copy.test 192.0.2.3', 'A www.copy.test 192.0.2.2', 'NS copy.test ns1.copy.test']);
    await until('the change served', async () => (await ask(secondaryPort, 'old.copy.test', 'TXT')).rcode === 3);
    const log = fs.readdirSync(secondary.dir, { recursive: true }).filter((f) => f.endsWith('.log')).map((f) => fs.readFileSync(path.join(secondary.dir, f), 'utf8')).join('\n');
    assert.match(log, /Secondary zone copy\.test: serial 101 from 127\.0\.0\.1:\d+ \(1 change\(s\)\), 2 added, 2 removed/);

    // the copy is read-only through the API of the secondary
    const id = String(copy._id);
    const put = await fetch(`http://127.0.0.1:${secondary.http}/api/zones/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{"ttl":60}' });
    assert.equal(put.status, 409);
    // review AES-97 #2: with a key for the primary, a NOTIFY must be signed with it
    const notify = (zone) => {
        const name = Buffer.concat([...zone.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);
        return Buffer.concat([Buffer.from([0x12, 0x34, (4 << 3) | 4, 0, 0, 1, 0, 0, 0, 0, 0, 0]), name, Buffer.from([0, 6, 0, 1])]);
    };
    const keyOf = (name, secret) => named.tsig.keys([{ name, algorithm: 'hmac-sha256', secret }]).get(name);
    const sendNotify = (buf) => new Promise((resolve, reject) => {
        const socket = require('node:dgram').createSocket('udp4');
        const timer = setTimeout(() => { socket.close(); reject(new Error('no answer to the NOTIFY')); }, 2000);
        socket.on('message', (answer) => { clearTimeout(timer); socket.close(); resolve({ rcode: answer[3] & 15, aa: Boolean(answer[2] & 4), opcode: (answer[2] >> 3) & 15 }); });
        socket.send(buf, secondaryPort, '127.0.0.1');
    });
    assert.deepEqual(await sendNotify(notify('copy.test')), { rcode: 5, aa: false, opcode: 4 }, 'unsigned: REFUSED');
    assert.equal((await sendNotify(named.tsig.signRequest(notify('copy.test'), keyOf(key.name, crypto.randomBytes(32).toString('base64'))).buf)).rcode, 9, 'wrong secret: NOTAUTH');
    assert.equal((await sendNotify(named.tsig.signRequest(notify('copy.test'), keyOf('downstream.copy.test', OTHER)).buf)).rcode, 5, 'signed, but with the key of our own secondaries: REFUSED');
    assert.deepEqual(await sendNotify(named.tsig.signRequest(notify('copy.test'), keyOf(key.name, SECRET)).buf), { rcode: 0, aa: true, opcode: 4 }, 'signed with the key of the primary');

    const status = await (await fetch(`http://127.0.0.1:${secondary.http}/api/service/status`)).json();
    const state = status.dns.secondary;
    assert.equal(state.signed, true);
    assert.equal(state.zones[0].serial, 101);
    assert.equal(state.zones[0].error, null);
});

withDb('review AES-97 #3: a TSIG key of the secondaries set by half refuses every transfer, signed or not', async () => {
    const half = await start('half', `${DB_S}_half`, () => ({ ODIN_NS_TRANSFER_ALLOWED: '127.0.0.1', ODIN_NS_TRANSFER_KEY_NAME: 'transfer.half.test' }));
    await db(`${DB_S}_half`).collection('zones').insertOne({ name: 'half.test', ttl: 300, active: true, soa: soaOf(1), createdAt: new Date(), updatedAt: new Date() });
    await until('the zone loaded', async () => (await ask(half.dns, 'half.test', 'SOA')).count === 1);
    await assert.rejects(named.transfer({ host: '127.0.0.1', port: half.dns, zone: 'half.test', timeout: 3000 }), (err) => err.rcode === 'REFUSED');
    const status = await (await fetch(`http://127.0.0.1:${half.http}/api/service/status`)).json();
    assert.equal(status.dns.transfers.keyIncomplete, true);
    assert.equal(status.dns.transfers.signed, false);
    await db(`${DB_S}_half`).dropDatabase();
});

