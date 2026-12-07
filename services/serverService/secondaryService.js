// Odin as a DNS secondary (AES-28): keeps copies of the zones of another name server (a primary: BIND, Knot, or
// another Odin), the way a secondary name server does.
//
// - The zones of `nsSecondaryZones` are asked of the primary `nsSecondaryPrimary` with zone transfers (IXFR from the
//   serial held here, AXFR the first time), signed with the TSIG key `nsSecondaryKey*` when one is set.
// - The copy is stored in MongoDB like the zones of this server, marked `secondary`, and is read-only through the API
//   and the user interface. Deletions on the primary are applied here.
// - The primary is asked again after the refresh time of the zone's SOA, after its retry time when it fails, and at
//   once when it sends a NOTIFY. A copy that could not be checked for the expire time of its SOA is no longer served
//   (made inactive) until the next transfer succeeds.
// - A zone taken off the list is deleted here: it was a copy.
// - A zone of this server with the same name is never touched: the copy is not made, and the status says why.
const named = require('njord-ns-server');
const config = require('../../config/config');
const notifyService = require('./notifyService');
const dnsData = require('freya-ns-api/services/dnsService/dnsData');

const MIN_WAIT_S = 30;
const MAX_WAIT_S = 24 * 3600;
// the types the zones of this server hold (freya-ns-api's, as zoneService.toRecord builds them), and any other data
// type as a generic record (its data as hex, RFC 3597); the SOA is the zone's own. A record of no type held is not
// kept, and listed.
function held(type, data) {
    let canonical;
    try {
        canonical = dnsData.parseType(type); // TYPE257 is CAA: kept only as CAA; SOA and meta types are refused
    } catch {
        return false;
    }
    return canonical === type && (Object.hasOwn(dnsData.RECORD_TYPES, type) || typeof data?.rdata === 'string');
}

const logs = () => require('../apiService/apiService').logService;
const models = () => {
    require('../apiService/apiService');
    return require('freya-ns-api/model/mongoDB/manager');
};

let onApplied = () => {};
let transferFn = named.transfer;
const zones = new Map(); // name -> { timer, running, again, serial, checkedAt, transferredAt, error, skipped, next }
let started = false;

// RFC 1982: whether serial a is newer than b
const newer = (a, b) => a !== b && ((a - b) >>> 0) < 0x80000000;

const cleanName = (name) => String(name).toLowerCase().trim().replace(/\.$/, '');
const list = () => [...new Set((config.nsSecondaryZones || []).map(cleanName).filter(Boolean))];

function primary() {
    const target = notifyService.parseTarget(config.nsSecondaryPrimary || '');
    return target ? { ...target, text: config.nsSecondaryPrimary.trim() } : null;
}

// The TSIG key of the primary: null when none is set (transfers unsigned, NOTIFY by address); an error when only
// its name or only its secret is set: then nothing is asked and no NOTIFY is taken (review AES-97 #3, fail closed)
const INCOMPLETE = 'the TSIG key for the primary is set by half: set its name and its secret, or neither';
function key() {
    const { nsSecondaryKeyName: name, nsSecondaryKeyAlgorithm: algorithm, nsSecondaryKeySecret: secret } = config;
    if (!name && !secret) return null;
    if (!name || !secret) throw new Error(INCOMPLETE);
    return named.tsig.keys([{ name, algorithm, secret }]).get(cleanName(name));
}
const keyOrError = () => {
    try {
        return { key: key(), error: null };
    } catch (err) {
        return { key: null, error: err.message };
    }
};

// The data of a record in the form it is stored (the constructor arguments of njord's record classes)
function storedData(type, data) {
    const fields = Object.hasOwn(dnsData.RECORD_TYPES, type) ? Object.keys(dnsData.RECORD_TYPES[type]) : ['rdata'];
    return Object.fromEntries(fields.map((field) => [field, data[field]]));
}

const canonical = (data) => JSON.stringify(Object.keys(data).sort().map((k) => [k, data[k]]));
const keyOf = (record) => `${record.name}|${record.type}|${record.ttl}|${canonical(record.data)}`;

const inZone = (name, zone) => name === zone || name.endsWith(`.${zone}`);

// A transferred record in the stored form, or null when the zones of this server do not hold its type, or when it
// is outside the zone (a primary must not put names here it is not the primary of)
function toStored(record, zone) {
    if (!held(record.type, record.data) || (zone && !inZone(String(record.name).toLowerCase(), zone))) return null;
    return { name: record.name, type: record.type, ttl: record.ttl, data: storedData(record.type, record.data) };
}

