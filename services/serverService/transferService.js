// Zone transfers (AXFR, RFC 5936; IXFR, RFC 1995): a secondary name server copies a whole zone.
//
// A zone transfer hands out every name of a zone at once, so it is closed unless it is set up:
//  - Only the clients of the list `nsTransferAllowed` get one (empty by default: nobody).
//  - Only over TCP, and only for the name of a zone itself.
//  - With a TSIG key set (`nsTransferKeyName` and `nsTransferKeySecret`), the request must also be signed with it, and
//    every message of the answer is signed (RFC 8945). An address can be faked on a shared network; the key can not.
//  - Each transfer is written to the security log; refused ones too, at most once per client every ten minutes.
// An IXFR (RFC 1995) is answered with what changed since the serial of the secondary, from the history that zoneService
// keeps in memory; a secondary that is up to date gets the SOA alone; one whose serial is not in the history (an old
// one, or after a restart) gets the whole zone, as RFC 1995 4 allows.
const named = require('njord-ns-server');
const config = require('../../config/config');
const cidr = require('./cidr');
const zoneService = require('./zoneService');

const TYPES = new Set(['AXFR', 'IXFR']);
const LOG_EVERY_MS = 10 * 60_000;
const MAX_LOGGED_CLIENTS = 200;

const logs = () => require('../apiService/apiService').logService;

let allowedFrom = null;
let allowed = cidr.compile([]);
let keysFrom = null;
let keys = new Map();
const counters = { transfers: 0, refused: 0 };
const refusedLogged = new Map(); // client -> when it was last logged

function mayTransfer(address) {
    const client = cidr.normalize(address);
    if (!client) return false;
    if (config.nsTransferAllowed !== allowedFrom) {
        allowed = cidr.compile(config.nsTransferAllowed);
        allowedFrom = config.nsTransferAllowed;
    }
    return cidr.contains(allowed, client);
}

// Every TSIG key this server knows: the one of its secondaries, and the one of its primary (nsSecondaryKey*, a
// primary may sign its NOTIFY with it)
let allFrom = null;
let all = new Map();
function allKeys() {
    const entries = [
        [config.nsTransferKeyName, config.nsTransferKeyAlgorithm, config.nsTransferKeySecret],
        [config.nsSecondaryKeyName, config.nsSecondaryKeyAlgorithm, config.nsSecondaryKeySecret],
    ].filter(([name, , secret]) => name && secret);
    const from = JSON.stringify(entries);
    if (from !== allFrom) {
        all = named.tsig.keys(entries.map(([name, algorithm, secret]) => ({ name, algorithm, secret })));
        allFrom = from;
    }
    return all;
}

// A key set by half (a name without a secret, or a secret without a name): no transfer at all (review AES-97 #3)
const INCOMPLETE = 'incomplete';

// The TSIG key the secondaries must sign with: null when none is set (the address list alone decides), INCOMPLETE
// when only its name or only its secret is set
function transferKeys() {
    const { nsTransferKeyName: name, nsTransferKeyAlgorithm: algorithm, nsTransferKeySecret: secret } = config;
    if (!name && !secret) return null;
    if (!name || !secret) return INCOMPLETE;
    const from = `${name}\n${algorithm}\n${secret}`;
    if (from !== keysFrom) {
        keys = named.tsig.keys([{ name, algorithm, secret }]);
        keysFrom = from;
    }
    return keys;
}

function remember(client, now) {
    refusedLogged.delete(client);
    if (refusedLogged.size >= MAX_LOGGED_CLIENTS) refusedLogged.delete(refusedLogged.keys().next().value);
    refusedLogged.set(client, now);
}

function logRefused(client, zone, reason, now = Date.now()) {
    counters.refused++;
    const last = refusedLogged.get(client);
    if (last !== undefined && now - last < LOG_EVERY_MS) return;
    remember(client, now);
    logs().addSecurityLogWarnEntry('Zone transfer refused: ', zone, ' to ', client, ' - ', reason);
}

// The TSIG of any query (RFC 8945 5.2): a signed query is answered signed (a secondary signs its SOA query before the
// transfer, and trusts no unsigned answer to it); one with an unknown key, a wrong MAC or a time too far off gets
// NOTAUTH. Returns 'refused' when the query is answered so, null otherwise (the check is kept on query._tsig).
// A query without additional records can not be signed: it costs nothing.
function authenticate(query) {
    const buf = query._raw?.buf;
    if (!buf || buf.length < 12 || buf.readUInt16BE(10) === 0) return null;
    const check = named.tsig.verify(buf, allKeys());
    if (check === null) return null;
    if (check.ok) {
        query._tsig = check;
        query.setSigner(named.tsig.signer(check));
        return null;
    }
    // NOTAUTH, with the TSIG error the client can show (BADTIME and BADTRUNC signed); a broken TSIG record is a FORMERR
    query.setError(check.error === 'FORMERR' ? 'eformat' : 'enotauth');
    if (check.error !== 'FORMERR') query.setSigner(named.tsig.errorRecord(check));
    counters.refused++;
    const client = cidr.normalize(query._client?.address) || String(query._client?.address);
    logRefusedTsig(client, query, check);
    return 'refused';
}

