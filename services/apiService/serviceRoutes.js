// The part of the API that is about this service itself: its status and the
// history of it, its settings, the maintenance of the DNS server, and its
// logs. Mounted at /api/service, next to the API of freya-ns-api, and
// answering in the same way.
const fs = require('fs');
const net = require('net');
const path = require('path');
const { Resolver } = require('dns').promises;
const express = require('express');

const config = require('../../config/config');
const blockService = require('../serverService/blockService');
const queryLogService = require('../serverService/queryLogService');
const build = require('../serverService/buildInfo');
const searchService = require('../serverService/searchService');
const statusService = require('../serverService/statusService');
const accessService = require('../serverService/accessService');
const rateLimitService = require('../serverService/rateLimitService');
const zoneService = require('../serverService/zoneService');
const mailService = require('../serverService/mailService');
const passwordResetService = require('../serverService/passwordResetService');
const pluginService = require('../pluginService/pluginService');
const syncService = require('../serverService/syncService');
const restartService = require('../serverService/restartService');

const LOOKUP_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'PTR', 'SOA', 'SRV', 'TXT'];
// asked with njord's recursor, which the resolver of Node.js can not (since 2.21.0, todo 4.1); any other data type
// may be asked as TYPE<n>
const RAW_LOOKUP_TYPES = ['CAA', 'DNAME', 'HTTPS', 'NAPTR', 'SSHFP', 'SVCB', 'TLSA'];
const LOG_TARGETS = ['log', 'error', 'security'];
const MAX_LOG_LINES = 1000;
const MAX_LOG_BYTES = 512 * 1024; // of the end of the file

// Where a query has to be sent to reach our own DNS server
function nameServerAddress() {
    const any = { '0.0.0.0': '127.0.0.1', '::': '::1' };
    const host = any[config.serverIPAddress] || config.serverIPAddress;
    return net.isIPv6(host) ? `[${host}]:${config.nsServerPort}` : `${host}:${config.nsServerPort}`;
}

// Every answer as one line of text, in the notation of a zone file
const ANSWER_TEXT = {
    MX: (mx) => `${mx.priority} ${mx.exchange}`,
    SRV: (srv) => `${srv.priority} ${srv.weight} ${srv.port} ${srv.name}`,
    TXT: (parts) => parts.join(''),
};
const soaText = (soa) =>
    `${soa.nsname} ${soa.hostmaster} ${soa.serial} ${soa.refresh} ${soa.retry} ${soa.expire} ${soa.minttl}`;

function status() {
    const memory = process.memoryUsage();
    return {
        name: config.serverName,
        company: config.companyName,
        version: config.version,
        build,
        type: config.type,
        startedAt: statusService.startedAt,
        uptime: Math.round(process.uptime()),
        node: process.version,
        memory: memory.rss,
        dns: {
            address: config.serverIPAddress,
            port: config.nsServerPort,
            tcp: config.nsTcpEnabled,
            queries: { ...statusService.queries },
            // Who may use this server as a resolver: the list, and how many were refused
            recursion: accessService.state(),
            // Odin as a DNS secondary: the primary, and the state of each copy
            secondary: require('../serverService/secondaryService').state(),
            // the zone transfers to our secondaries: the allowed list, whether a key is required, set by half, the counters
            transfers: require('../serverService/transferService').state(),
            // The rate limit: what was dropped, what was answered with "ask again over TCP", what did not fit in a UDP packet
            rateLimit: rateLimitService.state(),
            // The limits of DNS over TCP and the answers to wrong EDNS0 (AES-30): what they did since the start
            limits: statusService.limits(),
        },
        zones: { enabled: config.nsZonesEnabled, refresh: config.nsZoneRefresh, ...zoneService.state() },
        blocking: { refresh: config.nsBlocklistRefresh, ...blockService.state() },
        monitoring: queryLogService.state(),
        dnssec: searchService.dnssecState(),
        cache: { enabled: config.nsCacheEnabled, entries: searchService.cacheSize(), max: config.nsCacheMaxEntries },
        upstream: searchService.upstreamServers(),
    };
}

