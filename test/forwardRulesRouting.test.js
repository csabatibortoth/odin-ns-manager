// AES-44 review: aliases that cross from one route to another (public to private, private to public, private to private), overlapping
// rules, a rule server that refuses, DNSSEC switched on, IPv6 servers, other record types. Three small DNS servers on local ports play the
// default upstream and the servers of two rules and record who was asked what; no network, no database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

for (const name of Object.keys(process.env)) if (name.startsWith('ODIN_')) delete process.env[name];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-routing-'));
fs.writeFileSync(path.join(folder, 'settings.json'), '{}');
const PORT = { default: 53611, corp: 53612, dev: 53613 };
process.env.ODIN_SETTINGS_FILE = path.join(folder, 'settings.json');
process.env.ODIN_NS_UPSTREAM = `127.0.0.1:${PORT.default}`;
process.env.ODIN_NS_UPSTREAM_TIMEOUT = '500';
process.env.ODIN_NS_UPSTREAM_TRIES = '1';

const named = require('njord-ns-server');
const config = require('../config/config');
const searchService = require('../services/serverService/searchService');

const ADDRESS = { default: '192.0.2.1', corp: '10.0.0.53', dev: '10.0.0.99' };
const ALIASES = {
    default: {
        'pub.example.org': 'host.corp.example', 'plain.example.org': 'cdn.example.org',
        'loop-a.example.org': 'loop-b.example.org', 'loop-b.example.org': 'loop-a.example.org',
        ...Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`hop${i}.example.org`, `hop${i + 1}.example.org`])),
    },
    corp: { 'svc.corp.example': 'cdn.example.org', 'app.corp.example': 'tool.dev.corp.example' },
    dev: {},
};
const mode = { corp: 'answer' }; // 'refuse': the server of the rule refuses every question
const asked = { default: [], corp: [], dev: [] };
const fake = (label) => {
    const server = named.createServer();
    server.on('query', (q) => {
        const name = q.name().toLowerCase();
        asked[label].push(`${q.type()} ${name}`);
        if (mode[label] === 'refuse') q.setError('erefuse');
        else if (q.type() === 'CNAME') {
            if (ALIASES[label][name]) q.addAnswer(name, new named.CNAMERecord(ALIASES[label][name]), 60);
        } else if (q.type() === 'A') q.addAnswer(name, new named.ARecord(ADDRESS[label]), 60);
        else if (q.type() === 'AAAA') q.addAnswer(name, new named.AAAARecord(`2001:db8::${label.length}`), 60);
        else if (q.type() === 'MX') q.addAnswer(name, new named.MXRecord(`mail.${label}.example`, { priority: 10 }), 60);
        server.send(q);
    });
    return server;
};
const servers = Object.fromEntries(Object.keys(PORT).map((label) => [label, fake(label)]));

function query(name, type = 'A') {
    const labels = name.split('.').flatMap((label) => [Buffer.from([label.length]), Buffer.from(label)]);
    const code = { A: 1, AAAA: 28, MX: 15 }[type];
    const buf = Buffer.concat([Buffer.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...labels, Buffer.from([0, 0, code, 0, 1])]);
    return named.Query.createQuery(named.Query.parse({ buf }, { address: '127.0.0.1', port: 1 }));
}
const ask = async (name, type = 'A') => {
    const q = query(name, type);
    await searchService.resolve(q);
    return { rcode: q._flags.rcode, targets: q._answers.map((a) => a.rdata.target ?? a.rdata.exchange), ad: Boolean(q._flags.ad) };
};
const reset = () => {
    for (const label of Object.keys(asked)) asked[label].length = 0;
    searchService.clearCache();
};
const rules = (...entries) => config.update({ nsForwardRules: entries });

before(async () => {
    for (const [label, port] of Object.entries(PORT)) await new Promise((resolve) => servers[label].listen(port, '127.0.0.1', resolve));
});
after(async () => {
    for (const server of Object.values(servers)) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(folder, { recursive: true, force: true });
});

test('a public name that is an alias of a private one: the private name is asked of its own servers only', async () => {
    rules(`corp.example=127.0.0.1:${PORT.corp}`);
    reset();
    const result = await ask('pub.example.org');
    assert.deepEqual(result.targets, [ADDRESS.corp], 'the address comes from the servers of the rule');
    assert.ok(!asked.default.some((entry) => entry.includes('corp.example')), `the default upstream never saw the private name: ${asked.default}`);
    assert.ok(asked.corp.includes('A host.corp.example'));
});

