// Negative answers of the own zones (AES-26, RFC 2308): NXDOMAIN and NODATA carry the SOA record of the zone in the
// authority section, with the negative TTL (the smaller of the SOA record's TTL and its minimum), so resolvers cache
// them; a positive answer has no authority section. A truncated answer has none either. No database is needed.
const assert = require('node:assert/strict');
const dgram = require('node:dgram');
const { after, before, test } = require('node:test');

const named = require('njord-ns-server');
const zoneService = require('../services/serverService/zoneService');
const { truncate } = require('../services/serverService/rateLimitService');

const soa = { host: 'ns1.example.com', admin: 'hostmaster.example.com', serial: 2026120400, refresh: 3600, retry: 600, expire: 604800, ttl: 900 };
const record = (name, type, data, ttl = null) => ({ name, type, data, ttl });

const example = zoneService.buildZone({ name: 'example.com', ttl: 300, soa }, [
    record('example.com', 'NS', { target: 'ns1.example.com' }),
    record('www.example.com', 'A', { target: '192.0.2.2' }),
    record('alias.example.com', 'CNAME', { target: 'www.example.com' }),
    record('dangling.example.com', 'CNAME', { target: 'gone.example.com' }),
    record('*.apps.example.com', 'A', { target: '192.0.2.9' }),
]);
const sub = zoneService.buildZone({ name: 'sub.example.com', ttl: 300, soa: { ...soa, host: 'ns1.sub.example.com', ttl: 120 } }, [
    record('www.sub.example.com', 'A', { target: '198.51.100.1' }),
]);

const TYPES = { A: 1, MX: 15, TXT: 16 };
function packet(name, type) {
    const labels = name.split('.').flatMap((label) => [Buffer.from([label.length]), Buffer.from(label)]);
    return Buffer.concat([Buffer.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...labels, Buffer.from([0, 0, TYPES[type], 0, 1])]);
}
async function ask(name, type = 'A') {
    const query = named.Query.createQuery(named.Query.parse({ buf: packet(name, type) }, { address: '127.0.0.1', port: 1 }));
    assert.ok(await zoneService.resolve(query), `${name} is ours`);
    return {
        rcode: query._flags.rcode,
        aa: query._flags.aa,
        answers: query.answers().map((r) => `${r.name} ${r.type}`),
        authority: query.authority().map((r) => `${r.name} ${r.type} ${r.ttl} ${r.record.host}`),
        query,
    };
}

const server = named.createServer();
before(async () => {
    zoneService.replaceZones([example, sub]);
    server.on('query', async (query) => {
        if (!(await zoneService.resolve(query))) query.setError('erefuse');
        server.send(query);
    });
    await new Promise((resolve) => server.listen(53533, '127.0.0.1', resolve));
});
after(() => new Promise((resolve) => server.close(resolve)));

test('a name that does not exist: NXDOMAIN, AA, the SOA of its zone with the negative TTL', async () => {
    assert.deepEqual(await ask('nope.example.com').then(({ query, ...rest }) => rest), {
        rcode: 3, aa: true, answers: [], authority: ['example.com SOA 900 ns1.example.com'],
    });
});

test('a name without a record of the type: NOERROR, no answers, the SOA (NODATA); also an empty non-terminal', async () => {
    const nodata = await ask('www.example.com', 'MX');
    assert.deepEqual([nodata.rcode, nodata.answers, nodata.authority], [0, [], ['example.com SOA 900 ns1.example.com']]);
    const between = await ask('apps.example.com');
    assert.deepEqual([between.rcode, between.answers.length, between.authority.length], [0, 0, 1]);
    const wildcard = await ask('x.apps.example.com', 'TXT');
    assert.deepEqual([wildcard.rcode, wildcard.authority.length], [0, 1]);
});

test('the SOA is the one of the zone that answers: a sub-zone has its own', async () => {
    const answer = await ask('nope.sub.example.com');
    assert.deepEqual([answer.rcode, answer.authority], [3, ['sub.example.com SOA 120 ns1.sub.example.com']]);
});

test('a CNAME chain inside the zones: the code and the SOA are of the last name (RFC 6604, RFC 2308 2.1, 2.2)', async () => {
    const dangling = await ask('dangling.example.com');
    assert.deepEqual([dangling.rcode, dangling.answers, dangling.authority.length], [3, ['dangling.example.com CNAME'], 1]);
    const nodata = await ask('alias.example.com', 'MX');
    assert.deepEqual([nodata.rcode, nodata.answers, nodata.authority.length], [0, ['alias.example.com CNAME'], 1]);
});

test('a positive answer has no authority section', async () => {
    for (const name of ['www.example.com', 'alias.example.com', 'x.apps.example.com']) {
        const answer = await ask(name);
        assert.equal(answer.rcode, 0);
        assert.ok(answer.answers.length > 0);
        assert.deepEqual(answer.authority, [], name);
    }
});

test('over the wire: nsCount 1 for NXDOMAIN; a truncated answer drops the authority records too', async () => {
    const answer = await new Promise((resolve, reject) => {
        const socket = dgram.createSocket('udp4');
        const timer = setTimeout(() => { socket.close(); reject(new Error('no answer')); }, 2000);
        socket.on('message', (m) => { clearTimeout(timer); socket.close(); resolve(m); });
        socket.send(packet('nope.example.com', 'A'), 53533, '127.0.0.1');
    });
    assert.deepEqual([answer[3] & 0x0f, answer.readUInt16BE(6), answer.readUInt16BE(8)], [3, 0, 1]);

    const { query } = await ask('nope.example.com');
    truncate(query);
    query.encode();
    assert.deepEqual([query._raw.buf.readUInt16BE(6), query._raw.buf.readUInt16BE(8), query._flags.tc], [0, 0, true]);
});
