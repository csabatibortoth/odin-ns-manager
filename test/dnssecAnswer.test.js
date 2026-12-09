// DNSSEC answers (AES-34, AES-36): what a client with the DO flag gets from a signed zone, without a database or a validator
// (the validator run is the skill dnssec-delv-verify, delv-odin-probe.js).
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { test } = require('node:test');
const dnssec = require('freya-ns-api/services/dnsService/dnssec');
const zoneService = require('../services/serverService/zoneService');
const answer = require('../services/serverService/dnssecAnswer');

const soa = { host: 'ns1.example.test', admin: 'hostmaster.example.test', serial: 1, refresh: 3600, retry: 600, expire: 604800, ttl: 300 };
const rec = (name, type, target) => ({ name, type, data: { target }, ttl: 120 });
const records = [
    rec('example.test', 'NS', 'ns1.example.test'), rec('ns1.example.test', 'A', '192.0.2.1'), rec('www.example.test', 'A', '192.0.2.2'),
    rec('*.wild.example.test', 'A', '192.0.2.9'), rec('host.l1.l2.example.test', 'A', '192.0.2.7'),
    rec('sub.example.test', 'NS', 'ns.sub.example.test'), rec('ns.sub.example.test', 'A', '192.0.2.53'),
];
const key = dnssec.loadKey('example.test', dnssec.createKey());
const signedZone = () => zoneService.buildZone({ name: 'example.test', ttl: 120, soa }, records, '', [key]);

// a query as the server gives it: edns, the sections, the DO flag
function makeQuery(name, type, dnssecOk) {
    const sections = { answers: [], authority: [], additional: [] };
    const query = {
        _flags: {}, rcode: 'enoerr', ok: false,
        name: () => name, type: () => type, edns: () => (dnssecOk === undefined ? null : { version: 0, udpSize: 1232, do: dnssecOk }),
        setError(code) { this.rcode = code; }, setDnssecOk() { this.ok = true; },
        addAnswer: (owner, record, ttl) => sections.answers.push({ name: owner, type: record._type, record, ttl }),
        addAuthority: (owner, record, ttl) => sections.authority.push({ name: owner, type: record._type, record, ttl }),
        addAdditional: (owner, record, ttl) => sections.additional.push({ name: owner, type: record._type, record, ttl }),
        answers: () => sections.answers, authority: () => sections.authority,
    };
    return Object.assign(query, { sections });
}
async function ask(name, type, dnssecOk = true) {
    const query = makeQuery(name, type, dnssecOk);
    await zoneService.resolve(query);
    return query;
}
const types = (list) => list.map((entry) => `${entry.name} ${entry.type}`);

test('without the DO flag nothing is signed; an unsigned zone never is', async () => {
    zoneService.replaceZones([signedZone()]);
    const plain = await ask('www.example.test', 'A', false);
    assert.deepEqual(types(plain.sections.answers), ['www.example.test A']);
    assert.equal(plain.ok, false);
    zoneService.replaceZones([zoneService.buildZone({ name: 'example.test', ttl: 120, soa }, records)]);
    const unsigned = await ask('www.example.test', 'A', true);
    assert.deepEqual(types(unsigned.sections.answers), ['www.example.test A']);
    assert.equal(answer.isSigned(zoneService.buildZone({ name: 'example.test', ttl: 120, soa }, records)), false);
});

test('a positive answer carries one signature over the set, made with the key', async () => {
    zoneService.replaceZones([signedZone()]);
    const query = await ask('www.example.test', 'A');
    assert.equal(query.ok, true, 'the DO flag is echoed');
    assert.equal(query.sections.answers.length, 2);
    const [data, sig] = query.sections.answers;
    assert.equal(data.type, 'A');
    assert.equal(sig.name, 'www.example.test');
    assert.equal(sig.ttl, data.ttl);
    // the signature of the same set made here verifies with the public key
    const rdatas = [dnssec.rdataOf(data.record)];
    const now = Math.floor(Date.now() / 1000);
    const made = dnssec.sign(key, { owner: 'www.example.test', type: 'A', ttl: 120, rdatas, inception: now - 60, expiration: now + 60 });
    const head = made.subarray(0, made.length - 64);
    const wire = Buffer.concat([head, dnssec.wireName('www.example.test'), Buffer.from([0, 1, 0, 1, 0, 0, 0, 120, 0, rdatas[0].length]), rdatas[0]]);
    assert.ok(crypto.verify('sha256', wire, { key: crypto.createPublicKey(key.privateKey), dsaEncoding: 'ieee-p1363' }, made.subarray(made.length - 64)));
});

