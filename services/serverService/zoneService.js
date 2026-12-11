// Answers the queries for the names of our own zones: the zones and records
// that are managed through the API (freya-ns-api) and stored in MongoDB. The
// standalone records of the API, which belong to no zone, are answered here as well.
//
// - The active zones are kept in memory, so a query never waits for the database.
// - Every change raises the serial of its zone; a zone is read again when its
//   serial or its modification time differs from what is in memory.
// - The database is checked every nsZoneRefresh seconds, and right after a
//   change that is made through the API of this process.
const named = require('njord-ns-server');
const config = require('../../config/config');
const searchService = require('./searchService');
const secure = require('./dnssecAnswer');
// the record types and their data are those of freya-ns-api (no settings are read by this module)
const dnsData = require('freya-ns-api/services/dnsService/dnsData');

// The health checks of freya-ns-api 2.20 (AES-43): the `down` addresses of a set are left out, unless all of them are down.
// An older freya-ns-api has no health checks: every active record is answered.
let servedRecords = (records) => records;
try {
    ({ servedRecords } = require('freya-ns-api/services/healthCheckService/serving'));
} catch { /* freya-ns-api before 2.20.0 */ }

const MAX_CNAME_HOPS = 8;

const cleanName = (name) => name.toLowerCase().replace(/\.$/, '');
const parentOf = (name) => name.slice(name.indexOf('.') + 1);

let zones = new Map(); // name of the zone -> zone, as built by buildZone
let standalone = { nodes: new Map(), records: 0, skipped: [] }; // as built by buildStandalone

// The stored data holds the constructor arguments of the record classes of njord-ns-server: freya-ns-api builds
// the record (CAA, TLSA, SSHFP, NAPTR, SVCB, HTTPS, DNAME, and any other data type as a generic record, since 2.21.0).
// A record that can not be sent is skipped when the zone is built, with the reason.
function toRecord(type, data) {
    if (type === 'SOA') throw new Error('the SOA record is the zone\'s own');
    let record;
    try {
        record = dnsData.toRecord(type, data ?? {});
    } catch (err) {
        throw new Error(`unknown record type ${type}`);
    }
    const wrong = record.invalid();
    if (wrong.length) throw new Error(`invalid ${wrong.join(', ')}`);
    return record;
}

// zone and records are the plain documents of the database. Returns the zone
// in the form the lookups use; `skipped` lists the records that can not be served.
function buildZone(zone, records, stamp = '', keys = []) {
    const nodes = new Map(); // name -> Map of type -> [{ record, ttl }]
    const names = new Set(); // every name that exists, also the ones without records of their own
    const skipped = [];

    const add = (name, type, record, ttl) => {
        if (!nodes.has(name)) nodes.set(name, new Map());
        const node = nodes.get(name);
        if (!node.has(type)) node.set(type, []);
        node.get(type).push({ record, ttl });
        for (let rest = name; !names.has(rest) && rest.length >= zone.name.length; rest = parentOf(rest)) names.add(rest);
    };

    add(zone.name, 'SOA', new named.SOARecord(zone.soa.host, zone.soa), zone.soa.ttl);
    for (const { name, type, data, ttl } of records) {
        try {
            add(name, type, toRecord(type, data), ttl ?? zone.ttl);
        } catch (err) {
            skipped.push(`${type} ${name}: ${err.message}`);
        }
    }

    const built = { name: zone.name, stamp, nodes, names, skipped, records: records.length - skipped.length, history: [] };
    return keys.length ? secure.secure(built, keys) : built;
}

// The changes of a zone are kept in memory, for IXFR (RFC 1995): the differences between the versions this process has
// loaded, newest last. A secondary that has one of them gets only what changed since; one with an older serial (or
// after a restart, when there is no history) gets the whole zone. The history ends at MAX_HISTORY versions, and at
// MAX_CHANGES changed records or the size of the zone, whichever is larger (beyond that a whole transfer is as good).
const MAX_HISTORY = 20;
const MAX_CHANGES = 1000;

