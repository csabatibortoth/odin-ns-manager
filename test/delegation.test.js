// Delegation and glue (AES-29): a referral for what is delegated, asked over a real DNS server; no database is needed.
const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const named = require('njord-ns-server');
const zoneService = require('../services/serverService/zoneService');

const soa = { host: 'ns1.example.test', admin: 'hostmaster.example.test', serial: 1, refresh: 3600, retry: 600, expire: 604800, ttl: 300 };
const record = (name, type, target) => ({ name, type, data: { target }, ttl: 120 });
zoneService.replaceZones([zoneService.buildZone({ name: 'example.test', ttl: 120, soa }, [
    record('example.test', 'NS', 'ns1.example.test'),
    record('sub.example.test', 'NS', 'ns.sub.example.test'),
    record('sub.example.test', 'NS', 'ns1.example.test'),
    record('sub.example.test', 'NS', 'ns.elsewhere.test'),
    record('ns.sub.example.test', 'A', '192.0.2.53'),
    record('ns.sub.example.test', 'AAAA', '2001:db8::53'),
    record('hidden.sub.example.test', 'A', '192.0.2.66'),
    record('ns1.example.test', 'A', '192.0.2.1'),
    record('*.example.test', 'A', '192.0.2.9'),
    record('into.example.test', 'CNAME', 'host.sub.example.test'),
])]);

// what the server would send
async function ask(name, type = 'A') {
    const added = { answers: [], authority: [], additional: [] };
    const query = {
        _flags: {}, name: () => name, type: () => type, rcode: 'enoerr', setError(code) { this.rcode = code; },
        addAnswer: (owner, r) => added.answers.push(`${owner} ${r._type} ${r.target}`),
        addAuthority: (owner, r) => added.authority.push(`${owner} ${r._type} ${r.target ?? r.host}`),
        addAdditional: (owner, r) => added.additional.push(`${owner} ${r._type} ${r.target}`),
    };
    await zoneService.resolve(query);
    return { aa: query._flags.aa, rcode: query.rcode, ...added };
}

const referral = {
    aa: false, rcode: 'enoerr', answers: [],
    authority: ['sub.example.test NS ns.sub.example.test', 'sub.example.test NS ns1.example.test', 'sub.example.test NS ns.elsewhere.test'],
    additional: ['ns.sub.example.test A 192.0.2.53', 'ns.sub.example.test AAAA 2001:db8::53', 'ns1.example.test A 192.0.2.1'],
};

test('at and below a delegation: a referral with glue, never the wildcard, never the hidden record', async () => {
    for (const [name, type] of [['sub.example.test', 'A'], ['sub.example.test', 'NS'], ['host.sub.example.test', 'A'], ['a.b.sub.example.test', 'MX'], ['hidden.sub.example.test', 'A'], ['ns.sub.example.test', 'A']]) {
        assert.deepEqual(await ask(name, type), referral, `${name} ${type}`);
    }
});

test('the DS of the delegation, the apex and the other names stay ours', async () => {
    const ds = await ask('sub.example.test', 'DS');
    assert.deepEqual([ds.aa, ds.answers, ds.authority.length, ds.authority[0].split(' ')[1]], [true, [], 1, 'SOA']);
    const apex = await ask('example.test', 'NS');
    assert.deepEqual([apex.aa, apex.answers.length, apex.additional], [true, 1, []]);
    assert.deepEqual((await ask('other.example.test')).answers, ['other.example.test A 192.0.2.9']);
});

test('an alias into a delegation: the alias is our answer, the rest a referral', async () => {
    const answer = await ask('into.example.test');
    assert.deepEqual([answer.aa, answer.answers, answer.authority.length, answer.additional.length], [true, ['into.example.test CNAME host.sub.example.test'], 3, 3]);
});

let server;
before(async () => {
    server = named.createServer();
    server.on('query', async (query) => { await zoneService.resolve(query); server.send(query); });
    await new Promise((resolve) => server.listen(15396, '127.0.0.1', resolve));
});
after(() => new Promise((resolve) => server.close(resolve)));

test('over the wire: counts of the sections and the glue', async () => {
    const dgram = require('node:dgram');
    const name = 'host.sub.example.test';
    const message = Buffer.concat([Buffer.from([0, 1, 0, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...name.split('.').flatMap((l) => [Buffer.from([l.length]), Buffer.from(l)]), Buffer.from([0, 0, 1, 0, 1])]);
    const answer = await new Promise((resolve, reject) => {
        const socket = dgram.createSocket('udp4');
        const timer = setTimeout(() => { socket.close(); reject(new Error('no answer')); }, 2000);
        socket.on('message', (m) => { clearTimeout(timer); socket.close(); resolve(m); });
        socket.send(message, 15396, '127.0.0.1');
    });
    assert.deepEqual([6, 8, 10].map((at) => answer.readUInt16BE(at)), [0, 3, 3]);
    assert.equal(answer[2] & 0x04, 0, 'not authoritative');
});
