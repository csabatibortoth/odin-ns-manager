// Zone transfers (AXFR, RFC 5936; IXFR, RFC 1995): a secondary name server copies a whole zone.
//
// A zone transfer hands out every name of a zone at once, so it is closed unless it is set up:
//  - Only the clients of the list `nsTransferAllowed` get one (empty by default: nobody).
//  - Only over TCP, and only for the name of a zone itself.
//  - With a TSIG key set (`nsTransferKeyName` and `nsTransferKeySecret`), the request must also be signed with it, and
//    every message of the answer is signed (RFC 8945). An address can be faked on a shared network; the key can not.
//  - Each transfer is written to the security log; refused ones too, at most once per client every ten minutes.
// An IXFR is answered with the whole zone, as RFC 1995 4 allows (this server keeps no history of the changes).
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

// The TSIG key the secondaries must sign with: null when none is set (the address list alone decides)
function transferKeys() {
    const { nsTransferKeyName: name, nsTransferKeyAlgorithm: algorithm, nsTransferKeySecret: secret } = config;
    if (!name || !secret) return null;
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
    const check = named.tsig.verify(buf, transferKeys() ?? new Map());
    if (check === null) return null;
    if (check.ok) {
        query._tsig = check;
        query.setSigner(named.tsig.signer(check));
        return null;
    }
    // NOTAUTH, with the TSIG error the client can show; a broken TSIG record is a FORMERR
    query.setError(check.error === 'FORMERR' ? 'eformat' : 'enotauth');
    if (check.error === 'BADTIME') query.setSigner(named.tsig.signer(check));
    else if (check.error !== 'FORMERR') query.setSigner(named.tsig.errorRecord(check));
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
    if (transferKeys() && !check) return refuse('not signed with the TSIG key');

    query._flags.aa = true;
    const soa = zone.soa;
    query.addAnswer(zone.name, soa.record, soa.ttl);
    for (const { name: owner, record, ttl } of zone.records) query.addAnswer(owner, record, ttl);
    query.addAnswer(zone.name, soa.record, soa.ttl);

    counters.transfers++;
    logs().addSecurityLogInfoEntry('Zone transfer (', type, '): ', zone.name, ' serial ', String(soa.record.serial), ', ',
        String(zone.records.length + 2), ' records to ', client, check ? ` (TSIG key ${check.key.name})` : ' (no TSIG key)');
    return 'transfer';
}

module.exports = {
    authenticate,
    answer,
    mayTransfer,
    state: () => ({ allowed: config.nsTransferAllowed, signed: transferKeys() !== null, ...counters }),
    reset: () => {
        counters.transfers = 0;
        counters.refused = 0;
        refusedLogged.clear();
    },
};