// Asks our own DNS server, over the network, like any client of it does
async function lookup(query) {
    const HttpError = require('freya-ns-api/services/httpError');

    const name = typeof query.name === 'string' ? query.name.trim().replace(/\.$/, '') : '';
    const type = typeof query.type === 'string' ? query.type.toUpperCase() : 'A';
    if (!name || name.length > 253 || !/^[a-z0-9_*]([a-z0-9_*.-]*[a-z0-9_])?$/i.test(name)) {
        throw new HttpError(400, 'Validation failed', { name: 'name must be a domain name' });
    }
    const raw = RAW_LOOKUP_TYPES.includes(type) || /^TYPE\d{1,5}$/.test(type);
    if (!LOOKUP_TYPES.includes(type) && !raw) {
        throw new HttpError(400, 'Validation failed', { type: `type must be one of: ${[...LOOKUP_TYPES, ...RAW_LOOKUP_TYPES].join(', ')}, or TYPE<number>` });
    }

    const resolver = new Resolver({ timeout: 3000, tries: 1 });
    resolver.setServers([nameServerAddress()]);

    const zone = zoneService.zoneOf(name);
    let source = 'upstream';
    if (zone) source = 'zone';
    else if (zoneService.isStandalone(name)) source = 'records';
    else if (blockService.isBlocked(name)) source = blockService.reason(name) === 'rule' ? 'blockrule' : 'blocklist';
    const result = { name, type, zone, source, answers: [], error: null };
    const started = performance.now();
    try {
        if (raw) {
            const named = require('njord-ns-server');
            const { toText } = require('njord-ns-server/lib/rdata');
            const recursor = named.createRecursor({ servers: [nameServerAddress()], timeout: 3000, tries: 1 });
            result.answers = (await recursor.lookup(name, type)).map(({ record }) => toText(record.typeCode !== undefined ? `TYPE${record.typeCode}` : record._type, record));
        } else {
            const answers = await resolver.resolve(name, type);
            result.answers = type === 'SOA' ? [soaText(answers)] : answers.map(ANSWER_TEXT[type] || String);
        }
    } catch (err) {
        result.error = err.code || err.message;
    }
    result.ms = Math.round((performance.now() - started) * 10) / 10;
    // What DNSSEC said about a forwarded address: 'secure', 'insecure' or 'bogus'; null when it was not checked
    result.dnssec = null;
    if (source === 'upstream' && config.nsDnssec !== 'off' && (type === 'A' || type === 'AAAA')) {
        const secure = searchService.secureOf(name, type);
        if (secure !== undefined) result.dnssec = secure ? 'secure' : 'insecure';
        else if (searchService.failureOf(name, type) === 'EDNSSEC_BOGUS') result.dnssec = 'bogus';
    }
    return result;
}

// The end of one of the log files of a day
async function readLog(query) {
    const HttpError = require('freya-ns-api/services/httpError');
    if (!config.logingEnabled) throw new HttpError(404, 'Logging is not enabled');

    const target = query.target === undefined ? 'log' : query.target;
    if (!LOG_TARGETS.includes(target)) throw new HttpError(400, `target must be one of: ${LOG_TARGETS.join(', ')}`);

    const now = new Date();
    const pad = (value) => String(value).padStart(2, '0');
    const date = query.date === undefined ? `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}` : query.date;
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new HttpError(400, 'date must be written as YYYY-MM-DD');

    const lines = Math.min(MAX_LOG_LINES, Math.max(1, Number.parseInt(query.lines, 10) || 200));

    // The folder and the file names are the ones of the log service of freya-ns-api
    const folder = path.resolve(path.dirname(require.resolve('freya-ns-api/package.json')), process.env.FREYA_LOG_FOLDER);
    const file = path.join(folder, `${target}-${date.replaceAll('-', '.')}.log`);

    let text = '';
    let truncated = false;
    try {
        const handle = await fs.promises.open(file, 'r');
        try {
            const { size } = await handle.stat();
            const length = Math.min(size, MAX_LOG_BYTES);
            const buffer = Buffer.alloc(length);
            await handle.read(buffer, 0, length, size - length);
            text = buffer.toString('utf8');
            truncated = length < size;
        } finally {
            await handle.close();
        }
    } catch (err) {
        if (err.code !== 'ENOENT') throw err;
    }

    let entries = text.split(/\r?\n/).filter(Boolean);
    if (truncated) entries.shift(); // the first line is most likely cut in half
    truncated = truncated || entries.length > lines;
    entries = entries.slice(-lines);
    return { target, date, lines: entries, truncated };
}

// What every router of ours starts with: the headers of an answer of the
// API, and the JSON body of the request
function prepare(router) {
    router.use((req, res, next) => {
        res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
        next();
    });
    router.use(express.json({ limit: '100kb' }));
    return router;
}

