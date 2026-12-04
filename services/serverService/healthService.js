// Health and readiness (AES-57): GET /health for a load balancer, a monitor or a systemd watchdog. Anybody may ask:
// the answer says only whether the parts work (the DNS sockets, the database, the days left of the HTTPS certificate,
// which is public anyway), never the version, names or addresses. The checks are kept 5 seconds, so asking often
// costs nothing. The API, and so this route, runs only when the database was reachable at the start: no answer at all
// means "not ready".
const mongoose = require('mongoose');

const CACHE_MS = 5000;
const PING_TIMEOUT_MS = 1000;
const CERTIFICATE_WARN_DAYS = 14;

// The DNS sockets: set by server.js when they listen, and when the name server closes
const sockets = { udp: false, tcp: null };
let cached = null;

function setListening(transport, up) {
    sockets[transport] = up;
    cached = null;
}

function withTimeout(promise, ms) {
    let timer;
    return Promise.race([promise, new Promise((resolve, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); })]).finally(() => clearTimeout(timer));
}

async function databaseUp() {
    if (mongoose.connection.readyState !== 1) return false;
    try {
        await withTimeout(mongoose.connection.db.admin().ping(), PING_TIMEOUT_MS);
        return true;
    } catch {
        return false;
    }
}

// The days left of the HTTPS certificate, or null without HTTPS (or before freya-ns-api is loaded)
function certificateDays() {
    try {
        const status = require('freya-ns-api/services/certificateService/certificateService').status();
        return status.enabled && status.certificate ? status.certificate.daysLeft : null;
    } catch {
        return null;
    }
}

/**
 * { status: 'ok' | 'warn' | 'fail', checks: { dns: { udp, tcp }, database, certificate: { daysLeft } | null } }.
 * fail: a DNS socket or the database is down, or the certificate has expired; warn: the certificate ends within 14 days.
 */
async function check({ tcpEnabled }) {
    if (cached && Date.now() - cached.at < CACHE_MS) return cached.result;
    const dns = { udp: sockets.udp, tcp: tcpEnabled ? Boolean(sockets.tcp) : null };
    const database = await databaseUp();
    const daysLeft = certificateDays();
    const failed = !dns.udp || dns.tcp === false || !database || (daysLeft !== null && daysLeft < 0);
    const warned = daysLeft !== null && daysLeft < CERTIFICATE_WARN_DAYS;
    const result = { status: failed ? 'fail' : warned ? 'warn' : 'ok', checks: { dns, database, certificate: daysLeft === null ? null : { daysLeft } } };
    cached = { at: Date.now(), result };
    return result;
}

// The route: 200 for ok and warn, 503 for fail; never cached by a proxy
function handler(config) {
    return async (req, res) => {
        const result = await check({ tcpEnabled: config.nsTcpEnabled });
        res.set('Cache-Control', 'no-store');
        res.status(result.status === 'fail' ? 503 : 200).json(result);
    };
}

module.exports = { setListening, check, handler, reset: () => { cached = null; }, CACHE_MS, CERTIFICATE_WARN_DAYS };