const serialOf = (zone) => zone.nodes.get(zone.name)?.get('SOA')?.[0]?.record.serial;

// Every record of a zone but its SOA, by a key of its content
function contentOf(zone) {
    const content = new Map();
    for (const [name, node] of zone.nodes) {
        for (const [type, list] of node) {
            if (type === 'SOA') continue;
            for (const { record, ttl } of list) content.set(`${name}|${type}|${ttl}|${JSON.stringify(record)}`, { name, record, ttl });
        }
    }
    return content;
}

// The history of `next`, carried over from the version before it.
// A version whose content changed while its serial stayed is `uncertain`: a secondary with that serial may hold
// either content, so no change is described from it (it gets the whole zone), and no history leads past it (AES-28
// review). The next serial starts a new history.
function historyOf(previous, next) {
    next.uncertain = false;
    if (!previous) return [];
    const from = serialOf(previous);
    const to = serialOf(next);
    const before = contentOf(previous);
    const after = contentOf(next);
    const deleted = [...before].filter(([key]) => !after.has(key)).map(([, record]) => record);
    const added = [...after].filter(([key]) => !before.has(key)).map(([, record]) => record);
    if (from === to) {
        // the same serial: nothing to tell a secondary, unless the content changed without it - then the history is
        // no longer true, and the serial is uncertain
        if (deleted.length || added.length) {
            next.uncertain = true;
            return [];
        }
        next.uncertain = previous.uncertain === true;
        return previous.history;
    }
    // from an uncertain serial no change can be described: the history starts at the new one
    if (previous.uncertain) return [];
    const soaOf = (zone) => zone.nodes.get(zone.name).get('SOA')[0];
    const history = [...previous.history, { from, to, soaFrom: soaOf(previous), soaTo: soaOf(next), deleted, added }];
    const limit = Math.max(MAX_CHANGES, after.size);
    while (history.length > MAX_HISTORY || (history.length && history.reduce((n, step) => n + step.deleted.length + step.added.length, 0) > limit)) {
        history.shift();
    }
    return history;
}

// The changes from `serial` to the current version: the steps of the history, or null when they are not known
function changesSince(zone, serial) {
    const start = zone.history.findIndex((step) => step.from === serial);
    return start === -1 ? null : zone.history.slice(start);
}

function replaceZones(list) {
    zones = new Map(list.map((zone) => [zone.name, zone]));
}

// records are the plain documents of the standalone records. Returns them in
// the form the lookups use: name -> Map of type -> [{ record, ttl }].
function buildStandalone(records) {
    const nodes = new Map();
    const skipped = [];
    for (const { name, type, data, ttl } of records) {
        try {
            const record = toRecord(type, data);
            if (!nodes.has(name)) nodes.set(name, new Map());
            const node = nodes.get(name);
            if (!node.has(type)) node.set(type, []);
            node.get(type).push({ record, ttl: ttl ?? 3600 });
        } catch (err) {
            skipped.push(`${type} ${name}: ${err.message}`);
        }
    }
    return { nodes, skipped, records: records.length - skipped.length };
}

function replaceStandalone(built) {
    standalone = built;
}

// The standalone records of a name: its own, or the ones of the closest
// wildcard above it.
function findStandalone(name) {
    let node = standalone.nodes.get(name);
    for (let rest = name; !node && rest.includes('.'); ) {
        rest = parentOf(rest);
        node = standalone.nodes.get(`*.${rest}`);
    }
    return node;
}

// The zone a name belongs to: the one with the longest matching name
function findZone(name) {
    for (let rest = name; ; rest = parentOf(rest)) {
        const zone = zones.get(rest);
        if (zone || !rest.includes('.')) return zone;
    }
}

