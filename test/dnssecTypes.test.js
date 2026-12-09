// DNSSEC for the types that are not addresses (AES-35): MX, TXT, ... are checked by the resolver of bragi-ns-client like the
// addresses are. What the upstream says is kept when it is what was validated; a set that differs is replaced by the validated
// one; what can not be rebuilt is refused; a bogus answer is a failure. AD only for a validated answer. No network: stubbed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-dnssectypes-'));
fs.writeFileSync(path.join(folder, 'settings.json'), '{}');
process.env.ODIN_SETTINGS_FILE = path.join(folder, 'settings.json');
process.env.ODIN_NS_DNSSEC = 'validate';
process.env.ODIN_NS_CACHE_ENABLED = 'false';

const named = require('njord-ns-server');
const bragi = require('bragi-ns-client');
const signing = require('freya-ns-api/services/dnsService/dnssec');

const u16 = (value) => Buffer.from([value >> 8, value & 255]);
const wire = (name) => Buffer.concat([...name.split('.').map((label) => Buffer.concat([Buffer.from([label.length]), Buffer.from(label)])), Buffer.from([0])]);
const mx = (priority, name) => ({ type: 15, ttl: 120, rdata: Buffer.concat([u16(priority), wire(name)]), data: { priority, exchange: name } });

let upstream = []; // what the recursor says: [{ record, ttl }]
let validated; // what the resolver says: { secure, records, ttl } or an error
named.createRecursor = () => ({ servers: () => ['192.0.2.53'], lookup: async () => upstream });
bragi.createLookup = () => (name, options, callback) => callback(null, []);
bragi.createResolver = () => ({ resolve: async () => { if (validated instanceof Error) throw validated; return validated; } });

const searchService = require('../services/serverService/searchService');

function query(name, type, { ad = true } = {}) {
    const labels = name.split('.').flatMap((label) => [Buffer.from([label.length]), Buffer.from(label)]);
    const raw = Buffer.concat([Buffer.from([0x12, 0x34, 0x01, ad ? 0x20 : 0x00, 0, 1, 0, 0, 0, 0, 0, 0]), ...labels, Buffer.from([0]), u16(type), u16(1)]);
    return named.Query.createQuery(named.Query.parse({ buf: raw }, { address: '127.0.0.1', port: 1 }));
}
const ask = (type, code, options) => searchService.resolve(query('signed.test', code, options)).then((q) => ({ q, answers: q._answers.map((answer) => signing.rdataOf(answer.rdata).toString('hex')) }));
const hex = (priority, name) => mx(priority, name).rdata.toString('hex');

test('the answer that was validated is kept, and has AD', async () => {
    upstream = [{ record: new named.MXRecord('mail.signed.test', { priority: 10 }), ttl: 60 }];
    validated = { secure: true, records: [mx(10, 'mail.signed.test')], ttl: 100 };
    const { q, answers } = await ask('MX', 15);
    assert.deepEqual(answers, [hex(10, 'mail.signed.test')]);
    assert.equal(q._flags.ad, true);
});

test('an answer that differs from the validated one is replaced by it (a signed name is never answered with unchecked data)', async () => {
    upstream = [{ record: new named.MXRecord('evil.example.net', { priority: 1 }), ttl: 60 }];
    validated = { secure: true, records: [mx(10, 'mail.signed.test')], ttl: 100 };
    const { q, answers } = await ask('MX', 15);
    assert.deepEqual(answers, [hex(10, 'mail.signed.test')]);
    assert.equal(q._flags.ad, true);
    assert.equal(q._answers[0].rttl, 60, 'the shorter of the two TTLs');
});

test('data that can not be rebuilt as a record is refused (SERVFAIL), not passed on', async () => {
    upstream = [{ record: new named.TXTRecord('forged'), ttl: 60 }];
    validated = { secure: true, records: [{ type: 52, ttl: 60, rdata: Buffer.from('0000', 'hex'), data: undefined }], ttl: 100 };
    const q = await searchService.resolve(query('signed.test', 52));
    assert.equal(q._answers.length, 0);
    assert.equal(q._flags.rcode, 2);
});

test('an unsigned name passes as it is, without AD; a bogus answer is SERVFAIL', async () => {
    upstream = [{ record: new named.MXRecord('mail.plain.test', { priority: 10 }), ttl: 60 }];
    validated = { secure: false, records: [mx(10, 'mail.plain.test')], ttl: 100 };
    let { q, answers } = await ask('MX', 15);
    assert.deepEqual(answers, [hex(10, 'mail.plain.test')]);
    assert.equal(q._flags.ad, false);

    validated = Object.assign(new Error('bogus'), { code: bragi.DNSSEC_BOGUS });
    ({ q } = await ask('MX', 15));
    assert.equal(q._answers.length, 0);
    assert.equal(q._flags.rcode, 2);
});

test('a lookup the resolver can not judge (it has no answer) is answered as the upstream said', async () => {
    upstream = [{ record: new named.MXRecord('mail.signed.test', { priority: 10 }), ttl: 60 }];
    validated = Object.assign(new Error('timeout'), { code: 'ETIMEOUT' });
    const { q, answers } = await ask('MX', 15);
    assert.deepEqual(answers, [hex(10, 'mail.signed.test')]);
    assert.equal(q._flags.ad, false);
});

test('records the upstream adds next to the validated ones are not passed on, so AD never covers them (review of AES-35)', async () => {
    upstream = [
        { record: new named.MXRecord('mail.signed.test', { priority: 10 }), ttl: 60 },
        { record: new named.TXTRecord('forged next to it'), ttl: 60 },
    ];
    validated = { secure: true, records: [mx(10, 'mail.signed.test')], ttl: 100 };
    const { q, answers } = await ask('MX', 15);
    assert.deepEqual(answers, [hex(10, 'mail.signed.test')]);
    assert.equal(q._flags.ad, true);
});

test('a denial proven by signatures is against records of the upstream: SERVFAIL; where both agree, no AD', async () => {
    upstream = [{ record: new named.MXRecord('evil.example.net', { priority: 1 }), ttl: 60 }];
    validated = Object.assign(new Error('no data'), { code: 'ENODATA', secure: true });
    let { q } = await ask('MX', 15);
    assert.equal(q._answers.length, 0);
    assert.equal(q._flags.rcode, 2);

    // an unproven denial (the zone is not signed) decides nothing: the upstream is believed, without AD
    validated = Object.assign(new Error('no data'), { code: 'ENODATA', secure: false });
    ({ q } = await ask('MX', 15));
    assert.equal(q._answers.length, 1);
    assert.equal(q._flags.ad, false);

    // both say there is none: NODATA, no AD
    upstream = [];
    named.createRecursor = () => ({ servers: () => ['192.0.2.53'], lookup: async () => { throw Object.assign(new Error('none'), { code: 'ENODATA' }); } });
    validated = Object.assign(new Error('no data'), { code: 'ENODATA', secure: true });
    ({ q } = await ask('MX', 15));
    assert.equal(q._answers.length, 0);
    assert.equal(q._flags.rcode, 0);
    assert.equal(q._flags.ad, false);
});

test.after(() => fs.rmSync(folder, { recursive: true, force: true }));
