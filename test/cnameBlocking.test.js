// CNAME cloaking (AES-49): a forwarded name that is an alias of a blocked name gets the answer of a blocked name. The
// upstream is a small DNS server on a local port that answers CNAME chains; no network, no database.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

for (const name of Object.keys(process.env)) if (name.startsWith('ODIN_')) delete process.env[name];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-cname-'));
fs.writeFileSync(path.join(folder, 'settings.json'), '{}');
const UPSTREAM = 53547;
process.env.ODIN_SETTINGS_FILE = path.join(folder, 'settings.json');
process.env.ODIN_NS_UPSTREAM = `127.0.0.1:${UPSTREAM}`;
process.env.ODIN_NS_UPSTREAM_TIMEOUT = '1000';
process.env.ODIN_NS_UPSTREAM_TRIES = '1';

const named = require('njord-ns-server');
const blockService = require('../services/serverService/blockService');
const searchService = require('../services/serverService/searchService');

// name -> the name it is an alias of; the end of a chain has the address 192.0.2.7
const ALIASES = {
    'shop.cloaked.test': 'metrics.cloaked.test', 'metrics.cloaked.test': 'collect.tracker.test',
    'www.clean.test': 'cdn.clean.test',
    'loop-a.test': 'loop-b.test', 'loop-b.test': 'loop-a.test',
    'later.test': 'cdn.later.test',
    'withheld.test': 'collect.tracker.test', 'plain-withheld.test': 'cdn.clean.test',
};
// names whose CNAME question the upstream fails (SERVFAIL) while it answers their A question with the chain
const withheld = new Set();
const cnameQuestions = [];
const upstream = named.createServer();

function query(name, type = 'A') {
    const labels = name.split('.').flatMap((label) => [Buffer.from([label.length]), Buffer.from(label)]);
    const code = { A: 1, AAAA: 28, MX: 15 }[type];
    const buf = Buffer.concat([Buffer.from([0x12, 0x34, 1, 0, 0, 1, 0, 0, 0, 0, 0, 0]), ...labels, Buffer.from([0, 0, code, 0, 1])]);
    return named.Query.createQuery(named.Query.parse({ buf }, { address: '127.0.0.1', port: 1 }));
}
const addresses = (q) => q._answers.map((answer) => answer.rdata.target);
const block = (rules, mode = 'NULL_IP') => blockService.replace({ settings: { enabled: true, mode }, names: ['collect.tracker.test'], lists: 1, rules });

before(async () => {
    upstream.on('query', (q) => {
        const name = q.name().toLowerCase();
        if (q.type() === 'CNAME') {
            cnameQuestions.push(name);
            if (withheld.has(name)) q.setError('eserver');
            else if (ALIASES[name]) q.addAnswer(name, new named.CNAMERecord(ALIASES[name]), 60);
        } else {
            // the whole chain, then the address, as a resolver answers it
            const seen = new Set();
            let current = name;
            while (ALIASES[current] && !seen.has(current)) {
                seen.add(current);
                q.addAnswer(current, new named.CNAMERecord(ALIASES[current]), 60);
                current = ALIASES[current];
            }
            if (!seen.has(current) && q.type() === 'A') q.addAnswer(current, new named.ARecord('192.0.2.7'), 60);
        }
        upstream.send(q);
    });
    await new Promise((resolve) => upstream.listen(UPSTREAM, '127.0.0.1', resolve));
});

after(async () => {
    await new Promise((resolve) => upstream.close(resolve));
    fs.rmSync(folder, { recursive: true, force: true });
});

test('an alias of a blocked name, two links down the chain, gets the null address; the others are answered', async () => {
    block([]);
    searchService.clearCache();
    const cloaked = query('shop.cloaked.test');
    assert.equal(await searchService.resolve(cloaked), 'blocked');
    assert.deepEqual(addresses(cloaked), ['0.0.0.0']);
    const aaaa = query('shop.cloaked.test', 'AAAA');
    assert.equal(await searchService.resolve(aaaa), 'blocked');
    assert.deepEqual(addresses(aaaa), ['::']);

    const clean = query('www.clean.test');
    assert.notEqual(await searchService.resolve(clean), 'blocked');
    assert.deepEqual(addresses(clean), ['192.0.2.7']);
});

test('the NXDOMAIN mode answers the alias "no such name"', async () => {
    block([], 'NXDOMAIN');
    searchService.clearCache();
    const q = query('shop.cloaked.test');
    assert.equal(await searchService.resolve(q), 'blocked');
    assert.equal(q._flags.rcode, 3);
    assert.equal(q._answers.length, 0);
});