test('a private name that is an alias of a public one: the public name is asked of the default upstream only', async () => {
    rules(`corp.example=127.0.0.1:${PORT.corp}`);
    reset();
    const result = await ask('svc.corp.example');
    assert.deepEqual(result.targets, [ADDRESS.default]);
    assert.ok(!asked.corp.some((entry) => entry.includes('cdn.example.org')), `the servers of the rule are not made to look up a public name: ${asked.corp}`);
    assert.ok(asked.default.includes('A cdn.example.org'));
});

test('a private alias into another private zone: overlapping rules, each hop at its own servers', async () => {
    rules(`corp.example=127.0.0.1:${PORT.corp}`, `dev.corp.example=127.0.0.1:${PORT.dev}`);
    reset();
    const result = await ask('app.corp.example');
    assert.deepEqual(result.targets, [ADDRESS.dev]);
    assert.ok(asked.dev.includes('A tool.dev.corp.example'));
    assert.ok(!asked.corp.includes('A tool.dev.corp.example'), 'the less specific servers are not asked for the more specific zone');
    assert.deepEqual(asked.default, []);
});

test('an alias that stays on its route is looked up there; a name without an alias costs the chain question and the answer', async () => {
    rules(`corp.example=127.0.0.1:${PORT.corp}`);
    reset();
    assert.deepEqual((await ask('plain.example.org')).targets, [ADDRESS.default]);
    assert.deepEqual(asked.default, ['CNAME plain.example.org', 'CNAME cdn.example.org', 'A plain.example.org']);
    assert.deepEqual(asked.corp, []);
});

test('record types other than A follow the same route', async () => {
    rules(`corp.example=127.0.0.1:${PORT.corp}`);
    reset();
    assert.deepEqual((await ask('hr.corp.example', 'AAAA')).targets, [`2001:db8::${'corp'.length}`]);
    assert.deepEqual((await ask('hr.corp.example', 'MX')).targets, ['mail.corp.example']);
    assert.deepEqual((await ask('www.example.org', 'MX')).targets, ['mail.default.example']);
    assert.ok(!asked.default.some((entry) => entry.includes('corp.example')));
});

test('a server of a rule that refuses: the name is refused, the default upstream is not asked', async () => {
    rules(`corp.example=127.0.0.1:${PORT.corp}`);
    reset();
    mode.corp = 'refuse';
    try {
        const result = await ask('hr.corp.example');
        assert.notEqual(result.rcode, 0);
        assert.deepEqual(result.targets, []);
        assert.deepEqual(asked.default, []);
    } finally {
        mode.corp = 'answer';
    }
});

test('with DNSSEC switched on a forwarded name is not validated against the default upstream, and never gets AD', async () => {
    config.update({ nsDnssec: 'validate' });
    try {
        rules(`corp.example=127.0.0.1:${PORT.corp}`);
        reset();
        const result = await ask('hr.corp.example');
        assert.deepEqual(result.targets, [ADDRESS.corp]);
        assert.equal(result.ad, false);
        assert.deepEqual(asked.default, [], 'no DNSKEY, DS or address question about a private name went to the default upstream');
    } finally {
        config.update({ nsDnssec: 'off' });
    }
});

test('an IPv6 server in a rule works', async (t) => {
    const v6 = fake('dev');
    try {
        await new Promise((resolve, reject) => {
            v6.once('error', reject);
            v6.listen(53614, '::1', resolve);
        });
    } catch {
        t.skip('no IPv6 loopback here');
        return;
    }
    try {
        rules('v6.example=[::1]:53614');
        reset();
        assert.deepEqual((await ask('a.v6.example')).targets, [ADDRESS.dev]);
    } finally {
        await new Promise((resolve) => v6.close(resolve));
    }
});

test('a rule that is removed: its names go to the default upstream, as before the rule', async () => {
    rules(`corp.example=127.0.0.1:${PORT.corp}`);
    reset();
    assert.deepEqual((await ask('hr.corp.example')).targets, [ADDRESS.corp]);
    rules();
    assert.deepEqual((await ask('hr.corp.example')).targets, [ADDRESS.default]);
});

test('an alias chain that loops or is cut at the hop cap is an incomplete observation: the name fails, no final lookup is made', async () => {
    rules(`corp.example=127.0.0.1:${PORT.corp}`);
    reset();
    for (const name of ['loop-a.example.org', 'hop0.example.org']) {
        const result = await ask(name);
        assert.equal(result.rcode, 2, name);
        assert.deepEqual(result.targets, [], name);
    }
    assert.ok(!asked.default.some((entry) => entry.startsWith('A ')), `no address question was sent for an incomplete chain: ${asked.default}`);
    // a chain that is complete within the cap is fine (hop8 starts a chain of 4 names; the cap rejects at 8 collected names, not probed further)
    reset();
    assert.deepEqual((await ask('hop8.example.org')).targets, [ADDRESS.default]);
});