function logRefusedTsig(client, query, check, now = Date.now()) {
    const last = refusedLogged.get(client);
    if (last !== undefined && now - last < LOG_EVERY_MS) return;
    remember(client, now);
    logs().addSecurityLogWarnEntry('Signed query refused: (', query.type(), ') ', query.name(), ' from ', client, ' - TSIG ', check.error,
        check.keyName ? ` (key ${check.keyName})` : '');
}

// The serial of an IXFR request: that of the SOA record in its authority section (RFC 1995 3); null when there is none
function requestedSerial(buf) {
    try {
        const skipName = (at) => {
            for (let steps = 0; steps < 128; steps++) {
                const length = buf[at];
                if (length === undefined) throw new RangeError('cut off');
                if (length === 0) return at + 1;
                if ((length & 0xc0) === 0xc0) return at + 2;
                at += 1 + length;
            }
            throw new RangeError('name too long');
        };
        if (buf.readUInt16BE(4) !== 1 || buf.readUInt16BE(8) < 1) return null;
        let at = skipName(12) + 4;
        at = skipName(at);
        if (buf.readUInt16BE(at) !== 6) return null;
        at += 10;
        at = skipName(skipName(at));
        return buf.readUInt32BE(at);
    } catch {
        return null;
    }
}

// Serial number arithmetic (RFC 1982): is `a` the same as `b` or newer?
const notOlder = (a, b) => a === b || ((a - b) >>> 0) < 0x80000000;

// Answers a zone transfer query (after authenticate). Returns null when the query is not one, otherwise the outcome:
//   'transfer' - the zone is in the answer; 'refused' - REFUSED or NOTAUTH (a TSIG that fails).
function answer(query) {
    const type = query.type();
    if (!TYPES.has(type)) return null;
    const client = cidr.normalize(query._client?.address) || String(query._client?.address);
    const name = query.name().toLowerCase().replace(/\.$/, '');
    const refuse = (reason) => {
        query.setError('erefuse');
        logRefused(client, name, reason);
        return 'refused';
    };

    if (!mayTransfer(client)) return refuse('not in the list of secondaries');
    if (query.transport() !== 'tcp') return refuse('asked over UDP (a transfer is only answered over TCP)');
    const zone = zoneService.transferZone(name);
    if (!zone) return refuse('not the name of one of our zones');

    // authenticate() has checked a TSIG already, and the answer is signed
    const check = query._tsig ?? null;
    // signed with the key of the secondaries: not with another key this server knows (that of its own primary)
    const required = transferKeys();
    if (required === INCOMPLETE) return refuse('the TSIG key of the secondaries is set by half: set its name and its secret, or neither');
    if (required && (!check || !required.has(check.key.name))) return refuse('not signed with the TSIG key of the secondaries');

    query._flags.aa = true;
    const soa = zone.soa;
    let how = 'whole zone';
    let count = zone.records.length + 2;
    const since = type === 'IXFR' ? requestedSerial(query._raw.buf) : null;
    if (type === 'IXFR' && since === null) {
        logRefused(client, name, 'IXFR without the SOA record of the secondary');
        query.setError('eformat');
        return 'refused';
    }
    const steps = since === null ? null : zone.changesSince(since);
    if (since !== null && notOlder(since, zone.serial)) {
        // up to date (or newer): the SOA alone says so
        query.addAnswer(zone.name, soa.record, soa.ttl);
        how = `up to date at ${since}`;
        count = 1;
    } else if (steps) {
        // the current SOA, then for each change: the old SOA, what was deleted, the new SOA, what was added; the current SOA
        query.addAnswer(zone.name, soa.record, soa.ttl);
        count = 2;
        for (const step of steps) {
            query.addAnswer(zone.name, step.soaFrom.record, step.soaFrom.ttl);
            for (const { name: owner, record, ttl } of step.deleted) query.addAnswer(owner, record, ttl);
            query.addAnswer(zone.name, step.soaTo.record, step.soaTo.ttl);
            for (const { name: owner, record, ttl } of step.added) query.addAnswer(owner, record, ttl);
            count += 2 + step.deleted.length + step.added.length;
        }
        query.addAnswer(zone.name, soa.record, soa.ttl);
        how = `changes since ${since}`;
    } else {
        query.addAnswer(zone.name, soa.record, soa.ttl);
        for (const { name: owner, record, ttl } of zone.records) query.addAnswer(owner, record, ttl);
        query.addAnswer(zone.name, soa.record, soa.ttl);
        if (since !== null) how = `whole zone (serial ${since} not in the history)`;
    }

    counters.transfers++;
    logs().addSecurityLogInfoEntry('Zone transfer (', type, '): ', zone.name, ' serial ', String(soa.record.serial), ', ', how, ', ',
        String(count), ' records to ', client, check ? ` (TSIG key ${check.key.name})` : ' (no TSIG key)');
    return 'transfer';
}

module.exports = {
    authenticate,
    answer,
    mayTransfer,
    requestedSerial,
    state: () => ({ allowed: config.nsTransferAllowed, signed: transferKeys() !== null && transferKeys() !== INCOMPLETE,
        keyIncomplete: transferKeys() === INCOMPLETE, ...counters }),
    reset: () => {
        counters.transfers = 0;
        counters.refused = 0;
        refusedLogged.clear();
    },
};