// The records of a name in its zone: null when the name does not exist, and
// its CNAME record when it is an alias and has no records of the type itself.
function lookup(zone, name, type) {
    // the keys of a signed zone make DNSKEY, CDS and CDNSKEY at its top
    if (name === zone.name && secure.isSigned(zone) && secure.syntheticOf(zone).has(type)) return secure.syntheticOf(zone).get(type);
    let node = zone.nodes.get(name);
    if (!node && !zone.names.has(name)) {
        // A wildcard only stands for the names below the closest name that exists
        let encloser = parentOf(name);
        while (!zone.names.has(encloser)) encloser = parentOf(encloser);
        node = zone.nodes.get(`*.${encloser}`);
        if (!node) return null;
    }
    if (!node) return [];
    return node.get(type) || node.get('CNAME') || [];
}

// The DNAME above a name in its zone (RFC 6672): { owner, record, ttl } of the highest one between the zone and the
// name (the name itself not included: a DNAME redirects what is below its owner), or null
function dnameAbove(zone, name) {
    let found = null;
    for (let at = name; at.length > zone.name.length; ) {
        at = parentOf(at);
        const dname = zone.nodes.get(at)?.get('DNAME')?.[0];
        if (dname) found = { owner: at, ...dname };
    }
    return found;
}

// The delegation a name is at or below (RFC 1034 4.3.2): the highest name under the zone, up to the name itself, that
// has NS records - { owner, records } or null. What is there belongs to the name servers they name.
function delegationOf(zone, name) {
    let found = null;
    for (let at = name; at.length > zone.name.length; at = parentOf(at)) {
        const records = zone.nodes.get(at)?.get('NS');
        if (records && !at.startsWith('*.')) found = { owner: at, records };
    }
    return found;
}

// A referral: the NS records of the delegation, and the addresses this zone holds for those name servers (glue)
function refer(query, zone, { owner, records }) {
    for (const { record, ttl } of records) query.addAuthority(owner, record, ttl);
    for (const target of new Set(records.map(({ record }) => cleanName(record.target)))) {
        const node = zone.nodes.get(target);
        for (const type of ['A', 'AAAA']) {
            for (const { record, ttl } of node?.get(type) ?? []) query.addAdditional(target, record, ttl);
        }
    }
}

// What we hold for a name: { source: 'zones' | 'records', found, zone } - found as
// lookup returns it, zone the zone it is in (none for standalone records) - or null
// when the name is not ours. A zone comes before the standalone records, which are
// for the names outside of the zones.
function own(name, type) {
    const zone = findZone(name);
    if (zone) return { source: 'zones', found: lookup(zone, name, type), zone };
    const node = findStandalone(name);
    // The name is ours with all of its types: the ones it has no record of are not forwarded
    if (node) return { source: 'records', found: node.get(type) || node.get('CNAME') || [] };
    return null;
}

// A negative answer of a zone (NXDOMAIN, or NODATA: the name has no record of the type) carries the SOA record of the
// zone in the authority section, so a resolver can cache it (RFC 2308 3, 5). Its TTL is the smaller of the SOA
// record's own TTL and its minimum field: how long the negative answer may be kept.
function addNegative(query, zone, name, kind, signed) {
    const soa = zone.nodes.get(zone.name)?.get('SOA')?.[0];
    if (!soa) return;
    query.addAuthority(zone.name, soa.record, Math.min(soa.ttl, soa.record.ttl));
    if (signed && secure.isSigned(zone)) secure.deny(query, zone, name, kind);
}

