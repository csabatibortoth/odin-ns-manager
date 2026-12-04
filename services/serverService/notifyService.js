// NOTIFY (RFC 1996): when a zone gets a new serial, its secondaries are told at once, so they ask for the changes
// (IXFR or AXFR) now instead of at their next refresh of the SOA record.
//
// - The secondaries are the addresses of `nsNotifyTargets` (an address, or address:port; [v6]:port). Empty: nobody.
//   They also need to be in `nsTransferAllowed` to fetch the zone.
// - Sent over UDP, from the address the DNS server listens on (a secondary takes a NOTIFY only from its primary), at
//   once and again after 2, 4 and 8 seconds until the secondary answers. A newer change of the same zone replaces a
//   NOTIFY that is still waiting for its answer.
// - Every zone is announced after the start too, so a secondary that missed changes while this server was down asks.
// - Not signed: a NOTIFY only makes the secondary check the SOA early; the transfer that follows is what the TSIG key
//   protects.
const dgram = require('node:dgram');
const crypto = require('node:crypto');
const net = require('node:net');
const config = require('../../config/config');
const named = require('njord-ns-server');

let RETRIES_MS = [2000, 4000, 8000];
const OPCODE_NOTIFY = 4;
const RCODES = { 0: 'NOERROR', 1: 'FORMERR', 2: 'SERVFAIL', 3: 'NXDOMAIN', 4: 'NOTIMP', 5: 'REFUSED', 9: 'NOTAUTH' };

let logs = () => require('../apiService/apiService').logService;

const counters = { sent: 0, answered: 0, failed: 0 };
const pending = new Map(); // `${zone}|${target}` -> { id, timer, done }
const sockets = { 4: null, 6: null };

// '192.0.2.1', '192.0.2.1:5353', '2001:db8::1', '[2001:db8::1]:5353' -> { address, port, family }, or null
function parseTarget(entry) {
    const text = String(entry).trim();
    let address = text;
    let port = 53;
    const v6 = /^\[([^\]]+)\](?::(\d+))?$/.exec(text);
    const v4 = /^([\d.]+):(\d+)$/.exec(text);
    if (v6) [address, port] = [v6[1], v6[2] ? Number(v6[2]) : 53];
    else if (v4) [address, port] = [v4[1], Number(v4[2])];
    const family = net.isIP(address);
    if (!family || !Number.isInteger(port) || port < 1 || port > 65535) return null;
    return { address, port, family };
}

const targetText = ({ address, port, family }) => (family === 6 ? `[${address}]:${port}` : `${address}:${port}`);

function wireName(name) {
    const labels = name.split('.').filter(Boolean).map((label) => Buffer.concat([Buffer.from([label.length]), Buffer.from(label, 'ascii')]));
    return Buffer.concat([...labels, Buffer.from([0])]);
}

// A NOTIFY for the SOA of a zone: opcode 4, AA, one question, and the current SOA record in the answer section
// (RFC 1996 3.1, 3.7), so a secondary that has this serial already need not ask
function message(id, zone, soa) {
    const header = Buffer.alloc(12);
    header.writeUInt16BE(id, 0);
    header.writeUInt16BE((OPCODE_NOTIFY << 11) | 0x0400, 2);
    header.writeUInt16BE(1, 4);
    const parts = [header, wireName(zone), Buffer.from([0, 6, 0, 1])];
    if (soa) {
        header.writeUInt16BE(1, 6);
        const numbers = Buffer.alloc(20);
        [soa.record.serial, soa.record.refresh, soa.record.retry, soa.record.expire, soa.record.ttl].forEach((n, i) => numbers.writeUInt32BE(n >>> 0, i * 4));
        const rdata = Buffer.concat([wireName(soa.record.host), wireName(soa.record.admin), numbers]);
        const fixed = Buffer.alloc(10);
        fixed.writeUInt16BE(6, 0);
        fixed.writeUInt16BE(1, 2);
        fixed.writeUInt32BE(soa.ttl >>> 0, 4);
        fixed.writeUInt16BE(rdata.length, 8);
        parts.push(Buffer.from([0xc0, 12]), fixed, rdata);
    }
    return Buffer.concat(parts);
}

// The question of an answer as 'name|type|class' (the name in lower case), or null when it has not exactly one
function questionOf(answer) {
    if (answer.readUInt16BE(4) !== 1) return null;
    const labels = [];
    let at = 12;
    while (at < answer.length && answer[at] !== 0) {
        const length = answer[at];
        if (length > 63 || at + 1 + length > answer.length) return null;
        labels.push(answer.toString('ascii', at + 1, at + 1 + length));
        at += 1 + length;
    }
    if (at + 5 > answer.length) return null;
    return `${labels.join('.').toLowerCase()}|${answer.readUInt16BE(at + 1)}|${answer.readUInt16BE(at + 3)}`;
}