// The records the copy should hold after the transfer: the whole zone, or the held ones with the changes applied.
// null when the changes do not fit what is held (then the whole zone is asked for).
function wanted(result, held, zone) {
    const skipped = [];
    const add = (map, record) => {
        const stored = toStored(record, zone);
        if (!stored) {
            skipped.push(zone && !inZone(String(record.name).toLowerCase(), zone) ? `${record.type} ${record.name} (outside the zone)` : `${record.type} ${record.name}`);
            return;
        }
        map.set(keyOf(stored), stored);
    };
    if (result.kind === 'axfr') {
        const map = new Map();
        for (const record of result.records) add(map, record);
        return { map, skipped };
    }
    const map = new Map(held);
    for (const step of result.steps) {
        for (const record of step.deleted) {
            const stored = toStored(record, zone);
            if (!stored) continue;
            if (!map.delete(keyOf(stored))) return null;
        }
        for (const record of step.added) add(map, record);
    }
    return { map, skipped };
}

// Brings one copy up to date. Never rejects: the outcome is in the state of the zone.
async function refreshZone(name) {
    const state = zones.get(name);
    if (!state) return;
    if (state.running) {
        state.again = true;
        return;
    }
    state.running = true;
    const { Zone, Record } = models();
    const source = primary();
    let wait = MIN_WAIT_S;
    try {
        if (!source) throw new Error('no primary is set');
        let zone = await Zone.findOne({ name });
        if (zone && !zone.secondary) {
            state.error = `a zone of this server is called ${name}: it is not overwritten with the copy`;
            wait = 3600;
            return;
        }
        const samePrimary = zone?.secondary?.primary === source.text;
        const signWith = key();
        const ask = (type) => transferFn({ host: source.address, port: source.port, zone: name, type, serial: zone?.soa.serial, key: signWith,
            localAddress: localAddressFor(source.family), timeout: 30_000 });
        let result = await ask(zone && samePrimary ? 'IXFR' : 'AXFR');
        // review AES-97 #1: only a delta from the serial held is applied, and "up to date" only with the very serial held
        // (r2: an older one, after a restore on the primary, is not a confirmation either); otherwise the whole zone
        if ((result.kind === 'ixfr' && result.steps[0]?.from !== zone?.soa.serial) ||
            (result.kind === 'current' && result.soa.data.serial !== zone.soa.serial)) {
            result = await ask('AXFR');
        }
        const now = new Date();
        if (result.kind === 'current') {
            // an expired copy that the primary confirms is answered again: its stamp changes, so it is read again
            const back = !zone.active;
            await Zone.updateOne({ _id: zone._id }, { $set: { 'secondary.checkedAt': now, 'secondary.error': null, active: true, ...(back ? { updatedAt: now } : {}) } }, { timestamps: false });
            Object.assign(state, { serial: zone.soa.serial, checkedAt: now, error: null });
            wait = zone.soa.refresh;
            if (back) onApplied();
            return;
        }
        const held = new Map();
        const existing = zone ? await Record.find({ zone: zone._id, transient: { $ne: true } }).lean() : [];
        for (const record of existing) held.set(keyOf({ name: record.name, type: record.type, ttl: record.ttl, data: storedData(record.type, record.data) }), { ...record });
        let target = wanted(result, held, name);
        if (!target) {
            // the changes do not fit the copy held here: the whole zone
            result = await ask('AXFR');
            target = wanted(result, held, name);
        }
        const soa = result.soa.data;
        const zoneFields = {
            soa: { host: soa.host, admin: soa.admin, serial: soa.serial, refresh: soa.refresh, retry: soa.retry, expire: soa.expire, ttl: soa.ttl },
            ttl: result.soa.ttl,
            active: true,
            secondary: { primary: source.text, transferredAt: now, checkedAt: now, error: null },
        };
        // a new copy is made inactive until its records are written
        if (!zone) zone = await Zone.create({ name, ...zoneFields, active: false });

        // The records first, the zone last: zoneService reads the records of a zone again only when the zone changed,
        // so the answers switch from the old copy to the new one at once
        const remove = [...held].filter(([k]) => !target.map.has(k)).map(([, record]) => record._id);
        const insert = [...target.map].filter(([k]) => !held.has(k)).map(([, record]) => ({ zone: zone._id, ...record, active: true }));
        if (remove.length) await Record.deleteMany({ _id: { $in: remove } });
        if (insert.length) {
            try {
                await Record.insertMany(insert, { ordered: false });
            } catch (err) {
                if (err.code !== 11000 && !err.writeErrors?.every((e) => e.code === 11000)) throw err;
            }
        }
        await Zone.updateOne({ _id: zone._id }, { $set: { ...zoneFields, updatedAt: now } }, { timestamps: false });

        Object.assign(state, { serial: soa.serial, checkedAt: now, transferredAt: now, error: null, skipped: target.skipped });
        logs().addInfoLogBasicInfoEntry('Secondary zone ', name, ': serial ', String(soa.serial), ' from ', source.text, ' (',
            result.kind === 'ixfr' ? `${result.steps.length} change(s)` : 'whole zone', '), ', String(insert.length), ' added, ',
            String(remove.length), ' removed', target.skipped.length ? `, ${target.skipped.length} of a type not held here: ${target.skipped.slice(0, 5).join(', ')}` : '');
        wait = soa.refresh;
        onApplied();
    } catch (err) {
        state.error = err.message;
        const zone = await models().Zone.findOne({ name }).catch(() => null);
        if (zone?.secondary) {
            const lastGood = zone.secondary.checkedAt ?? zone.secondary.transferredAt ?? zone.createdAt;
            const expired = lastGood && Date.now() - lastGood.getTime() > zone.soa.expire * 1000;
            await models().Zone.updateOne({ _id: zone._id }, { $set: { 'secondary.error': err.message, ...(expired ? { active: false, updatedAt: new Date() } : {}) } },
                { timestamps: false }).catch(() => {});
            if (expired && zone.active) {
                logs().addErrorLogErrorEntry('Secondary zone ', name, ' expired: not checked for ', String(zone.soa.expire), ' s, no longer served - ', err.message);
                onApplied();
            }
            wait = zone.soa.retry;
        }
        logs().addErrorLogErrorEntry('Secondary zone ', name, ' from ', source?.text ?? '-', ': ', err.message);
    } finally {
        state.running = false;
        state.next = new Date(Date.now() + Math.min(MAX_WAIT_S, Math.max(MIN_WAIT_S, wait)) * 1000);
        schedule(name, state.again ? 0 : state.next.getTime() - Date.now());
        state.again = false;
    }
}