// ... and ends with: what is not found, and the errors, answered as freya-ns-api does
function finish(router) {
    const { logService } = require('./apiService');

    router.use((req, res) => {
        res.status(404).json({ error: 'Not found' });
    });

    // eslint-disable-next-line no-unused-vars
    router.use((err, req, res, next) => {
        const status = err.status || err.statusCode || 500;
        if (status >= 500) logService.addErrorLogErrorEntry(`${req.method} ${req.originalUrl} - `, err.stack || err);
        // an error marked expose was made for the client (503: the audit can not be written, nothing was changed)
        const hide = status >= 500 && !err.expose;
        res.status(status).json({ error: hide ? 'Internal server error' : err.message, details: hide ? undefined : err.details });
    });

    return router;
}

function createRouter() {
    const { authenticate, requireRole } = require('freya-ns-api/services/authService/authService');
    const { audited } = require('freya-ns-api/services/auditService/auditService');
    const HttpError = require('freya-ns-api/services/httpError');
    const { logService } = require('./apiService');

    const router = prepare(express.Router());
    const adminOnly = requireRole('admin');
    // every signed-in PERSON (AES-21 route inventory): the state of the service, and a lookup in DNS, which the name
    // server answers to anybody in the network anyway. An API token (AES-20) is refused on every route of Odin's own:
    // they are for the user interface (the admin routes refuse it by requireRole).
    const { interactive: signedIn } = require('freya-ns-api/services/authService/access');

    // What a client has to know before anybody is signed in
    router.get('/info', (req, res) => {
        res.json({
            name: config.serverName,
            company: config.companyName,
            version: config.version,
            build,
            authEnabled: config.authEnabled,
            // as the API reads them (AES-21): "user" is reader, and editor always changes
            ...(({ dnsWriteRoles, monitoringRoles, auditRoles }) => ({ dnsWriteRoles, monitoringRoles, auditRoles }))(require('freya-ns-api/config/config')),
            docsEnabled: config.docsEnabled,
            passwordReset: passwordResetService.isAvailable(),
        });
    });

    router.get('/status', authenticate, signedIn, (req, res) => {
        res.json(status());
    });

    // The clients that were refused most often: addresses of clients are personal data, so for the monitoring roles only
    router.get('/refused', authenticate, requireRole(...config.monitoringRoles), (req, res) => {
        res.json({ total: accessService.state().refused, clients: accessService.refusedClients() });
    });

    // The history of the queries, the memory and the cache, for the graphs of the dashboard
    router.get('/metrics', authenticate, signedIn, (req, res) => {
        const range = req.query.range === undefined ? '1h' : req.query.range;
        if (!statusService.RANGES.includes(range)) throw new HttpError(400, `range must be one of: ${statusService.RANGES.join(', ')}`);
        res.json(statusService.history(range));
    });

    router.get('/config', authenticate, adminOnly, (req, res) => {
        res.json({ ...config.describe(), restart: restartService.state() });
    });

    // body: { key: value } - null brings a setting back to its default
    router.patch('/config', authenticate, audited('settings.update', { kind: 'settings' }), adminOnly, (req, res) => {
        const changed = config.update(req.body);
        if (changed.length) logService.addSecurityLogInfoEntry('Settings changed by ', req.user.username, ': ', changed.join(', '));
        res.json({ changed, ...config.describe(), restart: restartService.state() });
    });

    // Restart now (AES-61): the settings that wait for a restart take effect. Only where a service manager starts the
    // server again; the DNS server does not answer for the few seconds of the restart.
    router.post('/restart', authenticate, audited('service.restart', { kind: 'service' }), adminOnly, (req, res) => {
        if (!restartService.available()) {
            throw new HttpError(409, 'This server can not restart itself: it does not run as a service of systemd or OpenRC. Restart it the way it was started.');
        }
        logService.addSecurityLogWarnEntry('Service restart requested by ', req.user.username);
        res.status(202).json({ restarting: true });
        // after the answer is sent and the audit event is written
        res.once('finish', () => {
            setTimeout(() => restartService.restart({ before: () => require('freya-ns-api/services/auditService/auditService').settled() }), 200);
        });
    });

    router.get('/lookup', authenticate, signedIn, async (req, res) => {
        res.json(await lookup(req.query));
    });

    // The DS record of a signed zone at its parent (AES-34/36): what the registrar has, against the keys of the zone
    // Per zone like the zone itself (review of AES-36): a zone the user may not read is answered as not found
    const { requireCan } = require('freya-ns-api/services/authService/access');
    router.get('/dnssec-parent', authenticate, signedIn, requireCan('zone.read', (req) => String(req.query.zoneId)), async (req, res) => {
        const zones = require('freya-ns-api/services/dnsService/zoneService');
        const dnssecService = require('freya-ns-api/services/dnsService/dnssecService');
        const zone = await zones.findZone(String(req.query.zoneId));
        const ours = (await dnssecService.keysOf(zone).catch(() => [])).map((key) => key.dsText);
        res.json(await require('../serverService/parentDsService').check(zone.name, ours));
    });

    router.post('/zones/reload', authenticate, audited('dns.zones.reload', { kind: 'dns' }), adminOnly, async (req, res) => {
        await zoneService.refresh();
        logService.addInfoLogBasicInfoEntry('DNS zones reloaded by ', req.user.username);
        res.json(status().zones);
    });

    router.post('/cache/clear', authenticate, audited('dns.cache.clear', { kind: 'dns' }), adminOnly, (req, res) => {
        const cleared = searchService.cacheSize();
        searchService.clearCache();
        logService.addInfoLogBasicInfoEntry('DNS cache cleared by ', req.user.username, ': ', cleared, ' entries');
        res.json({ cleared });
    });

    router.get('/logs', authenticate, adminOnly, async (req, res) => {
        res.json(await readLog(req.query));
    });

    ///--- E-mail

    router.get('/mail', authenticate, adminOnly, (req, res) => {
        res.json({ enabled: config.mailEnabled, configured: mailService.isConfigured(), recipients: config.mailAdmins });
    });

    // body: { to } - a mail to see that the settings work
    router.post('/mail/test', authenticate, audited('mail.test', { kind: 'mail' }), adminOnly, async (req, res) => {
        const to = typeof req.body?.to === 'string' ? req.body.to.trim() : '';
        if (!/^[^\s@]+@[^\s@]+$/.test(to)) throw new HttpError(400, 'Validation failed', { to: 'to must be an e-mail address' });
        try {
            await mailService.send({ to, subject: 'Test e-mail', text: `This is a test e-mail of ${config.serverName}, sent by ${req.user.username}. The e-mail settings work.` });
        } catch (err) {
            // The reason is for the admin who is trying the settings
            throw new HttpError(err.status || 502, err.message);
        }
        logService.addInfoLogBasicInfoEntry('Test e-mail sent to ', to, ' by ', req.user.username);
        res.json({ sent: true });
    });

    ///--- Lost passwords: for people who can not sign in, so without a token

    const attempts = new Map(); // address -> { count, since }
    const throttle = (req, res, next) => {
        const now = Date.now();
        const entry = attempts.get(req.ip);
        if (!entry || now - entry.since > 15 * 60 * 1000) attempts.set(req.ip, { count: 1, since: now });
        else if (++entry.count > 10) throw new HttpError(429, 'Too many attempts. Try again later.');
        if (attempts.size > 5000) attempts.clear();
        next();
    };

    // The account of a link is in the audit trail only, never in the answer: that is the same for every address
    const auditAccount = (res, user) => {
        if (user) res.locals.auditTarget = { kind: 'user', id: user._id ?? user.id, name: user.username };
    };

    router.post('/password-reset/request', throttle, audited('password.reset.request', { kind: 'user' }), async (req, res) => {
        auditAccount(res, await passwordResetService.request(req.body?.email));
        res.json({ sent: true }); // the same for every address
    });

    // The token is in the body, not in the address: a proxy in front of the server logs the addresses (AES-23)
    router.post('/password-reset/check', throttle, async (req, res) => {
        res.json({ valid: await passwordResetService.check(req.body?.token) });
    });

    router.post('/password-reset/confirm', throttle, audited('password.reset', { kind: 'user' }), async (req, res) => {
        auditAccount(res, await passwordResetService.reset(req.body?.token, req.body?.password));
        res.json({ changed: true });
    });

    ///--- Synchronization

    router.get('/sync', authenticate, adminOnly, (req, res) => {
        res.json(syncService.state());
    });

    router.post('/sync/run', authenticate, audited('sync.run', { kind: 'sync' }), adminOnly, async (req, res) => {
        if (!config.syncEnabled) throw new HttpError(409, 'The synchronization is switched off in the settings');
        try {
            await syncService.run('manual');
        } catch (err) {
            if (!err.status) throw new HttpError(502, err.message);
            throw err;
        }
        logService.addInfoLogBasicInfoEntry('Synchronization started by ', req.user.username);
        res.json(syncService.state());
    });

    ///--- Plugins

    router.get('/plugins', authenticate, adminOnly, (req, res) => {
        res.json({ folder: config.pluginsFolder, plugins: pluginService.discover() });
    });

    // The pages of the plugins that the signed in user may open
    router.get('/plugins/menu', authenticate, signedIn, (req, res) => {
        res.json(pluginService.menu(req.user.role));
    });

    return finish(router);
}

module.exports = { createRouter, prepare, finish };
