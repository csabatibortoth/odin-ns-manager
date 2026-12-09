// Conditional forwarding (AES-44): a domain is asked of its own servers, the rest of the default upstream. Two small DNS
// servers on local ports play the default upstream and the servers of a rule; no network, no database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

for (const name of Object.keys(process.env)) if (name.startsWith('ODIN_')) delete process.env[name];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-forward-'));
const DEFAULT = 53561;
const CORP = 53562;
const CORP2 = 53563;
// wrong rules in the settings file (they are not checked when read): the names below them must fail, not go to the upstream
fs.writeFileSync(path.join(folder, 'settings.json'), JSON.stringify({ nsForwardRules: ['bad.example=not-an-address', 'half.example=nope;127.0.0.1:' + CORP, 'noserver.example', 'typo.example 127.0.0.1:9', 'colon.example:127.0.0.1:9', 'semi.example;127.0.0.1:9', '"quoted.example"=127.0.0.1:9', "'single.example'=127.0.0.1:9", 'https://url.example/=127.0.0.1:9', '*.wild.example=127.0.0.1:9', 'büro.example=127.0.0.1:9', 'mü.example 127.0.0.1:9'] }));
process.env.ODIN_SETTINGS_FILE = path.join(folder, 'settings.json');
process.env.ODIN_NS_UPSTREAM = `127.0.0.1:${DEFAULT}`;
process.env.ODIN_NS_UPSTREAM_TIMEOUT = '500';
process.env.ODIN_NS_UPSTREAM_TRIES = '1';

const named = require('njord-ns-server');
const config = require('../config/config');
const forwardRules = require('../services/serverService/forwardRules');
const searchService = require('../services/serverService/searchService');

const asked = { default: [], corp: [], corp2: [] };
const delay = { corp: 0 }; // milliseconds the server of a rule waits before it answers
// every server answers an A question with its own address, so the answer says who was asked
const fake = (label, address) => {
    const server = named.createServer();
    server.on('query', (q) => {
        asked[label].push(`${q.type()} ${q.name().toLowerCase()}`);
        if (q.type() === 'A') q.addAnswer(q.name(), new named.ARecord(address), 60);
        else if (q.type() === 'PTR') q.addAnswer(q.name(), new named.PTRRecord(`${label}.example`), 60);
        if (delay[label]) setTimeout(() => server.send(q), delay[label]);
        else server.send(q);
    });
    return server;
};
const servers = [[fake('default', '192.0.2.1'), DEFAULT], [fake('corp', '10.0.0.53'), CORP], [fake('corp2', '10.0.0.54'), CORP2]];

function query(name, type = 'A') {
    const labels = name.split('.').flatMap((label) => [Buffer.from([label.length]), Buffer.from(label)]);
    const code = { A: 1, PTR: 12 }[type];
    const buf = Buffer.concat([Buffer.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...labels, Buffer.from([0, 0, code, 0, 1])]);
    return named.Query.createQuery(named.Query.parse({ buf }, { address: '127.0.0.1', port: 1 }));
}
const answer = async (name, type = 'A') => {
    const q = query(name, type);
    await searchService.resolve(q);
    return q._answers.map((a) => a.rdata.target);
};
const rules = (...entries) => config.update({ nsForwardRules: entries });

before(async () => {
    for (const [server, port] of servers) await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve));
});
after(async () => {
    for (const [server] of servers) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(folder, { recursive: true, force: true });
});

test('a rule: its domain parses, a server may have a port or be IPv6, several servers are separated by ;', () => {
    assert.deepEqual(forwardRules.parse('Corp.Example.=10.0.0.53'), { domain: 'corp.example', servers: ['10.0.0.53'] });
    assert.deepEqual(forwardRules.parse('10.in-addr.arpa = 192.168.1.1:5353 ; [2001:db8::53]:53'), { domain: '10.in-addr.arpa', servers: ['192.168.1.1:5353', '[2001:db8::53]:53'] });
    assert.deepEqual(forwardRules.parse('lan=10.0.0.1').domain, 'lan');
    for (const bad of ['corp.example', 'corp.example=', '=10.0.0.1', 'corp.example=not-an-address', 'corp.example=10.0.0.1;nope', 'bad domain.example=10.0.0.1', '.=10.0.0.1', `${'a'.repeat(64)}.example=10.0.0.1`]) {
        assert.ok(forwardRules.parse(bad).error, bad);
    }
});

