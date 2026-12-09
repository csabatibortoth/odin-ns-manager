// DNSSEC answers of the own zones (AES-34, AES-36): what a client that sets the DO flag gets for a signed zone.
// The signing itself (keys, RRSIG, NSEC data) is in freya-ns-api (services/dnsService/dnssec.js); this module decides
// WHICH records are signed and which proof of denial goes with an answer (RFC 4035 3):
// - every answer set has its RRSIG; a wildcard answer is signed under the wildcard's name and carries the NSEC that
//   proves that no closer name exists;
// - NXDOMAIN: the SOA, the NSEC that covers the name and the one that covers the wildcard of its closest encloser;
//   NODATA: the SOA and the NSEC of the name (a name that is only an empty non-terminal gets the covering one);
// - a referral carries the DS set of the delegation, or the NSEC that proves there is none;
// - DNSKEY, CDS and CDNSKEY at the top of the zone are made from the keys.
// Signatures are made when they are asked for and kept with the zone in memory until they near their end.
// The NSEC chain (RFC 4034 4) has the names that hold data of the zone; empty non-terminals and the data below a
// delegation are not in it.
const crypto = require('crypto');
const dnssec = require('freya-ns-api/services/dnsService/dnssec');

const VALIDITY = 7 * 24 * 3600; // how long a signature is valid
const BACKDATE = 3600; // inception in the past: clocks of resolvers differ
const RENEW = 2 * 24 * 3600; // a signature with less than this left is made again
const SYNTHETIC = ['DNSKEY', 'CDS', 'CDNSKEY'];

let clock = () => Math.floor(Date.now() / 1000); // replaced in the tests
const setClock = (fn) => {
    clock = fn;
};

const parentOf = (name) => name.slice(name.indexOf('.') + 1);
const cleanName = (name) => name.toLowerCase().replace(/\.$/, '');

// Gives a zone built by zoneService its keys: from now on it is a signed zone
function secure(zone, keys) {
    zone.keys = keys;
    zone.sec = { cache: new Map(), chain: null, synthetic: null };
    return zone;
}

const isSigned = (zone) => Boolean(zone?.keys?.length);

// The delegation owner at or above a name (the highest name under the top of the zone that has NS records), or null
function cutAt(zone, name) {
    let found = null;
    for (let at = name; at.length > zone.name.length; at = parentOf(at)) {
        if (zone.nodes.get(at)?.has('NS') && !at.startsWith('*.')) found = at;
    }
    return found;
}

// The records the keys make at the top of the zone: DNSKEY of every key, and the same as CDS and CDNSKEY (RFC 7344),
// so a parent that asks can take the DS from here
function syntheticOf(zone) {
    if (!zone.sec.synthetic) {
        const ttl = zone.nodes.get(zone.name).get('SOA')[0].ttl;
        const make = (type, rdata) => ({ record: dnssec.record(type, rdata), ttl });
        zone.sec.synthetic = new Map([
            ['DNSKEY', zone.keys.map((key) => make('DNSKEY', key.dnskey))],
            ['CDS', zone.keys.map((key) => make('CDS', key.ds))],
            ['CDNSKEY', zone.keys.map((key) => make('CDNSKEY', key.dnskey))],
        ]);
    }
    return zone.sec.synthetic;
}

// The types a name has in the zone, as far as a signed zone shows them
function typesOf(zone, name) {
    const node = zone.nodes.get(name);
    if (!node) return [];
    const types = name === zone.name ? [...node.keys(), ...SYNTHETIC] : [...node.keys()];
    // at a delegation only NS and DS are the zone's own
    const own = name !== zone.name && node.has('NS') ? types.filter((type) => type === 'NS' || type === 'DS') : types;
    return [...own, 'RRSIG', 'NSEC'].filter((type) => Number.isInteger(dnssec.typeCode(type)));
}

// The NSEC chain: the names with data, in canonical order, and the name after each (the last one is followed by the top)
function chainOf(zone) {
    if (!zone.sec.chain) {
        const names = [...zone.nodes.keys()].filter((name) => {
            const cut = cutAt(zone, name);
            return cut === null || cut === name;
        });
        names.sort(dnssec.compareNames);
        zone.sec.chain = names;
    }
    return zone.sec.chain;
}

// The name of the chain that is, or comes right before, a name (binary search)
function coveringName(zone, name) {
    const chain = chainOf(zone);
    let low = 0;
    let high = chain.length - 1;
    let found = 0;
    while (low <= high) {
        const middle = (low + high) >> 1;
        if (dnssec.compareNames(chain[middle], name) <= 0) {
            found = middle;
            low = middle + 1;
        } else high = middle - 1;
    }
    return chain[found];
}

const negativeTtl = (zone) => {
    const soa = zone.nodes.get(zone.name).get('SOA')[0];
    return Math.min(soa.ttl, soa.record.ttl);
};

// The RRSIG records over one set (one per key; during a key change both sign)
function signatures(zone, owner, type, ttl, records) {
    const rdatas = records.map((record) => dnssec.rdataOf(record));
    const stamp = crypto.createHash('sha1').update(Buffer.concat([...rdatas].sort(Buffer.compare))).digest('hex');
    const id = `${owner}|${type}|${ttl}|${stamp}|${zone.keys.map((key) => key.tag).join()}`;
    const now = clock();
    const cached = zone.sec.cache.get(id);
    if (cached && cached.expiration - now > RENEW) return cached.records;
    const inception = now - BACKDATE;
    const expiration = inception + VALIDITY;
    const made = zone.keys.map((key) => dnssec.record('RRSIG', dnssec.sign(key, { owner, type, ttl, rdatas, inception, expiration })));
    zone.sec.cache.set(id, { expiration, records: made });
    if (zone.sec.cache.size > 50000) zone.sec.cache.delete(zone.sec.cache.keys().next().value); // bounded
    return made;
}

