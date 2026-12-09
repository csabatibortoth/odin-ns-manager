// Looks up the records this server does not hold itself, by asking the
// upstream DNS servers through the recursor of njord-ns-server.
//
// - One recursor (and so one set of sockets) is shared by every query.
// - Answers are cached until their TTL runs out, failed lookups for a short time.
// - Queries for the same name and type that arrive while a lookup is in flight
//   wait for that lookup instead of sending their own.
// - With the nsDnssec setting, the answers are checked with the DNSSEC validation of bragi-ns-client before they
//   are answered: the addresses (A and AAAA) and the other types it can read (see TYPES_CHECKED).
const named = require('njord-ns-server');
const { lookup, createLookup, createResolver, DNSSEC_BOGUS } = require('bragi-ns-client');
const signing = require('freya-ns-api/services/dnsService/dnssec');
const dnsData = require('freya-ns-api/services/dnsService/dnsData');
const config = require('../../config/config');
const blockService = require('./blockService');
const forwardRules = require('./forwardRules');

const UPSTREAM_SETTINGS = ['nsUpstreamServers', 'nsUpstreamTimeout', 'nsUpstreamTries', 'nsDnssec', 'nsForwardRules'];
// The record types DNSSEC is checked for: the ones bragi-ns-client looks up
const FAMILIES = { A: 4, AAAA: 6 };
// ... and the other types, validated by the resolver of bragi-ns-client (AES-35)
const TYPES_CHECKED = new Set(['CNAME', 'DNAME', 'NS', 'PTR', 'MX', 'TXT', 'SRV', 'NAPTR', 'CAA', 'SOA', 'TLSA', 'SSHFP', 'SVCB', 'HTTPS']);

// The longest CNAME chain that is followed for the blocking (AES-49); resolvers stop at about as many
const MAX_ALIASES = 8;

const createRecursor = () =>
    named.createRecursor({
        servers: config.nsUpstreamServers.length ? config.nsUpstreamServers : undefined,
        timeout: config.nsUpstreamTimeout,
        tries: config.nsUpstreamTries,
    });

let recursor = createRecursor();

// Conditional forwarding (AES-44): a recursor of its own for each domain with its own servers
// Worked out when the rules are built (not at every query): see createRuleRecursors
let rulesBroken = false;
const rulesUnreadable = () => rulesBroken;
// The recursor of an unreadable rules setting: it fails every name, it does not hand them to the upstream
const failing = { lookup: () => Promise.reject(Object.assign(new Error('the rule of this domain has no valid server'), { code: 'ESERVFAIL' })), servers: () => [] };
const createRuleRecursors = () => {
    rulesBroken = config.isUnreadable('nsForwardRules') || forwardRules.check(config.nsForwardRules) !== true;
    const rules = rulesBroken ? new Map() : forwardRules.toMap(config.nsForwardRules);
    if (rulesBroken) console.error('Forwarding rules (nsForwardRules) can not be read: every forwarded name fails until they are set again in the settings');
    return new Map([...rules].map(([domain, servers]) => [
        domain,
        servers.length ? named.createRecursor({ servers, timeout: config.nsUpstreamTimeout, tries: config.nsUpstreamTries }) : failing,
    ]));
};
let ruleRecursors = createRuleRecursors();
// Raised at every change of the upstream or of the rules: a lookup that was started before it must not fill the cache, nor be joined (AES-44 review)
let generation = 0;

// The recursor that asks for a name: that of the most specific rule that holds it, else the default upstream
// When the setting of the rules can not be read at all (a wrong shape in the settings file) nobody can tell which names were meant
// to be private: every name that is not an own zone fails until the setting is set again (AES-44 review, the user's decision)
const recursorFor = (name) => (rulesUnreadable() ? failing : ruleRecursors.get(forwardRules.match(ruleRecursors, name)) || recursor);
// Names under a rule are not checked with DNSSEC: the servers of a rule are trusted, and an internal domain has no chain to the root
const forwarded = (name) => rulesUnreadable() || (ruleRecursors.size > 0 && forwardRules.match(ruleRecursors, name) !== undefined);

// A lookup of bragi-ns-client that validates what the same upstream answers;
// null when DNSSEC is off. It keeps the keys of the zones it has seen.
const createSecureLookup = () =>
    (config.nsDnssec === 'off'
        ? null
        : createLookup({ dnssec: config.nsDnssec, servers: recursor.servers(), timeout: config.nsUpstreamTimeout, tries: config.nsUpstreamTries }));

