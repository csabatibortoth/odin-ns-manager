// Is the DS record of a signed zone at the parent? (review of AES-34/36: the acceptance of switching DNSSEC on and off)
// Asked of the upstream servers with the validating resolver of bragi-ns-client, never of this server: the parent is
// another zone. Until the parent has the DS record nobody checks the signatures; after the zone is switched off the DS
// record must be gone, or validating resolvers refuse the zone.
const { createResolver } = require('bragi-ns-client');

const config = require('../../config/config');
const searchService = require('./searchService');

const DS = 43;
// Names that are not in the public DNS (RFC 6761, RFC 8375, and the endings private networks use): the parent of such a zone is not
// asked of a public resolver, whose logs and upstreams would learn the private name (AES-44 review)
const PRIVATE_ENDINGS = ['local', 'localhost', 'lan', 'internal', 'intranet', 'private', 'home', 'corp', 'home.arpa', 'test', 'invalid', 'example', 'onion',
    '10.in-addr.arpa', '168.192.in-addr.arpa', '254.169.in-addr.arpa', '127.in-addr.arpa', ...Array.from({ length: 16 }, (_, i) => `${16 + i}.172.in-addr.arpa`),
    'd.f.ip6.arpa', 'c.f.ip6.arpa', '8.e.f.ip6.arpa'];
const isPrivateName = (name) => {
    const lower = String(name).toLowerCase().replace(/\.$/, '');
    return PRIVATE_ENDINGS.some((ending) => lower === ending || lower.endsWith(`.${ending}`));
};

const lookupDs = (name) => {
    // a zone under a forwarding rule, or with a private name, has no parent in the public DNS: nothing is asked of the default resolver
    if (searchService.isForwarded(name) || isPrivateName(name)) {
        return Promise.reject(Object.assign(new Error('private zone: its parent is not asked of a public resolver'), { code: 'EPRIVATE' }));
    }
    return createResolver({
        dnssec: 'validate',
        servers: config.nsUpstreamServers.length ? config.nsUpstreamServers : undefined,
        timeout: config.nsUpstreamTimeout,
        tries: config.nsUpstreamTries,
    }).resolve(name, DS);
};

// The DS record as the key tag, algorithm, digest type and digest in hex
const parse = (rdata) => `${rdata.readUInt16BE(0)} ${rdata[2]} ${rdata[3]} ${rdata.subarray(4).toString('hex').toUpperCase()}`;

/**
 * Compares what the parent publishes with the keys of the zone. `ours`: the DS texts of the keys ("tag 13 2 DIGEST").
 * state: 'ok' (every key has its DS record), 'partial' (some), 'other' (DS records that are none of ours: the zone is
 * broken for validating resolvers), 'missing' (none; nothing is checked yet), 'unknown' (the parent could not be asked).
 * `lookup` is for the tests.
 */
async function check(zone, ours, lookup = lookupDs) {
    let found;
    try {
        found = (await lookup(zone)).records.map((record) => parse(record.rdata));
    } catch (error) {
        if (error.code === 'ENODATA' || error.code === 'ENOTFOUND') found = [];
        else return { state: 'unknown', error: error.code || error.message, found: [] };
    }
    const has = ours.filter((ds) => found.includes(ds.toUpperCase()));
    const extra = found.filter((ds) => !ours.map((own) => own.toUpperCase()).includes(ds));
    let state = 'missing';
    if (has.length && !extra.length) state = has.length === ours.length ? 'ok' : 'partial';
    else if (found.length) state = has.length ? 'partial' : 'other';
    return { state, found, extra };
}

module.exports = { check };