// Answers a query of the server when its name is in one of our zones, or has
// standalone records. Returns where the answer is from, 'zones' or 'records';
// or false when the name is not ours, and the query is left for the upstream lookup.
async function answer(query, signed, external = true) {
    const type = query.type();
    let owner = query.name();
    let name = cleanName(owner);
    let held = own(name, type);
    if (!held) return false;
    const { source } = held;

    query._flags.aa = true; // the answer is our own
    query._flags.ra = true; // server.js clears it for a client that may not use the recursion
    if (type === 'AXFR' || type === 'IXFR') {
        query.setError('erefuse'); // zone transfers are answered by transferService, before this
        return source;
    }

    for (let hop = 0; hop <= MAX_CNAME_HOPS; hop++) {
        const { found, zone } = held;
        if (zone?.broken) {
            // a signed zone whose keys can not be read is not served unsigned: the validators would take that for an attack
            query.setError('eserver');
            return source;
        }

        // A name below a DNAME is answered with the DNAME and a CNAME made from it, to the name under its target
        // (RFC 6672 3.1); then the new name is followed like an alias. The CNAME has the TTL of the DNAME.
        const dname = zone ? dnameAbove(zone, name) : null;

        // A delegated name is not ours to answer: the client is sent to its name servers. The DS record of a delegation
        // is the parent's (RFC 4035 3.1.4.1), and a DNAME above the delegation comes before it.
        let delegation = zone ? delegationOf(zone, name) : null;
        if (delegation && ((dname && dname.owner.length < delegation.owner.length) || (type === 'DS' && delegation.owner === name))) delegation = null;
        if (delegation) {
            if (hop === 0) query._flags.aa = false; // after an alias of ours, aa speaks of the alias
            refer(query, zone, delegation);
            if (signed && secure.isSigned(zone)) secure.refer(query, zone, delegation.owner);
            return source;
        }
        if (dname) {
            query.addAnswer(dname.owner, dname.record, dname.ttl);
            const target = `${name.slice(0, name.length - dname.owner.length)}${dname.record.target}`;
            if (target.length > 253) {
                query.setError('eyxdomain'); // the new name would be too long (RFC 6672 2.2)
                return source;
            }
            query.addAnswer(owner, new named.CNAMERecord(target), dname.ttl);
            if (type === 'CNAME') return source;
            owner = target;
            name = target;
            held = own(name, type);
            if (!held) {
                // A client that may not use the recursion gets the alias, and no work of the upstream is done for it (AES-44 review)
                if (external) {
                    try {
                        for (const answer of await searchService.search(name, type)) query.addAnswer(owner, answer.record, answer.ttl);
                    } catch {
                        // the DNAME and the CNAME are still a valid answer
                    }
                }
                return source;
            }
            continue;
        }

        if (found === null) {
            // the name, or the last alias of a chain inside our zones, does not exist (RFC 6604: the code is of the last name)
            query.setError('enoname');
            if (zone) addNegative(query, zone, name, 'nxdomain', signed);
            return source;
        }
        // NODATA: the name exists, but has no record of the type
        if (found.length === 0 && zone) addNegative(query, zone, name, 'nodata', signed);
        for (const answer of found) query.addAnswer(owner, answer.record, answer.ttl);

        // An alias is followed, so the client gets the records it asked for as well
        const alias = type !== 'CNAME' && found[0]?.record._type === 'CNAME' ? found[0].record.target : null;
        if (!alias) return source;

        owner = alias;
        name = cleanName(alias);
        held = own(name, type);
        if (!held) {
            if (external) {
                try {
                    for (const answer of await searchService.search(name, type)) query.addAnswer(owner, answer.record, answer.ttl);
                } catch {
                    // The alias itself is still a valid answer
                }
            }
            return source;
        }
    }
    return source;
}

// Answers a query of the server when its name is in one of our zones, or has standalone records (see answer). A client that
// sets the DO flag also gets the signatures and the proofs of the signed zones.
// `external` is false for a client that may not use the recursion: an alias of ours that leads out of our zones is then answered as
// it is, without a lookup at the upstream (AES-44 review).
async function resolve(query, external = true) {
    const signed = query.edns?.()?.do === true;
    const source = await answer(query, signed, external);
    if (source && signed) {
        query.setDnssecOk();
        secure.finish(query, (name) => findZone(cleanName(name)));
    }
    return source;
}

