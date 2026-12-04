// todo 4.1: the record types of njord-ns-server 2.6.0 in Odin's zones (CAA, TLSA, SSHFP, NAPTR, SVCB, HTTPS, DNAME
// and any other data type as a generic record), answered over a real DNS server on a local port, and carried by AXFR.
// A DNAME redirects the names below it (RFC 6672): the DNAME, a CNAME made from it, then the records of the new name.
// No database is needed.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const { after, before, test } = require('node:test');

const named = require('njord-ns-server');
const { queryTypes } = require('njord-ns-server/lib/protocol');
const { parseAnswer } = require('njord-ns-server/lib/transfer');
const zoneService = require('../services/serverService/zoneService');

const PORT = 53541;
const soa = { host: 'ns1.types.test', admin: 'hostmaster.types.test', serial: 1, refresh: 3600, retry: 600, expire: 604800, ttl: 300 };
const record = (name, type, data, ttl = null) => ({ name, type, data, ttl });
const TLSA = 'd2abde240d7cd3ee6b4b28c54df034b97983a1d16e8a410e4561cb106618e971';

const zone = zoneService.buildZone({ name: 'types.test', ttl: 300, soa }, [
    record('types.test', 'NS', { target: 'ns1.types.test' }),
    record('types.test', 'CAA', { flags: 0, tag: 'issue', value: 'letsencrypt.org' }),
    record('types.test', 'HTTPS', { priority: 1, target: '.', params: { alpn: ['h2', 'h3'], port: 8443 } }),
    record('_443._tcp.www.types.test', 'TLSA', { usage: 3, selector: 1, matchingType: 1, certificate: TLSA }),
    record('host.types.test', 'SSHFP', { algorithm: 4, fingerprintType: 2, fingerprint: 'ab'.repeat(32) }),
    record('sip.types.test', 'NAPTR', { order: 100, preference: 10, flags: 'S', service: 'SIP+D2U', regexp: '', replacement: '_sip._udp.types.test' }),
    record('_dns.types.test', 'SVCB', { priority: 1, target: 'dns.types.test', params: { alpn: ['h2'], dohpath: '/dns-query{?dns}' } }),
    record('hinfo.types.test', 'HINFO', { rdata: '03783836054c696e7578' }),
    record('private.types.test', 'TYPE65280', { rdata: '0102' }),
    record('old.types.test', 'DNAME', { target: 'new.types.test' }, 120),
    record('www.new.types.test', 'A', { target: '192.0.2.80' }),
    record('away.types.test', 'DNAME', { target: 'example.net' }),
    record('bad.types.test', 'TLSA', { usage: 3, selector: 1, matchingType: 1, certificate: 'abcd' }),
]);

const server = named.createServer();
before(async () => {
    zoneService.replaceZones([zone]);
    server.on('query', async (query) => {
        if (!(await zoneService.resolve(query))) query.setError('erefuse');
        server.send(query);
    });
    await new Promise((resolve) => server.listen(PORT, '127.0.0.1', resolve));
});
after(() => new Promise((resolve) => server.close(resolve)));

function ask(name, type) {
    const code = typeof type === 'number' ? type : queryTypes[type];
    const id = crypto.randomInt(0x10000);
    const labels = Buffer.concat([...name.split('.').map((l) => Buffer.concat([Buffer.from([l.length]), Buffer.from(l)])), Buffer.from([0])]);
    const message = Buffer.concat([Buffer.from([id >> 8, id & 255, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]), labels, Buffer.from([code >> 8, code & 255, 0, 1])]);
    return new Promise((resolve, reject) => {
        const socket = dgram.createSocket('udp4');
        const timer = setTimeout(() => { socket.close(); reject(new Error('no answer')); }, 2000);
        socket.on('message', (answer) => { clearTimeout(timer); socket.close(); resolve(parseAnswer(answer)); });
        socket.send(message, PORT, '127.0.0.1');
    });
}
const lines = (answer) => answer.records.map((r) => `${r.name} ${r.ttl} ${r.type} ${JSON.stringify(r.data)}`);

test('a record that can not be sent is reported, not loaded', () => {
    assert.deepEqual(zone.skipped, ['TLSA bad.types.test: invalid certificate']);
});