// The socket of a family, bound to the address the server listens on when that is one address of the family
function socketFor(family) {
    if (sockets[family]) return sockets[family];
    const socket = dgram.createSocket(family === 6 ? 'udp6' : 'udp4');
    const own = config.serverIPAddress;
    const bindTo = net.isIP(own) === family && own !== '0.0.0.0' && own !== '::' ? own : undefined;
    socket.bind({ port: 0, address: bindTo });
    socket.unref();
    socket.on('error', (err) => logs().addErrorLogErrorEntry('NOTIFY socket: ', err.message));
    socket.on('message', (answer, from) => {
        if (answer.length < 12 || !(answer[2] & 0x80) || ((answer[2] >> 3) & 0x0f) !== OPCODE_NOTIFY) return;
        const id = answer.readUInt16BE(0);
        // the answer names the question it answers (RFC 1996 3.6): the zone, SOA, IN - two zones can have the same id
        const question = questionOf(answer);
        if (!question) return;
        for (const [key, entry] of pending) {
            if (entry.id === id && entry.address === from.address && entry.port === from.port && entry.question === question) {
                entry.done(answer[3] & 0x0f);
                pending.delete(key);
                return;
            }
        }
    });
    sockets[family] = socket;
    return socket;
}

// Tells one secondary about one zone; resolves with 'answered', 'failed' or 'replaced'
function notifyOne(zone, soa, target) {
    const serial = soa?.record.serial ?? '';
    const key = `${zone}|${targetText(target)}`;
    pending.get(key)?.done('replaced');
    return new Promise((resolve) => {
        const id = crypto.randomInt(0x10000);
        // signed with the key of the secondaries when it is set (review AES-97 #2: a secondary that has the key takes
        // only a signed NOTIFY); a key set by half signs nothing, as the transfers are refused then
        const { nsTransferKeyName: name, nsTransferKeyAlgorithm: algorithm, nsTransferKeySecret: secret } = config;
        const signWith = name && secret ? named.tsig.keys([{ name, algorithm, secret }]).values().next().value : null;
        const packet = signWith ? named.tsig.signRequest(message(id, zone, soa), signWith).buf : message(id, zone, soa);
        const socket = socketFor(target.family);
        let tries = 0;
        const entry = { id, address: target.address, port: target.port, question: `${zone.toLowerCase()}|6|1`, timer: null };
        const send = () => {
            counters.sent++;
            socket.send(packet, target.port, target.address, () => {});
            if (tries < RETRIES_MS.length) {
                entry.timer = setTimeout(send, RETRIES_MS[tries++]);
                entry.timer.unref();
            } else {
                entry.timer = setTimeout(() => entry.done(null), RETRIES_MS.at(-1));
                entry.timer.unref();
            }
        };
        entry.done = (rcode) => {
            clearTimeout(entry.timer);
            if (pending.get(key) === entry) pending.delete(key);
            if (rcode === 'replaced') return resolve('replaced');
            if (rcode === 0) {
                counters.answered++;
                logs().addInfoLogBasicInfoEntry('NOTIFY ', zone, ' serial ', String(serial), ' to ', targetText(target), ': answered');
                return resolve('answered');
            }
            counters.failed++;
            logs().addErrorLogErrorEntry('NOTIFY ', zone, ' serial ', String(serial), ' to ', targetText(target), ': ',
                rcode === null ? `no answer after ${RETRIES_MS.length + 1} tries` : `answered ${RCODES[rcode] ?? rcode}`);
            return resolve('failed');
        };
        pending.set(key, entry);
        send();
    });
}

// Tells every secondary of the list about the zones; soaOf(zone) gives the current SOA ({ record, ttl }) of a zone.
// Resolves when all have answered or given up.
function notify(zones, soaOf = () => null) {
    const targets = (config.nsNotifyTargets || []).map(parseTarget).filter(Boolean);
    return Promise.all(zones.flatMap((zone) => targets.map((target) => notifyOne(zone, soaOf(zone), target))));
}

function stop() {
    for (const entry of pending.values()) clearTimeout(entry.timer);
    pending.clear();
    for (const family of [4, 6]) {
        sockets[family]?.close();
        sockets[family] = null;
    }
}

module.exports = {
    notify,
    // for the tests: other waits between the tries, another log
    configure: ({ retries, log } = {}) => {
        if (retries) RETRIES_MS = retries;
        if (log) logs = () => log;
    },
    parseTarget,
    stop,
    state: () => ({ targets: config.nsNotifyTargets || [], ...counters }),
};