let secureLookup = createSecureLookup();

// The same for the other types; null when DNSSEC is off
const createSecureResolver = () =>
    (config.nsDnssec === 'off'
        ? null
        : createResolver({ dnssec: config.nsDnssec, servers: recursor.servers(), timeout: config.nsUpstreamTimeout, tries: config.nsUpstreamTries }));

let secureResolver = createSecureResolver();
const dnssec = { secure: 0, insecure: 0, bogus: 0 }; // the checked lookups since the start

// What DNSSEC says about the addresses of a name: { secure, addresses }, or
// null when it can not tell (the name has none, the upstream did not answer).
// Rejects when the answer is bogus: forged, or signed in a broken way.
function validate(name, type) {
    return new Promise((resolve, reject) => {
        secureLookup(name, { all: true, family: FAMILIES[type] }, (error, addresses) => {
            if (error) return error.code === DNSSEC_BOGUS ? reject(error) : resolve(null);
            resolve({ secure: addresses.length > 0 && addresses.every((address) => address.secure), addresses: addresses.map((address) => address.address) });
        });
    });
}

// What DNSSEC says about the records of a type that is not an address: { secure, records, ttl }, or null when it can not
// tell. Rejects when the answer is bogus.
function validateRecords(name, type) {
    return secureResolver.resolve(name, type).then(
        ({ secure, records, ttl }) => ({ secure, records, ttl }),
        (error) => {
            if (error.code === DNSSEC_BOGUS) throw error;
            // a denial that signatures prove (the name or the type is not there) is a verdict of its own, not a failure
            if (error.secure === true && (error.code === 'ENODATA' || error.code === 'ENOTFOUND')) return { denied: true };
            return null;
        }
    );
}

// A record of njord-ns-server made from what the validator read of validated data (the data model of freya-ns-api); null
// for the types it has no model for
function recordFrom(type, { rdata, data }) {
    try {
        switch (type) {
            case 'CNAME': case 'DNAME': case 'NS': case 'PTR': return dnsData.toRecord(type, { target: data.target });
            case 'MX': return dnsData.toRecord(type, { exchange: data.exchange, priority: data.priority });
            case 'SRV': return dnsData.toRecord(type, { priority: data.priority, weight: data.weight, port: data.port, target: data.target });
            case 'TXT': return dnsData.toRecord(type, { target: data.strings.join('') });
            case 'CAA': return dnsData.toRecord(type, { flags: data.flags, tag: data.tag, value: data.value });
            case 'NAPTR': return dnsData.toRecord(type, data);
            case 'SOA': return new named.SOARecord(data.host, { admin: data.admin, serial: data.serial, refresh: data.refresh, retry: data.retry, expire: data.expire, ttl: data.minimum });
            default: return data === undefined ? dnsData.toRecord(type, { rdata: rdata.toString('hex') }) : null;
        }
    } catch {
        return null;
    }
}

const sameData = (records, validated) => {
    const wanted = validated.map(({ rdata }) => rdata.toString('hex')).sort();
    const found = records.map((record) => signing.rdataOf(record).toString('hex')).sort();
    return wanted.length === found.length && wanted.every((hex, i) => hex === found[i]);
};

// The answers for a type that is not an address, after the check. A signed (secure) answer has the validated records of
// the type and nothing else: what the upstream said is kept only when it is exactly the validated set, otherwise the
// validated data replaces it, and where that can not be made into a record the answer is refused. Nothing that was not
// validated is passed on next to it, so AD never covers an unchecked record (RFC 4035 3.2.3; review of AES-35). A
// denial that signatures prove is against any record the upstream gives for the name: that is a forgery or a stale
// answer, and is refused too. Where both agree on the denial, the answer is the upstream's, without AD.
function checkedRecords(type, result, verdict) {
    const answers = result.answers ?? [];
    if (verdict.denied) {
        dnssec.secure++;
        if (answers.length) throw Object.assign(new Error(`the upstream gives ${type} records for a name that DNSSEC proves has none`), { code: DNSSEC_BOGUS });
        return result;
    }
    dnssec[verdict.secure ? 'secure' : 'insecure']++;
    if (!verdict.secure) return { ...result, secure: false };

    const own = answers.filter((answer) => answer.record._type === type);
    if (own.length === answers.length && own.length && sameData(own.map((answer) => answer.record), verdict.records)) {
        return { answers: own, secure: true };
    }

    const ttl = own.reduce((min, answer) => Math.min(min, answer.ttl), verdict.ttl || 60);
    const made = verdict.records.map((validated) => recordFrom(type, validated));
    if (made.some((record) => record === null)) {
        throw Object.assign(new Error(`the ${type} answer of the upstream is not the one that was validated`), { code: DNSSEC_BOGUS });
    }
    return { answers: made.map((record) => ({ record, ttl })), secure: true };
}

