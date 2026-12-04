// The AD bit of forwarded answers (AES-92): set only when DNSSEC validated every address of the answer, and only for a
// client that asked for it (AD or DO, query.adRequested() of njord-ns-server). Never for an insecure name, nor with
// DNSSEC off, nor for a client that did not ask. The recursor and the validating lookup are stubbed: no network.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-adflag-'));
fs.writeFileSync(path.join(folder, 'settings.json'), '{}');
process.env.ODIN_SETTINGS_FILE = path.join(folder, 'settings.json');
process.env.ODIN_NS_DNSSEC = 'validate';
process.env.ODIN_NS_CACHE_ENABLED = 'false';

const named = require('njord-ns-server');
const bragi = require('bragi-ns-client');

// signed.test answers with validated addresses, plain.test with unsigned ones
const SECURE = new Set(['signed.test']);
named.createRecursor = () => ({
    servers: () => ['192.0.2.53'],
    lookup: async () => [{ record: new named.ARecord('192.0.2.1'), ttl: 60 }],
});
bragi.createLookup = () => (name, options, callback) =>
    callback(null, [{ address: '192.0.2.1', secure: SECURE.has(name) }]);

const searchService = require('../services/serverService/searchService');

// a query of njord-ns-server for name A, with the flags and an OPT record (DO) as given
function query(name, { ad = false, dnssecOk = false } = {}) {
    const labels = name.split('.').flatMap((label) => [Buffer.from([label.length]), Buffer.from(label)]);
    const parts = [Buffer.from([0x12, 0x34, 0x01, ad ? 0x20 : 0x00, 0, 1, 0, 0, 0, 0, 0, dnssecOk ? 1 : 0]), ...labels, Buffer.from([0, 0, 1, 0, 1])];
    if (dnssecOk) parts.push(Buffer.from([0, 0, 41, 0x10, 0, 0, 0, 0x80, 0, 0, 0]));
    return named.Query.createQuery(named.Query.parse({ buf: Buffer.concat(parts) }, { address: '127.0.0.1', port: 1 }));
}
const ad = async (name, flags) => {
    const q = await searchService.resolve(query(name, flags));
    assert.equal(q._answers.length, 1);
    return q._flags.ad;
};

test('a validated answer has AD for a client that set AD, or DO', async () => {
    assert.equal(await ad('signed.test', { ad: true }), true);
    assert.equal(await ad('signed.test', { dnssecOk: true }), true);
});

test('no AD for a client that did not ask, nor for an unsigned name', async () => {
    assert.equal(await ad('signed.test', {}), false);
    assert.equal(await ad('plain.test', { ad: true }), false);
    assert.equal(await ad('plain.test', { dnssecOk: true }), false);
});

test.after(() => fs.rmSync(folder, { recursive: true, force: true }));
