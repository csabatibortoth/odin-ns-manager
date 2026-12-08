// The Pi-hole import plugin (AES-6 to AES-9): reading a Teleporter zip, and what becomes of its records.
const assert = require('node:assert/strict');
const http = require('node:http');
const zlib = require('node:zlib');
const { after, before, test } = require('node:test');
const express = require('express');

const manifest = require('../plugins/pihole-import/plugin.json');
const plugin = require('../plugins/pihole-import');
const { convert } = require('../plugins/pihole-import/convert');

// a zip as Pi-hole writes it (deflate); `claimed` lies about the size of an entry
function zip(files, { claimed } = {}) {
    const locals = [];
    const central = [];
    let offset = 0;
    for (const [name, text] of Object.entries(files)) {
        const packed = zlib.deflateRawSync(Buffer.from(text));
        const local = Buffer.alloc(30);
        local.writeUInt32LE(0x04034b50, 0);
        local.writeUInt16LE(8, 8);
        local.writeUInt16LE(Buffer.byteLength(name), 26);
        const entry = Buffer.alloc(46);
        entry.writeUInt32LE(0x02014b50, 0);
        entry.writeUInt16LE(8, 10);
        entry.writeUInt32LE(packed.length, 20);
        entry.writeUInt32LE(claimed ?? Buffer.byteLength(text), 24);
        entry.writeUInt16LE(Buffer.byteLength(name), 28);
        entry.writeUInt32LE(offset, 42);
        locals.push(local, Buffer.from(name), packed);
        central.push(entry, Buffer.from(name));
        offset += 30 + Buffer.byteLength(name) + packed.length;
    }
    const directory = Buffer.concat(central);
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(Object.keys(files).length, 10);
    end.writeUInt32LE(directory.length, 12);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, directory, end]);
}

const TOML = `
[dns]
  upstreams = [ "192.0.2.53" ]
  # hosts = [ "this is a comment" ]
  hosts = [
    "192.0.2.10 NAS.home.test", # with a comment
    "192.0.2.11 printer.home.test printer",
    "2001:db8::1 six.home.test",
    "not-an-address x.home.test"
  ] ### CHANGED, default = []
  cnameRecords = [ "www.home.test,nas.home.test", 'files.home.test,nas.home.test,300', "alone" ]

[dns.domain]
  name = "home.test"

[webserver]
  hosts = [ "198.51.100.1 not.from.dns" ]
`;
const backup = (toml = TOML) => zip({ 'etc/hosts': '127.0.0.1 localhost', 'etc/pihole/pihole.toml': toml });

test('only an admin may use it', () => assert.deepEqual(manifest.roles, ['admin']));

test('the local records and aliases of dns, and nothing else', () => {
    const { document, report } = convert(backup());
    assert.deepEqual(document.data.records.map((r) => `${r.name} ${r.type} ${r.data.target}${r.ttl ? ` ${r.ttl}` : ''}`), [
        'nas.home.test A 192.0.2.10',
        'printer.home.test A 192.0.2.11',
        'printer A 192.0.2.11',
        'six.home.test AAAA 2001:db8::1',
        'www.home.test CNAME nas.home.test',
        'files.home.test CNAME nas.home.test 300',
    ]);
    assert.deepEqual(report.recognized.map((item) => item.count), [4, 2]);
    assert.equal(report.notes.length, 2, 'what is left out is said');
    assert.deepEqual(convert(backup('[dns]\n  hosts = []\n')).document.data, {});
});

test('damaged, oversized and foreign files are refused, never crashing', () => {
    assert.equal(convert(Buffer.from('127.0.0.1 localhost')), null);
    assert.equal(convert(zip({ 'something/else.txt': 'x' })), null);
    assert.equal(convert(zip({ '../../etc/pihole/pihole.toml': TOML })), null, 'only the exact name');
    assert.throws(() => convert(Buffer.from([0x1f, 0x8b, 8, 0])), /Pi-hole 5/);
    assert.throws(() => convert(backup().subarray(0, 100)), /damaged/);
    const bomb = '#'.repeat(6 * 1024 * 1024);
    assert.throws(() => convert(backup(bomb)), /too large/);
    assert.throws(() => convert(zip({ 'etc/pihole/pihole.toml': bomb }, { claimed: 10 })), RangeError, 'a size that lies');
    assert.throws(() => convert(backup('[dns]\n  hosts = [ "192.0.2.1 a"\n')), /can not be read/);
});

test('too many records are refused before they are built: one huge line, or very many lines', () => {
    const names = Array.from({ length: 200000 }, (_, i) => `n${i}`).join(' ');
    assert.throws(() => convert(backup(`[dns]\n  hosts = [ "192.0.2.1 ${names}" ]\n`)), /more than 10000 records/);
    const lines = Array.from({ length: 10001 }, () => '"x"').join(',');
    assert.throws(() => convert(backup(`[dns]\n  hosts = [ ${lines} ]\n`)), /more than 10000 entries/);
    const most = Array.from({ length: 10000 }, (_, i) => `n${i}`).join(' ');
    assert.equal(convert(backup(`[dns]\n  hosts = [ "192.0.2.1 ${most}" ]\n`)).document.data.records.length, 10000);
});

let server, url;
before(async () => {
    const router = express.Router();
    router.use(express.json({ limit: '1mb' })); // as the plugin service does
    plugin.activate({ router });
    const app = express();
    app.use(router);
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${server.address().port}/preview`;
});
after(() => server.close());

test('the route takes the file and answers 400 for what is not one', async () => {
    const send = async (body, type = 'application/octet-stream') => {
        const res = await fetch(url, { method: 'POST', headers: { 'content-type': type }, body });
        return { status: res.status, body: await res.json().catch(() => null) };
    };
    assert.equal((await send(backup())).body.report.kind, 'pihole6');
    for (const body of [Buffer.from('text'), Buffer.alloc(0), backup().subarray(0, 100), zip({ 'etc/pihole/pihole.toml': '#'.repeat(6 * 1024 * 1024) }, { claimed: 1 })]) {
        assert.equal((await send(body)).status, 400);
    }
    assert.equal((await send('{"a":1}', 'application/json')).status, 400);
});