// The answers of the upstream, after the check: a bogus answer is a failure,
// and for a signed name nothing but the validated addresses is passed on.
function checked(name, type, result, verdict) {
    if (!verdict) return result;
    if (verdict.records || verdict.denied) return checkedRecords(type, result, verdict);
    dnssec[verdict.secure ? 'secure' : 'insecure']++;
    if (!verdict.secure) return { ...result, secure: false };

    const valid = new Set(verdict.addresses);
    if (result.answers?.length && result.answers.every((answer) => valid.has(answer.record.target))) return { ...result, secure: true };
    const ttl = result.answers?.reduce((min, answer) => Math.min(min, answer.ttl), Infinity) ?? Infinity;
    const Record = type === 'A' ? named.ARecord : named.AAAARecord;
    return { answers: verdict.addresses.map((address) => ({ record: new Record(address), ttl: Number.isFinite(ttl) ? ttl : 60 })), secure: true };
}

// What a failed lookup means for the response to our own client; anything
// that is not listed is a failure of the server.
const RESPONSE_CODES = {
    ENOTFOUND: 'enoname',
    ENODATA: 'enoerr', // the name exists, but has no records of this type
    EREFUSED: 'erefuse',
    ENOTIMP: 'enotimp',
};

// Only definite answers of the upstream are worth remembering; timeouts are not.
const CACHEABLE_ERRORS = new Set(['ENOTFOUND', 'ENODATA', DNSSEC_BOGUS]);

const cache = new Map(); // key -> { answers, error, expires }
const pending = new Map(); // key -> promise of a cache entry

function remember(key, entry, ttl) {
    if (!config.nsCacheEnabled || ttl <= 0) return;
    entry.expires = Date.now() + ttl * 1000;
    cache.delete(key);
    cache.set(key, entry);
    // A Map keeps insertion order, so the first key is the oldest entry
    if (cache.size > config.nsCacheMaxEntries) cache.delete(cache.keys().next().value);
}

// The answers of a CNAME lookup that say "no alias": the name has no CNAME (NODATA) or does not exist
const NO_ALIAS = new Set(['ENODATA', 'ENOTFOUND']);

// The names a name is an alias of, in the order of the chain (AES-49: CNAME cloaking). The resolver of node gives the
// addresses at the end of a chain but not the chain, so it is asked for the CNAME of each name. [] when the name is
// no alias; a loop or a chain longer than MAX_ALIASES ends the walk. Rejects (code ECHAINUNKNOWN) when a link can not
// be learned (timeout, SERVFAIL, REFUSED...): that is not "no alias", or an upstream that withholds the CNAME answer
// would get past the blocking (AES-49 review). `strict` (conditional forwarding): a loop, or a chain that is cut at MAX_ALIASES, is
// an incomplete observation and rejects as well, since the rest of it was not routed (AES-44 review).
async function aliasesOf(name, strict = false) {
    const chain = [];
    const seen = new Set([name.toLowerCase()]);
    let current = name;
    while (chain.length < MAX_ALIASES) {
        const answers = await recursorFor(current).lookup(current, 'CNAME').catch((error) => {
            if (NO_ALIAS.has(error?.code)) return [];
            throw Object.assign(new Error(`the CNAME of ${current} is not known: ${error?.code || error?.message}`), { code: 'ECHAINUNKNOWN' });
        });
        const target = answers[0]?.record?.target?.replace(/\.$/, '');
        if (!target) break;
        if (seen.has(target.toLowerCase())) {
            if (strict) throw Object.assign(new Error(`the aliases of ${name} loop at ${target}`), { code: 'ECHAINUNKNOWN' });
            break;
        }
        seen.add(target.toLowerCase());
        chain.push(target);
        current = target;
    }
    if (strict && chain.length >= MAX_ALIASES) {
        throw Object.assign(new Error(`the aliases of ${name} are longer than ${MAX_ALIASES}: the rest was not routed`), { code: 'ECHAINUNKNOWN' });
    }
    return chain;
}