test('the setting refuses a duplicate domain, too many servers and too many rules, and says why', () => {
    assert.equal(forwardRules.check(['a.example=10.0.0.1', 'b.example=10.0.0.2']), true);
    assert.match(forwardRules.check(['a.example=10.0.0.1', 'A.example=10.0.0.2']), /two rules/);
    assert.match(forwardRules.check(['a.example=' + Array.from({ length: 9 }, (_, i) => `10.0.0.${i + 1}`).join(';')]), /more than 8 servers/);
    assert.match(forwardRules.check(Array.from({ length: 101 }, (_, i) => `d${i}.example=10.0.0.1`)), /at most 100/);
    assert.throws(() => config.update({ nsForwardRules: ['corp.example'] }), (err) => /domain=server/.test(err.details.nsForwardRules));
});

test('the most specific domain holds a name, at a label border', () => {
    const { rules: map } = forwardRules.toMap(['corp.example=10.0.0.1', 'dev.corp.example=10.0.0.2', '10.in-addr.arpa=10.0.0.3']);
    assert.equal(forwardRules.match(map, 'corp.example'), 'corp.example');
    assert.equal(forwardRules.match(map, 'HR.Corp.Example.'), 'corp.example');
    assert.equal(forwardRules.match(map, 'a.b.dev.corp.example'), 'dev.corp.example');
    assert.equal(forwardRules.match(map, 'notcorp.example'), undefined);
    assert.equal(forwardRules.match(map, 'example'), undefined);
    assert.equal(forwardRules.match(map, '5.3.2.10.in-addr.arpa'), '10.in-addr.arpa');
    assert.equal(forwardRules.match(map, '5.3.2.11.in-addr.arpa'), undefined);
});

test('wrong rules from the settings file fail closed: the names below them get SERVFAIL, they are never asked of the default upstream', async () => {
    const failed = async (name) => {
        const q = query(name);
        await searchService.resolve(q);
        assert.equal(q._flags.rcode, 2, name);
        assert.deepEqual(q._answers, [], name);
    };
    await failed('a.bad.example');
    await failed('a.noserver.example');
    const idn = (name) => `a.${require('node:url').domainToASCII(name)}`; // names arrive in their xn-- form
    for (const name of [idn('büro.example'), idn('mü.example'), 'a.typo.example', 'a.colon.example', 'a.semi.example', 'a.quoted.example', 'a.single.example', 'a.url.example', 'a.wild.example']) await failed(name); // a mistyped separator still holds the suffix
    assert.deepEqual(await answer('a.half.example'), ['10.0.0.53'], 'its valid server is used');
    assert.deepEqual(await answer('www.example.org'), ['192.0.2.1'], 'the other names are not affected');
    assert.ok(!asked.default.some((entry) => /bad\.example|noserver\.example|half\.example|typo\.example|colon\.example|semi\.example|quoted\.example|single\.example|url\.example|wild\.example|xn--/.test(entry)), 'nothing of them went to the default upstream');
    const { rules, problems } = forwardRules.toMap(['bad.example=not-an-address', '=10.0.0.1', 'noserver.example', 'typo.example 10.0.0.53', '10.in-addr.arpa:1.1.1.1', '"quoted.example"=10.0.0.53']);
    assert.deepEqual([...rules], [['bad.example', []], ['noserver.example', []], ['typo.example', []], ['10.in-addr.arpa', []], ['quoted.example', ['10.0.0.53']]]);
    assert.equal(problems.length, 6);
    assert.equal(problems.filter((problem) => problem.includes('no domain name')).length, 1);
    assert.deepEqual([...forwardRules.toMap(['büro.example=10.0.0.1', null, 'ok.example=10.0.0.2']).rules], [['xn--bro-hoa.example', ['10.0.0.1']], ['ok.example', ['10.0.0.2']]], 'an international name; an item that is not text is left out by toMap (the file reader refuses such a list as a whole)');
});

test('a name under a rule goes to the servers of the rule, every other name to the default upstream', async () => {
    rules('corp.example=127.0.0.1:' + CORP);
    searchService.clearCache();
    assert.deepEqual(await answer('hr.corp.example'), ['10.0.0.53']);
    assert.deepEqual(await answer('corp.example'), ['10.0.0.53']);
    assert.deepEqual(await answer('notcorp.example'), ['192.0.2.1'], 'not below corp.example');
    assert.deepEqual(await answer('www.example.org'), ['192.0.2.1']);
    assert.ok(!asked.default.some((entry) => entry.includes('corp.example') && !entry.includes('notcorp')), 'the default upstream never saw corp.example');
    assert.deepEqual(searchService.forwardRules(), [{ domain: 'corp.example', servers: ['127.0.0.1:' + CORP] }]);
});