// The NSEC record of a name of the chain: { name, record, ttl }
function nsecOf(zone, name) {
    const chain = chainOf(zone);
    const next = chain[(chain.indexOf(name) + 1) % chain.length];
    return { name, record: dnssec.record('NSEC', dnssec.nsec(next, typesOf(zone, name))), ttl: negativeTtl(zone) };
}

// Adds an NSEC record, and its signatures, to the authority section (once)
function addNsec(query, zone, name, added) {
    if (added.has(name)) return;
    added.add(name);
    const nsec = nsecOf(zone, name);
    query.addAuthority(nsec.name, nsec.record, nsec.ttl);
    for (const sig of signatures(zone, nsec.name, 'NSEC', nsec.ttl, [nsec.record])) query.addAuthority(nsec.name, sig, nsec.ttl);
}

// The deepest name that exists in the zone above (or at) a name: the closest encloser (RFC 4035 3.1.3.2)
function encloserOf(zone, name) {
    let at = name;
    while (!zone.names.has(at)) at = parentOf(at);
    return at;
}

// The set a signature of an answer is made over: the name it is signed under (the wildcard's for a name made from one)
// or null when the data is not signed (a CNAME that came from a DNAME, data below a delegation)
function signedUnder(zone, name, type) {
    if (cutAt(zone, name) && cutAt(zone, name) !== name) return null;
    if (zone.nodes.get(name)?.has(type)) return { owner: name, wildcard: false };
    if (SYNTHETIC.includes(type) && name === zone.name) return { owner: name, wildcard: false };
    if (!zone.names.has(name)) {
        const wildcard = `*.${encloserOf(zone, parentOf(name))}`;
        if (zone.nodes.get(wildcard)?.has(type)) return { owner: wildcard, wildcard: true };
    }
    return null;
}

// Signs what the answer holds and adds the proofs. zoneFor(name): the signed zone that holds a name, or undefined.
// Called when the answer is complete.
function finish(query, zoneFor) {
    const added = new Set();
    const groups = new Map();
    for (const answer of query.answers()) {
        const key = `${answer.name}|${answer.type}`;
        if (!groups.has(key)) groups.set(key, { ...answer, records: [] });
        groups.get(key).records.push(answer.record);
    }
    const nsecFor = new Map(); // zone -> the names that need a covering NSEC
    for (const { name, type, ttl, records } of groups.values()) {
        const zone = zoneFor(name);
        if (!isSigned(zone) || type === 'RRSIG') continue;
        const under = signedUnder(zone, cleanName(name), type);
        if (!under) continue;
        for (const sig of signatures(zone, under.owner, type, ttl, records)) query.addAnswer(name, sig, ttl);
        if (under.wildcard) {
            if (!nsecFor.has(zone)) nsecFor.set(zone, new Set());
            nsecFor.get(zone).add(cleanName(name));
        }
    }
    for (const [zone, names] of nsecFor) for (const name of names) addNsec(query, zone, coveringName(zone, name), added);

    // the SOA of a negative answer: signed with its own TTL, sent with the shorter one
    for (const entry of query.authority()) {
        if (entry.type !== 'SOA') continue;
        const zone = zoneFor(entry.name);
        if (!isSigned(zone)) continue;
        const soa = zone.nodes.get(zone.name).get('SOA')[0];
        for (const sig of signatures(zone, zone.name, 'SOA', soa.ttl, [soa.record])) query.addAuthority(zone.name, sig, entry.ttl);
    }
}

// The proof of a negative answer of a signed zone (RFC 4035 3.1.3, 3.1.1)
function deny(query, zone, name, kind) {
    const added = new Set();
    if (kind === 'nxdomain') {
        const encloser = encloserOf(zone, name);
        addNsec(query, zone, coveringName(zone, name), added);
        addNsec(query, zone, coveringName(zone, `*.${encloser}`), added);
        return;
    }
    // NODATA: the name itself, or its empty non-terminal / its wildcard
    if (zone.nodes.has(name) && chainOf(zone).includes(name)) addNsec(query, zone, name, added);
    else if (zone.names.has(name)) addNsec(query, zone, coveringName(zone, name), added);
    else {
        const wildcard = `*.${encloserOf(zone, parentOf(name))}`;
        addNsec(query, zone, wildcard, added);
        addNsec(query, zone, coveringName(zone, name), added);
    }
}

// A referral of a signed zone: the DS records of the delegation with their signatures, or the NSEC that says there are none
function refer(query, zone, owner) {
    const ds = zone.nodes.get(owner)?.get('DS');
    if (!ds) return addNsec(query, zone, owner, new Set());
    for (const { record, ttl } of ds) query.addAuthority(owner, record, ttl);
    for (const sig of signatures(zone, owner, 'DS', ds[0].ttl, ds.map(({ record }) => record))) query.addAuthority(owner, sig, ds[0].ttl);
}

module.exports = { secure, isSigned, syntheticOf, finish, deny, refer, setClock, VALIDITY };
