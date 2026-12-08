// The skeleton of the Pi-hole import plugin (AES-6): what it takes as a backup, and what it answers.
const assert = require('node:assert/strict');
const http = require('node:http');
const { after, before, test } = require('node:test');
const express = require('express');

const manifest = require('../plugins/pihole-import/plugin.json');
const plugin = require('../plugins/pihole-import');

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

const send = async (body, type = 'application/octet-stream') => {
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': type }, body });
    return { status: res.status, body: await res.json().catch(() => null) };
};

test('only an admin may use it', () => assert.deepEqual(manifest.roles, ['admin']));

test('both generations of backups are recognized by their first bytes, also when larger than a JSON body', async () => {
    for (const [magic, kind] of [[[0x1f, 0x8b], 'pihole5'], [[0x50, 0x4b, 0x03, 0x04], 'pihole6']]) {
        const answer = await send(Buffer.concat([Buffer.from(magic), Buffer.alloc(3 * 1024 * 1024)]));
        assert.equal(answer.status, 200);
        assert.equal(answer.body.report.kind, kind);
        assert.deepEqual(answer.body.document, { format: 'freya-ns-api-export', formatVersion: 1, data: {} });
    }
});

test('anything else is refused', async () => {
    assert.equal((await send(Buffer.from('127.0.0.1 localhost'))).status, 400);
    assert.equal((await send(Buffer.alloc(0))).status, 400);
    assert.equal((await send('{"a":1}', 'application/json')).status, 400);
});