// The content of a zone for a transfer (transferService): its SOA, and every other record in the order of its names.
// null when the name is not the name of one of our zones.
function transferZone(name) {
    const zone = zones.get(cleanName(name));
    const soa = zone?.nodes.get(zone.name)?.get('SOA')?.[0];
    if (!soa) return null;
    // The signatures run out after a week and a secondary would not ask again before the serial changes; a copy without
    // them would be served unsigned under a DS record at the parent. So a signed zone is not transferred.
    if (secure.isSigned(zone) || zone.broken) return null;
    const records = [];
    for (const [owner, node] of zone.nodes) {
        for (const [type, list] of node) {
            if (type === 'SOA') continue;
            for (const { record, ttl } of list) records.push({ name: owner, record, ttl });
        }
    }
    return { name: zone.name, soa, records, serial: soa.record.serial, changesSince: (serial) => changesSince(zone, serial) };
}

///--- Loading from the database

// Required late: freya-ns-api reads its settings when it is first loaded, and
// the lookups above have to work without a database.
const logs = () => require('../apiService/apiService').logService;
const models = () => {
    require('../apiService/apiService');
    return require('freya-ns-api/model/mongoDB/manager');
};

// The signing keys of a zone, from the database. A zone that has keys that can not be read (the key of the server is
// missing or wrong) is `broken`: it answers SERVFAIL, it is never served unsigned.
async function keysOfZone(zone) {
    try {
        return { keys: await require('freya-ns-api/services/dnsService/dnssecService').keysOf(zone), broken: false };
    } catch (err) {
        logs().addErrorLogErrorEntry(`DNSSEC keys of ${zone.name} can not be used, the zone answers SERVFAIL - `, err.message);
        return { keys: [], broken: true };
    }
}

let running = null;
let queued = false;
let timer = null;
let failing = false;
let checkedAt = null; // the last time the database was read
let changedAt = null; // the last time that brought a change
let standaloneStamp = '';

const serialListeners = [];

// The reads of a load, from ONE snapshot of the database when it is a replica set (AES-38): the zones, their key sets,
// the records of the zones that changed, their keys and the standalone records are all of one moment, so a zone is
// never built from records of a later change than its serial (records and serial are committed together there, under
// the zone guard of freya-ns-api). On a standalone MongoDB they are read one after the other, as before.
// fn may run again (the snapshot transaction is retried): it only reads.
async function snapshot(fn) {
    const storage = require('freya-ns-api/services/storageService');
    if (!(await storage.replicaSet())) return fn();
    let result;
    await require('mongoose').connection.transaction(async () => {
        result = await fn();
    }, { readConcern: { level: 'snapshot' } });
    return result;
}