test('a reverse zone can be forwarded; the most specific rule wins', async () => {
    rules('10.in-addr.arpa=127.0.0.1:' + CORP, '20.10.in-addr.arpa=127.0.0.1:' + CORP2, 'corp.example=127.0.0.1:' + CORP);
    searchService.clearCache();
    assert.deepEqual(await answer('5.4.3.10.in-addr.arpa', 'PTR'), ['corp.example']);
    assert.deepEqual(await answer('5.4.20.10.in-addr.arpa', 'PTR'), ['corp2.example']);
    assert.deepEqual(await answer('5.4.3.11.in-addr.arpa', 'PTR'), ['default.example']);
    assert.deepEqual(searchService.forwardRules().map((rule) => rule.domain), ['20.10.in-addr.arpa', '10.in-addr.arpa', 'corp.example']);
});

test('the servers of a rule are tried in turn: the first one is down, the second answers', async () => {
    rules('failover.example=127.0.0.1:9;127.0.0.1:' + CORP2);
    searchService.clearCache();
    assert.deepEqual(await answer('a.failover.example'), ['10.0.0.54']);
});

test('a rule that is changed or removed counts at once, also for the answers in the cache', async () => {
    rules('swap.example=127.0.0.1:' + CORP);
    searchService.clearCache();
    assert.deepEqual(await answer('x.swap.example'), ['10.0.0.53']);
    rules('swap.example=127.0.0.1:' + CORP2);
    assert.deepEqual(await answer('x.swap.example'), ['10.0.0.54'], 'the new servers, not the cached answer');
    rules();
    assert.deepEqual(await answer('x.swap.example'), ['192.0.2.1'], 'no rule: the default upstream');
    assert.deepEqual(searchService.forwardRules(), []);
});

test('a rule whose servers do not answer fails the name; it does not fall back to the default upstream', async () => {
    rules('dead.example=127.0.0.1:9');
    searchService.clearCache();
    const q = query('a.dead.example');
    await searchService.resolve(q);
    assert.deepEqual(q._answers, []);
    assert.equal(q._flags.rcode, 2, 'SERVFAIL, not an empty answer');
    assert.ok(!asked.default.some((entry) => entry.includes('dead.example')), 'a private name is not sent to the outside');
});

test('a lookup that was started before a change of the rules is not joined and does not fill the cache (AES-44 review)', async () => {
    rules('slow.example=127.0.0.1:' + CORP);
    searchService.clearCache();
    delay.corp = 300;
    const old = answer('x.slow.example');
    await new Promise((resolve) => setTimeout(resolve, 60));
    rules('slow.example=127.0.0.1:' + CORP2); // the old lookup is still waiting for its server
    delay.corp = 0;
    assert.deepEqual(await answer('x.slow.example'), ['10.0.0.54'], 'asked of the new servers, it did not join the old lookup');
    assert.deepEqual(await old, ['10.0.0.53'], 'the query that was asked under the old rule gets its answer');
    assert.deepEqual(await answer('x.slow.example'), ['10.0.0.54'], 'the old answer did not fill the cache');
    rules(); // removed while a lookup is in flight
    delay.corp = 0;
    searchService.clearCache();
    assert.deepEqual(await answer('x.slow.example'), ['192.0.2.1']);
});

test('a rule removed while its lookup is still in flight: the old answer is not kept, the next query goes to the default upstream', async () => {
    rules('gone.example=127.0.0.1:' + CORP);
    searchService.clearCache();
    delay.corp = 300;
    const old = answer('x.gone.example');
    await new Promise((resolve) => setTimeout(resolve, 60));
    rules(); // removed while the old server is still thinking
    delay.corp = 0;
    assert.deepEqual(await answer('x.gone.example'), ['192.0.2.1'], 'no rule any more: the default upstream, not the old lookup');
    assert.deepEqual(await old, ['10.0.0.53']);
    assert.deepEqual(await answer('x.gone.example'), ['192.0.2.1'], 'the old answer did not fill the cache');
});