test('a rule set later blocks an alias whose answer is already cached; an allow rule on the target lets it through', async () => {
    block([]);
    searchService.clearCache();
    assert.deepEqual(addresses(await searchService.resolve(query('later.test'))), ['192.0.2.7']);
    block([{ domain: 'later.test', action: 'allow', includeSubdomains: false }, { domain: 'cdn.later.test', action: 'block', includeSubdomains: false }]);
    assert.equal(await searchService.resolve(query('later.test')), 'blocked', 'the cached chain is checked again');
    block([{ domain: 'tracker.test', action: 'allow', includeSubdomains: true }]);
    assert.notEqual(await searchService.resolve(query('shop.cloaked.test')), 'blocked');
});

test('a CNAME loop ends the walk; with blocking off no CNAME is asked at all', async () => {
    block([]);
    searchService.clearCache();
    const q = query('loop-a.test');
    await searchService.resolve(q);
    assert.notEqual(q._flags.rcode, undefined);

    blockService.replace({ settings: { enabled: false, mode: 'NULL_IP' } });
    searchService.clearCache();
    cnameQuestions.length = 0;
    assert.deepEqual(addresses(await searchService.resolve(query('shop.cloaked.test'))), ['192.0.2.7']);
    assert.deepEqual(cnameQuestions, []);
});

test('an answer cached while blocking could not block is checked once it can (Gordon, AES-49 review)', async () => {
    // blocking off: the chain is not asked, the answer is cached
    blockService.replace({ settings: { enabled: false, mode: 'NULL_IP' }, names: [], rules: [] });
    searchService.clearCache();
    cnameQuestions.length = 0;
    assert.deepEqual(addresses(await searchService.resolve(query('shop.cloaked.test'))), ['192.0.2.7']);
    assert.deepEqual(cnameQuestions, []);
    // switched on, with nothing to block yet: still nothing asked
    blockService.replace({ settings: { enabled: true, mode: 'NULL_IP' } });
    assert.deepEqual(addresses(await searchService.resolve(query('shop.cloaked.test'))), ['192.0.2.7']);
    // the first list arrives: the cached alias is checked, without waiting for its TTL
    blockService.replace({ names: ['collect.tracker.test'], lists: 1 });
    const q = query('shop.cloaked.test');
    assert.equal(await searchService.resolve(q), 'blocked');
    assert.deepEqual(addresses(q), ['0.0.0.0']);
    assert.ok(cnameQuestions.length > 0, 'the chain was asked then');
    // the chain is now kept with the entry: asked once
    const asked = cnameQuestions.length;
    await searchService.resolve(query('shop.cloaked.test'));
    assert.equal(cnameQuestions.length, asked);
});

test('a CNAME question the upstream fails is no "no alias": SERVFAIL while blocking can block, asked again later (Gordon, AES-49 review)', async () => {
    block([]);
    searchService.clearCache();
    withheld.add('withheld.test');
    withheld.add('plain-withheld.test');
    try {
        // the A answer comes with the chain to a listed name, the CNAME question fails: not answered with the address
        const q = query('withheld.test');
        await searchService.resolve(q);
        assert.equal(q._flags.rcode, 2, 'SERVFAIL');
        assert.deepEqual(addresses(q), []);
        // fail closed for any name whose chain is unknown, also one that would not be blocked
        const plain = query('plain-withheld.test');
        await searchService.resolve(plain);
        assert.equal(plain._flags.rcode, 2);
        // nothing unknown is kept: the cached answer asks again at the next question
        const asked = cnameQuestions.filter((name) => name === 'withheld.test').length;
        await searchService.resolve(query('withheld.test'));
        assert.ok(cnameQuestions.filter((name) => name === 'withheld.test').length > asked);
    } finally {
        withheld.clear();
    }
    // the upstream answers the CNAME again: the same cached entries are blocked, or answered
    const now = query('withheld.test');
    assert.equal(await searchService.resolve(now), 'blocked');
    assert.deepEqual(addresses(now), ['0.0.0.0']);
    assert.deepEqual(addresses(await searchService.resolve(query('plain-withheld.test'))), ['192.0.2.7']);

    // with blocking off the CNAME question is not asked, so its failure does not matter
    blockService.replace({ settings: { enabled: false, mode: 'NULL_IP' } });
    searchService.clearCache();
    withheld.add('plain-withheld.test');
    try {
        assert.deepEqual(addresses(await searchService.resolve(query('plain-withheld.test'))), ['192.0.2.7']);
    } finally {
        withheld.clear();
    }
});