// The route of a name: the domain of the rule that holds it, undefined for the default upstream, '!' while the rules are unreadable
const routeOf = (name) => (rulesBroken ? '!' : forwardRules.match(ruleRecursors, name));
const verdictOf = (name, type) => (secureLookup && FAMILIES[type] ? validate(name, type) : secureResolver && TYPES_CHECKED.has(type) ? validateRecords(name, type) : null);

// Starts the lookups of a name: the answer, what DNSSEC says of it, and the chain of aliases (AES-44 review).
// Without rules: the answer and the verdict next to each other, the chain only when something can block (null: not asked, see chainOf;
// [] asked and the name is no alias; a chain that could not be learned stays null: chainOf asks again and fails the answer if it still can not).
// With rules a name can be an alias into another route, and the upstream of the name would follow the alias itself, handing a private
// name to the wrong servers. So the chain is walked first, each hop at its own route; when it crosses into another route the last name is
// looked up at ITS route; and nothing that touches a rule is validated (the servers of a rule are trusted). A chain that can not be
// learned fails the lookup (SERVFAIL) rather than guess.
function start(name, type) {
    if ((ruleRecursors.size === 0 && !rulesBroken) || type === 'CNAME') {
        return {
            asked: recursorFor(name).lookup(name, type).then((answers) => ({ answers }), (error) => ({ error })),
            verdict: forwarded(name) ? null : verdictOf(name, type),
            aliases: type !== 'CNAME' && blockService.active() ? aliasesOf(name).catch(() => null) : null,
        };
    }
    const plan = aliasesOf(name, true).then(
        (chain) => {
            const home = routeOf(name);
            const last = chain.length ? chain[chain.length - 1] : name;
            const target = chain.some((hop) => routeOf(hop) !== home) ? last : name; // out of its route: the last name at its own
            return {
                asked: recursorFor(target).lookup(target, type).then((answers) => ({ answers }), (error) => ({ error })),
                verdict: forwarded(name) || chain.some(forwarded) ? null : verdictOf(name, type),
                aliases: chain,
            };
        },
        (error) => ({ asked: { error }, verdict: null, aliases: null })
    );
    return { asked: plan.then((p) => p.asked), verdict: plan.then((p) => p.verdict), aliases: plan.then((p) => p.aliases) };
}

function fetch(key, name, type) {
    let task = pending.get(key);
    if (task) return task;
    const born = generation;

    const { asked, verdict, aliases } = start(name, type);
    task = Promise.all([asked, verdict, aliases])
        .then(
            ([result, known, chain]) => ({ ...checked(name, type, result, known), aliases: chain }),
            (error) => {
                dnssec.bogus++;
                return { error };
            }
        )
        .then((entry) => {
            entry.expires = 0;
            if (born !== generation) return entry; // asked under the old routing: answers the ones that waited for it, is not kept
            if (entry.error) {
                if (CACHEABLE_ERRORS.has(entry.error.code)) remember(key, entry, config.nsNegativeCacheTtl);
            } else {
                remember(key, entry, entry.answers.reduce((min, answer) => Math.min(min, answer.ttl), Infinity));
            }
            return entry;
        })
        .finally(() => {
            if (pending.get(key) === task) pending.delete(key);
        });

    pending.set(key, task);
    return task;
}

// The chain of a cache entry. An entry filled while blocking could not block has none (null): once it can, the chain is
// asked then, once for the entry, and kept with it, so a list or rule that arrives later counts at once and not only
// when the answer expires (AES-49 review).
async function chainOf(entry, name, type) {
    if (entry.aliases || type === 'CNAME' || !blockService.active()) return entry.aliases || [];
    entry.aliasTask ||= aliasesOf(name).then(
        (chain) => {
            entry.aliases = chain;
            return chain;
        },
        (error) => {
            entry.aliasTask = null; // not kept: the next answer asks again
            throw error; // fail closed: SERVFAIL rather than an answer that might be an alias of a blocked name
        }
    );
    return entry.aliasTask;
}