test('each new type is answered with its data', async () => {
    assert.deepEqual(lines(await ask('types.test', 'CAA')), ['types.test 300 CAA {"flags":0,"tag":"issue","value":"letsencrypt.org"}']);
    assert.deepEqual(lines(await ask('types.test', 'HTTPS')), ['types.test 300 HTTPS {"priority":1,"target":".","params":{"alpn":["h2","h3"],"port":8443}}']);
    assert.equal((await ask('_443._tcp.www.types.test', 'TLSA')).records[0].data.certificate, TLSA);
    assert.equal((await ask('host.types.test', 'SSHFP')).records[0].data.fingerprint, 'ab'.repeat(32));
    assert.equal((await ask('sip.types.test', 'NAPTR')).records[0].data.replacement, '_sip._udp.types.test');
    assert.deepEqual((await ask('_dns.types.test', 'SVCB')).records[0].data.params, { alpn: ['h2'], dohpath: '/dns-query{?dns}' });
    assert.deepEqual(lines(await ask('hinfo.types.test', 'HINFO')), ['hinfo.types.test 300 HINFO {"rdata":"03783836054c696e7578"}']);
    assert.deepEqual(lines(await ask('private.types.test', 65280)), ['private.types.test 300 TYPE65280 {"rdata":"0102"}']);
    // a type the name has none of: NODATA with the SOA
    const none = await ask('types.test', 'TLSA');
    assert.equal(none.rcode, 0);
    assert.deepEqual(none.records, []);
});

test('a DNAME redirects the names below it: the DNAME, a CNAME made from it, the records of the new name', async () => {
    const answer = await ask('www.old.types.test', 'A');
    assert.equal(answer.rcode, 0);
    assert.deepEqual(lines(answer), [
        'old.types.test 120 DNAME {"target":"new.types.test"}',
        'www.old.types.test 120 CNAME {"target":"www.new.types.test"}',
        'www.new.types.test 300 A {"target":"192.0.2.80"}',
    ]);
    // the owner itself is not redirected
    assert.deepEqual(lines(await ask('old.types.test', 'DNAME')), ['old.types.test 120 DNAME {"target":"new.types.test"}']);
    assert.equal((await ask('old.types.test', 'A')).records.length, 0);
    // the new name does not exist: the code is of the last name (RFC 6604)
    const missing = await ask('nothere.old.types.test', 'A');
    assert.equal(missing.rcode, 3);
    assert.equal(missing.records.length, 2);
    // a query for the CNAME gets the DNAME and the CNAME only
    assert.equal((await ask('www.old.types.test', 'CNAME')).records.length, 2);
    // a new name outside our zones is left to the upstream lookup (here: nothing), the DNAME and the CNAME stay
    const away = await ask('a.b.away.types.test', 'A');
    assert.deepEqual(lines(away).slice(0, 2), ['away.types.test 300 DNAME {"target":"example.net"}', 'a.b.away.types.test 300 CNAME {"target":"a.b.example.net"}']);
    // a new name longer than 253 is YXDOMAIN (RFC 6672 2.2)
    const long = `${'a'.repeat(60)}.${'b'.repeat(60)}.${'c'.repeat(60)}.${'d'.repeat(50)}.old.types.test`;
    const tooLong = zoneService.buildZone({ name: 'types.test', ttl: 300, soa }, [record('old.types.test', 'DNAME', { target: `${'e'.repeat(40)}.new.types.test` })]);
    zoneService.replaceZones([tooLong]);
    try {
        const yx = await ask(long, 'A');
        assert.equal(yx.rcode, 6);
    } finally {
        zoneService.replaceZones([zone]);
    }
});

test('an AXFR of the zone carries the new types', () => {
    const content = zoneService.transferZone('types.test');
    const types = content.records.map((r) => r.record._type).sort();
    assert.deepEqual(types, ['A', 'CAA', 'DNAME', 'DNAME', 'HINFO', 'HTTPS', 'NAPTR', 'NS', 'SSHFP', 'SVCB', 'TLSA', 'TYPE65280']);
});

test('review AES-33: an SVCB record stored with an inherited parameter name is skipped, the zone is answered on', async () => {
    const stored = zoneService.buildZone({ name: 'types.test', ttl: 300, soa }, [
        record('types.test', 'CAA', { flags: 0, tag: 'issue', value: 'letsencrypt.org' }),
        record('c.types.test', 'SVCB', { priority: 1, target: '.', params: { constructor: '' } }),
        record('t.types.test', 'HTTPS', { priority: 1, target: '.', params: { toString: '00' } }),
        record('p.types.test', 'HTTPS', JSON.parse('{"priority": 1, "target": ".", "params": {"__proto__": "00"}}')),
    ]);
    assert.deepEqual(stored.skipped.map((line) => line.split(':')[0]), ['SVCB c.types.test', 'HTTPS t.types.test', 'HTTPS p.types.test']);
    zoneService.replaceZones([stored]);
    try {
        assert.equal((await ask('types.test', 'CAA')).records.length, 1, 'the rest of the zone is answered');
        const none = await ask('c.types.test', 'SVCB');
        assert.equal(none.rcode, 3, 'the skipped record is not there: no such name');
    } finally {
        zoneService.replaceZones([zone]);
    }
});