// From the address the DNS server listens on, so a primary that limits transfers by address knows us
function localAddressFor(family) {
    const own = config.serverIPAddress;
    const net = require('node:net');
    return net.isIP(own) === family && own !== '0.0.0.0' && own !== '::' ? own : undefined;
}

function schedule(name, ms) {
    const state = zones.get(name);
    if (!state || !started) return;
    clearTimeout(state.timer);
    state.timer = setTimeout(() => refreshZone(name), Math.max(0, ms));
    state.timer.unref();
}

// The copies of zones taken off the list (or of another primary's list) are deleted
async function removeUnlisted() {
    const { Zone, Record } = models();
    const keep = new Set(list());
    for (const zone of await Zone.find({ secondary: { $ne: null } })) {
        if (keep.has(zone.name)) continue;
        await Record.deleteMany({ zone: zone._id });
        await zone.deleteOne();
        logs().addInfoLogBasicInfoEntry('Secondary zone ', zone.name, ' removed: it is no longer in the list of secondary zones');
        onApplied();
    }
}

// (Re)starts the work for the zones of the list
async function sync() {
    const names = list();
    for (const [name, state] of zones) {
        if (!names.includes(name)) {
            clearTimeout(state.timer);
            zones.delete(name);
        }
    }
    for (const name of names) {
        if (!zones.has(name)) zones.set(name, { timer: null, running: false, again: false, serial: null, checkedAt: null, transferredAt: null, error: null, skipped: [], next: null });
        schedule(name, 0);
    }
    await removeUnlisted();
}

async function start({ applied } = {}) {
    if (applied) onApplied = applied;
    started = true;
    await sync();
}

function stop() {
    started = false;
    for (const state of zones.values()) clearTimeout(state.timer);
}

// A NOTIFY (RFC 1996): from the primary, for a zone of the list, it is answered and the zone is asked for at once.
// With a TSIG key for the primary set, the NOTIFY must be signed with it (review AES-97 #2): signedWith is the name of
// the key the NOTIFY was signed with (checked already), or null. Returns false when the NOTIFY is not taken (REFUSED).
function notified(name, address, signedWith = null) {
    const zone = cleanName(name);
    const source = primary();
    const from = String(address || '').replace(/^::ffff:/, '');
    if (!source || !zones.has(zone) || from !== source.address) return false;
    const { key: required, error } = keyOrError();
    if (error) return false;
    if (required && signedWith !== required.name) return false;
    schedule(zone, 0);
    return true;
}

config.onChange((keys) => {
    if (started && keys.some((k) => k.startsWith('nsSecondary'))) sync().catch((err) => logs().addErrorLogErrorEntry('Secondary zones: ', err.message));
});

module.exports = {
    start,
    stop,
    notified,
    refreshZone,
    state: () => ({
        primary: config.nsSecondaryPrimary || null,
        signed: keyOrError().key !== null,
        keyError: keyOrError().error,
        zones: [...zones].map(([name, s]) => ({ name, serial: s.serial, checkedAt: s.checkedAt, transferredAt: s.transferredAt, error: s.error, skipped: s.skipped, next: s.next })),
    }),
    // for the tests
    configure: ({ transfer } = {}) => {
        if (transfer) transferFn = transfer;
    },
    wanted,
};