// Resolves with { answers: [{ record, ttl }], secure }: secure is true only when DNSSEC validated every address of the
// answer. The TTL of a cached answer is what is left of it. Rejects with the error of the resolver when the lookup fails.
async function find(name, type) {
    const key = `${type}:${name.toLowerCase()}`;
    const now = Date.now();

    let entry = cache.get(key);
    if (!entry || entry.expires <= now) {
        if (entry) cache.delete(key);
        entry = await fetch(key, name, type);
    }

    if (entry.error) throw entry.error;
    const secure = entry.secure === true;
    const aliases = await chainOf(entry, name, type);
    if (entry.expires <= now) return { answers: entry.answers, secure, aliases }; // fresh, or not cacheable

    const left = Math.ceil((entry.expires - now) / 1000);
    return { answers: entry.answers.map((answer) => ({ record: answer.record, ttl: Math.min(answer.ttl, left) })), secure, aliases };
}

// Resolves with a list of { record, ttl } (see find)
async function search(name, type) {
    return (await find(name, type)).answers;
}

// Answers a query of the server: adds the records that are found, or sets the
// response code when the lookup fails. Either way the query can then be sent.
// Resolves with 'blocked' when the name is an alias of a blocked name (AES-49): it gets the answer of a blocked name.
// That is decided at every answer, so a rule set later counts for the answers in the cache too.
async function resolve(query) {
    const name = query.name();
    query._flags.ra = true; // recursion is available, as the recursor itself reports
    try {
        const { answers, secure, aliases } = await find(name, query.type());
        if (blockService.blockedAlias(aliases)) {
            blockService.answerBlocked(query);
            return 'blocked';
        }
        for (const answer of answers) {
            query.addAnswer(name, answer.record, answer.ttl);
        }
        // AD, "the data is authentic" (RFC 4035 3.2.3, RFC 6840 5.8): only when DNSSEC validated every address of the
        // answer, and only for a client that asked for it (AD or DO). Never for the own zones, nor for blocked
        // answers, nor for the record types that are not validated (AES-92, AES-35).
        if (secure && answers.length > 0 && query.adRequested()) query._flags.ad = true;
    } catch (error) {
        query.setError(RESPONSE_CODES[error.code] || 'eserver');
    }
    return query;
}

function clearCache() {
    cache.clear();
}

// The settings of the upstream and of the cache can be changed while the
// server runs. Lookups that are in flight finish at the upstream they were sent to.
config.onChange((keys) => {
    if (keys.some((key) => UPSTREAM_SETTINGS.includes(key))) {
        recursor = createRecursor();
        ruleRecursors = createRuleRecursors();
        secureLookup = createSecureLookup();
        secureResolver = createSecureResolver();
        generation++;
        pending.clear(); // a lookup of the old routing is not joined by a query that is asked now
        clearCache(); // what another upstream answered is not ours to keep
    }
    if (!config.nsCacheEnabled) clearCache();
    while (cache.size > config.nsCacheMaxEntries) cache.delete(cache.keys().next().value);
});

module.exports = {
    search,
    resolve,
    clearCache,
    cacheSize: () => cache.size,
    // true when a name is held by a forwarding rule, or the rules can not be read (then every name counts): it is private
    isForwarded: (name) => forwarded(name),
    upstreamServers: () => recursor.servers(),
    // The rules of conditional forwarding: [{ domain, servers }], the most specific first
    forwardRules: () => [...ruleRecursors].map(([domain, rule]) => ({ domain, servers: rule.servers() })).sort((a, b) => b.domain.length - a.domain.length),
    // What DNSSEC said about a name that was looked up: true (signed and valid),
    // false (not signed), or undefined when it was not checked or is not cached
    secureOf: (name, type) => cache.get(`${type}:${name.toLowerCase()}`)?.secure,
    // The code of the failure that is remembered for a name, if any
    failureOf: (name, type) => cache.get(`${type}:${name.toLowerCase()}`)?.error?.code,
    dnssecState: () => ({ mode: config.nsDnssec, ...dnssec }),
    // A cached replacement of dns.lookup, for the outgoing connections of this
    // process: http.get(url, { lookup }), net.connect({ host, port, lookup }), ...
    lookup,
};