async function load() {
    const { Zone, Record } = models();
    const ZoneKey = require('freya-ns-api/model/mongoDB/zoneKeyModel');
    const read = await snapshot(async () => {
        const stored = await Zone.find({ active: true }).lean();
        // The revision of the key set of each zone is part of its stamp: keys are committed before the serial is raised, so a
        // failure in between (or a change of the keys alone) must not leave the zone served with stale keys or stale
        // absence of keys (review of AES-34). Zones without keys have no document.
        const keySets = new Map((await ZoneKey.find({}, 'zone updatedAt keys._id').lean())
            .map((set) => [String(set.zone), `${set.updatedAt?.getTime()}.${set.keys.map((key) => key._id).join('+')}`]));

        const kept = [];
        const changed = new Map(); // id -> { zone, stamp, records, keys, broken }
        for (const zone of stored) {
            const stamp = `${zone._id}:${zone.soa.serial}:${zone.updatedAt?.getTime()}:${keySets.get(String(zone._id)) ?? 'nokeys'}`;
            const current = zones.get(zone.name);
            if (current?.stamp === stamp) kept.push(current);
            else changed.set(String(zone._id), { zone, stamp, records: [] });
        }
        if (changed.size) {
            const records = await Record.find({ zone: { $in: [...changed.values()].map(({ zone }) => zone._id) }, active: true }).lean();
            for (const record of records) changed.get(String(record.zone)).records.push(record);
            for (const entry of changed.values()) Object.assign(entry, await keysOfZone(entry.zone));
        }
        // The standalone records are the records without a zone. They are few: they
        // are read whole, and built again when one of them differs
        const loose = await Record.find({ zone: null, active: true }).lean();
        return { kept, changed, loose };
    });

    const next = read.kept;
    const { changed, loose } = read;
    const newSerials = []; // the zones that are new, or have another serial: their secondaries are told (NOTIFY)
    for (const { zone, stamp, records: own, keys, broken } of changed.values()) {
        // a secondary zone (a copy of another server's zone) is answered as it was transferred: never filtered here
        const built = buildZone(zone, zone.secondary ? own : servedRecords(own), stamp, keys);
        if (broken) built.broken = true;
        const previous = zones.get(zone.name);
        built.history = historyOf(previous, built);
        if (!previous || serialOf(previous) !== serialOf(built)) newSerials.push(built.name);
        for (const reason of built.skipped) logs().addErrorLogErrorEntry(`DNS record of ${zone.name} is not served - `, reason);
        next.push(built);
    }

    const stamp = loose.map((record) => `${record._id}:${record.updatedAt?.getTime()}`).sort().join();
    const standaloneChanged = stamp !== standaloneStamp;
    if (standaloneChanged) {
        const built = buildStandalone(loose);
        for (const reason of built.skipped) logs().addErrorLogErrorEntry('Standalone DNS record is not served - ', reason);
        replaceStandalone(built);
        standaloneStamp = stamp;
    }

    const removed = next.length < zones.size + changed.size;
    replaceZones(next);
    for (const listener of serialListeners) {
        try {
            if (newSerials.length) listener(newSerials);
        } catch (err) {
            logs().addErrorLogErrorEntry('A listener of zone changes failed: ', err.stack || err);
        }
    }
    checkedAt = new Date();
    if (changed.size || removed || standaloneChanged) {
        changedAt = checkedAt;
        logs().addInfoLogBasicInfoEntry(
            'DNS zones loaded: ', next.length, ', changed: ', [...changed.values()].map(({ zone }) => zone.name).join(', ') || '-',
            ', standalone records: ', standalone.records
        );
    }
}

// Brings the zones in memory up to date. Never rejects: when the database can
// not be read, the zones that are in memory are served on, and the failure is
// logged once.
function refresh() {
    if (running) {
        queued = true; // something changed while reading: read once more
        return running;
    }
    running = load()
        .then(() => {
            failing = false;
        })
        .catch((err) => {
            if (!failing) logs().addErrorLogErrorEntry('DNS zones could not be loaded: ', err.stack || err);
            failing = true;
        })
        .finally(() => {
            running = null;
            if (queued) {
                queued = false;
                refresh();
            }
        });
    return running;
}

// Loads the zones, and keeps them up to date from then on. The database has
// to be connected already.
async function start() {
    await refresh();
    if (!timer) timer = setInterval(refresh, config.nsZoneRefresh * 1000).unref();
    return zones.size;
}

function stop() {
    clearInterval(timer);
    timer = null;
}

// The time between two checks of the database can be changed while the server runs
config.onChange((keys) => {
    if (timer && keys.includes('nsZoneRefresh')) {
        stop();
        timer = setInterval(refresh, config.nsZoneRefresh * 1000).unref();
    }
});

module.exports = {
    resolve,
    transferZone,
    refresh,
    start,
    stop,
    buildZone,
    historyOf,
    // listener(names): called with the names of the zones whose serial changed (or that are new) after a load
    onSerialChange: (listener) => serialListeners.push(listener),
    replaceZones,
    buildStandalone,
    replaceStandalone,
    zoneCount: () => zones.size,
    // The name of the zone that answers for a name, if it is one of ours
    zoneOf: (name) => findZone(cleanName(name))?.name ?? null,
    // Is the name answered from the standalone records?
    isStandalone: (name) => !findZone(cleanName(name)) && Boolean(findStandalone(cleanName(name))),
    state: () => ({
        zones: zones.size,
        records: [...zones.values()].reduce((sum, zone) => sum + zone.records, 0),
        standalone: standalone.records,
        watching: timer !== null,
        failing,
        checkedAt,
        changedAt,
    }),
};