test('DNSKEY, CDS and CDNSKEY at the top come from the keys, and the answer is signed', async () => {
    zoneService.replaceZones([signedZone()]);
    for (const type of ['DNSKEY', 'CDS', 'CDNSKEY']) {
        const query = await ask('example.test', type);
        assert.equal(query.sections.answers.length, 2, type);
    }
    const sub = await ask('www.example.test', 'DNSKEY');
    assert.deepEqual(types(sub.sections.authority).slice(0, 1), ['example.test SOA']);
});

test('NXDOMAIN: the SOA, the covering NSEC and the NSEC of the wildcard, each signed', async () => {
    zoneService.replaceZones([signedZone()]);
    const query = await ask('nothere.example.test', 'A');
    assert.equal(query.rcode, 'enoname');
    const kinds = query.sections.authority.map((entry) => entry.type);
    assert.equal(kinds.filter((type) => /NSEC|TYPE47/.test(type)).length >= 2, true, kinds.join());
    assert.equal(kinds.filter((type) => /RRSIG|TYPE46/.test(type)).length >= 3, true);
});

test('NODATA of a name, of an empty non-terminal and of a wildcard each get an NSEC', async () => {
    zoneService.replaceZones([signedZone()]);
    for (const [name, nsecs] of [['www.example.test', 1], ['l1.l2.example.test', 1], ['any.wild.example.test', 1]]) {
        const query = await ask(name, 'MX');
        const nsec = query.sections.authority.filter((entry) => /NSEC|TYPE47/.test(entry.type));
        assert.equal(nsec.length, nsecs, name);
        assert.equal(query.rcode, 'enoerr', name);
    }
});

test('a wildcard answer is signed under the wildcard and proves that no closer name exists', async () => {
    zoneService.replaceZones([signedZone()]);
    const query = await ask('any.wild.example.test', 'A');
    assert.equal(query.sections.answers.length, 2);
    assert.equal(query.sections.authority.filter((entry) => /NSEC|TYPE47/.test(entry.type)).length, 1);
});

test('a referral has the NSEC that says the delegation has no DS', async () => {
    zoneService.replaceZones([signedZone()]);
    const query = await ask('host.sub.example.test', 'A');
    assert.equal(query._flags.aa, false);
    assert.ok(query.sections.authority.some((entry) => entry.type === 'NS'));
    assert.ok(query.sections.authority.some((entry) => /NSEC|TYPE47/.test(entry.type)));
});

test('signatures are kept, and made again when they near their end', async () => {
    const zone = signedZone();
    zoneService.replaceZones([zone]);
    const first = (await ask('www.example.test', 'A')).sections.answers[1].record;
    const again = (await ask('www.example.test', 'A')).sections.answers[1].record;
    assert.equal(first, again, 'the same signature object: from the memory of the zone');
    answer.setClock(() => Math.floor(Date.now() / 1000) + answer.VALIDITY - 3600);
    try {
        const renewed = (await ask('www.example.test', 'A')).sections.answers[1].record;
        assert.notEqual(renewed, first);
    } finally {
        answer.setClock(() => Math.floor(Date.now() / 1000));
    }
});

test('a signed zone is not transferred (secondaries would serve it unsigned or with expired signatures)', () => {
    zoneService.replaceZones([signedZone()]);
    assert.equal(zoneService.transferZone('example.test'), null);
    zoneService.replaceZones([zoneService.buildZone({ name: 'example.test', ttl: 120, soa }, records)]);
    assert.notEqual(zoneService.transferZone('example.test'), null);
});

test('a zone whose keys can not be read answers SERVFAIL, never unsigned', async () => {
    const zone = zoneService.buildZone({ name: 'example.test', ttl: 120, soa }, records);
    zone.broken = true;
    zoneService.replaceZones([zone]);
    for (const dnssecOk of [true, false]) assert.equal((await ask('www.example.test', 'A', dnssecOk)).rcode, 'eserver');
});
