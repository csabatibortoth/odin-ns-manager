/* Odin NS Manager Server */

const named = require('njord-ns-server');
const config = require('./config/config');
const { logService, connectDb, startApi, stopApi } = require('./services/apiService/apiService');
const blockService = require('./services/serverService/blockService');
const queryLogService = require('./services/serverService/queryLogService');
const searchService = require('./services/serverService/searchService');
const statusService = require('./services/serverService/statusService');
const zoneService = require('./services/serverService/zoneService');
const syncService = require('./services/serverService/syncService');
const certificateWatch = require('./services/serverService/certificateWatch');
const accessService = require('./services/serverService/accessService');
const transferService = require('./services/serverService/transferService');
const notifyService = require('./services/serverService/notifyService');
const secondaryService = require('./services/serverService/secondaryService');
const rateLimitService = require('./services/serverService/rateLimitService');
const healthService = require('./services/serverService/healthService');
const pluginService = require('./services/pluginService/pluginService');

// The limits of DNS over TCP (AES-30): seconds and KiB of the settings, in the milliseconds and bytes of njord
const nameServer = named.createServer({
    name: config.serverName,
    tcpMaxConnections: config.nsTcpMaxConnections,
    tcpMaxPerClient: config.nsTcpMaxPerClient,
    tcpIdleTimeout: config.nsTcpIdleTimeout * 1000,
    tcpMessageTimeout: config.nsTcpMessageTimeout * 1000,
    tcpLifetime: config.nsTcpLifetime * 1000,
    tcpMaxQueries: config.nsTcpMaxQueries,
    tcpMaxBuffered: config.nsTcpMaxBufferedKb * 1024,
});
statusService.setServerStats(() => nameServer.stats());

function listen(method, transport) {
    return new Promise((resolve, reject) => {
        nameServer.once('error', reject);
        nameServer[method](config.nsServerPort, config.serverIPAddress, () => {
            nameServer.off('error', reject);
            console.log(`DNS server started on ${config.serverIPAddress} port ${config.nsServerPort} (${transport})`);
            healthService.setListening(transport, true);
            resolve();
        });
    });
}

// The clients that the rate limit leaves alone: this machine, and (when switched on) the clients that may use the resolver
const exemptFromLimit = (address) => accessService.isOwn(address) || (config.nsRateLimitTrustResolvers && accessService.mayRecurse(address));

// Sends the answer, after the rate limit: nothing at all for a limited one, a short "ask again over TCP" for every n-th,
// and the same short answer for an answer that does not fit in a UDP packet. kind: 'answer', 'nxdomain' or 'refused'.
// kind null: no rate limit for this answer (forwarded and blocked ones: only the clients of the resolver list get them),
// only the size of the packet is checked. Returns 'limited' when the answer was dropped or cut short by the limit.
function sendLimited(query, kind) {
    const questionPacket = query._raw?.buf; // query.encode() below replaces it by the answer
    const verdict = kind === null ? 'send' : rateLimitService.decide({ config, exempt: exemptFromLimit }, {
        address: query._client?.address, transport: query.transport(), kind, name: query.name(), type: query.type(), zone: zoneService.zoneOf(query.name()),
    });
    if (verdict === 'drop') return 'limited';
    if (verdict === 'slip') {
        rateLimitService.truncate(query);
        nameServer.send(query);
        return 'limited';
    }
    if (query.transport() === 'udp') {
        query.encode();
        // a signed answer gets its TSIG record after this: its room counts. One that does not fit is sent with TC,
        // only the question and the TSIG (RFC 8945 5.3)
        if (query._raw.len + (query._signer?.reserve ?? 0) > rateLimitService.udpLimit(questionPacket)) {
            rateLimitService.truncate(query);
            rateLimitService.noteTruncated();
        }
    }
    nameServer.send(query);
    return null;
}

nameServer.on('query', async (query) => {
    if (config.type === 'DEV') console.log('DNS Query: (%s) %s', query.type(), query.name());

    const started = performance.now();
    try {
        // A signed message (TSIG) is checked first, whatever its opcode: one whose signature fails gets NOTAUTH, and
        // the answer to a good one is signed (RFC 8945 5.2)
        if (transferService.authenticate(query)) {
            statusService.countQuery(sendLimited(query, 'refused') ?? 'refused', performance.now() - started);
            return;
        }
        // A NOTIFY (RFC 1996) from the primary of a secondary zone: answered, and the zone is asked for at once.
        // From anybody else, or for another zone: REFUSED
        if (query._flags.opcode === 4) {
            // signed with the key of the primary when one is set (checked by authenticate above)
            const ours = query.type() === 'SOA' && secondaryService.notified(query.name(), query._client?.address, query._tsig?.key?.name ?? null);
            if (ours) query._flags.aa = true;
            else query.setError('erefuse');
            statusService.countQuery(sendLimited(query, ours ? null : 'refused') ?? (ours ? 'zones' : 'refused'));
            return;
        }
        // Only questions (opcode QUERY) and NOTIFY are answered: UPDATE and the others are not implemented here
        if (query._flags.opcode !== 0) {
            query.setError('enotimp');
            statusService.countQuery(sendLimited(query, 'refused') ?? 'refused');
            return;
        }
        // A zone transfer (AXFR, IXFR): only to the secondaries of the list, over TCP, and with the TSIG key when one
        // is set. Never forwarded, and not written to the query log (the security log has each one).
        const transfer = transferService.answer(query);
        if (transfer) {
            const limited = sendLimited(query, transfer === 'refused' ? 'refused' : null);
            statusService.countQuery(limited ?? (transfer === 'refused' ? 'refused' : 'zones'), performance.now() - started);
            return;
        }
        // Our own zones and standalone records first, then the blocking;
        // every other name is looked up at the upstream
        // A client outside the recursion list gets an alias of ours that leads out of our zones as it is, with no lookup at the upstream
        const mayRecurse = accessService.mayRecurse(query._client?.address);
        let answered = await zoneService.resolve(query, mayRecurse);
        // RA: recursion is available to this client (RFC 1035 4.1.1); not to the ones outside the recursion list
        if (answered && !mayRecurse) query._flags.ra = false;
        // Not one of our names: that is a recursive question, and only the clients of the list may ask it
        // (otherwise this server is an open resolver). REFUSED, and nothing is written to the query log: anybody
        // on the internet can send these.
        if (!answered && !mayRecurse) {
            query.setError('erefuse');
            accessService.noteRefused(query._client?.address);
            statusService.countQuery(sendLimited(query, 'refused') ?? 'refused');
            return;
        }
        if (!answered && blockService.resolve(query)) answered = 'blocked';
        if (!answered && (await searchService.resolve(query)) === 'blocked') answered = 'blocked'; // an alias of a blocked name
        const own = answered === 'zones' || answered === 'records';
        const limited = sendLimited(query, own ? (query._flags.rcode === 3 ? 'nxdomain' : 'answer') : null);
        const ms = performance.now() - started;
        statusService.countQuery(limited ?? (answered || 'forwarded'), ms);
        // A limited answer is not written to the query log: a flood from the internet must not fill the database
        if (limited) return;
        queryLogService.note(query, { blocked: answered === 'blocked', ms });
    } catch (err) {
        statusService.countQuery('failed');
        queryLogService.note(query, { failed: true });
        logService.addErrorLogErrorEntry(`DNS Query failed: (${query.type()}) ${query.name()} - `, err.stack || err);
    }
});

// GET /health says so when the name server stops listening (AES-57)
nameServer.on('close', () => {
    healthService.setListening('udp', false);
    healthService.setListening('tcp', false);
});

nameServer.on('clientError', (err) => {
    logService.addErrorLogErrorEntry('DNS client error: ', err.message || err);
});

nameServer.on('uncaughtException', (err) => {
    logService.addErrorLogErrorEntry('DNS server error: ', err.stack || err);
});

async function main() {
    await listen('listen', 'udp');
    if (config.nsTcpEnabled) await listen('listenTcp', 'tcp');

    // From here on an error of a socket is logged instead of stopping the start
    nameServer.on('error', (err) => {
        console.error('DNS server error:', err.message);
        logService.addErrorLogErrorEntry('DNS server error: ', err.stack || err);
    });

    console.log('Unknown names are looked up at %s', searchService.upstreamServers().join(', '));
    for (let target = 0; target < 3; target++) logService.addLogEntry(target, 0, 'Server Started! - ', config.version);

    // The history of the dashboard
    statusService.start(() => ({ memory: process.memoryUsage().rss, cache: searchService.cacheSize() }));

    // The DNS server keeps running, as a forwarder, when the database can not
    // be reached or the management API can not start
    let dbConnected = false;
    try {
        await connectDb();
        dbConnected = true;
    } catch (err) {
        console.error('Database is not reachable, no zones are served and the management API is not started:', err.message);
        logService.addErrorLogErrorEntry('Database connection failed: ', err.stack || err);
    }

    if (dbConnected && config.nsZonesEnabled) {
        // A zone with a new serial (and every zone after the start) is announced to its secondaries (NOTIFY)
        zoneService.onSerialChange((names) => {
            notifyService.notify(names, (name) => zoneService.transferZone(name)?.soa).catch(() => {});
        });
        console.log('Serving %d zone(s) from the database', await zoneService.start());
        // The copies of the zones of a primary (Odin as a DNS secondary)
        await secondaryService.start({ applied: () => zoneService.refresh() });
    }

    if (dbConnected) {
        console.log('Blocking %d name(s) of the block lists', await blockService.start());
        queryLogService.start();
    }

    if (dbConnected && config.apiEnabled) {
        try {
            await startApi({
                onDnsChange: () => {
                    zoneService.refresh();
                    blockService.sync();
                    pluginService.emit('dnsChange');
                },
            });
            if (config.uiEnabled) console.log('User interface is at the address above');
            const running = await pluginService.start();
            if (config.pluginsEnabled.length) console.log('%d of %d plugin(s) are running', running, config.pluginsEnabled.length);
            // A mail when the certificate of HTTPS can not be renewed, or is about to expire
            certificateWatch.start();
            // A secondary copies what the primary has; the DNS server picks it up like any other change
            syncService.start((result) => {
                zoneService.refresh();
                blockService.sync();
                pluginService.emit('sync', result);
            });
        } catch (err) {
            console.error('Management API failed to start:', err.message);
            logService.addErrorLogErrorEntry('Management API failed to start: ', err.stack || err);
        }
    }

    let stopping = false;
    const shutDown = async (signal) => {
        if (stopping) return;
        stopping = true;
        logService.addInfoLogBasicInfoEntry('Server stopping - ', signal);
        nameServer.close();
        zoneService.stop();
        notifyService.stop();
        secondaryService.stop();
        blockService.stop();
        statusService.stop();
        syncService.stop();
        certificateWatch.stop();
        await pluginService.stop().catch(() => {});
        await queryLogService.stop().catch(() => {});
        await stopApi().catch(() => {});
        process.exit(0);
    };
    process.on('SIGINT', shutDown);
    process.on('SIGTERM', shutDown);
    // "Restart now" of the Settings page stops the same way; the service manager starts it again (AES-61)
    require('./services/serverService/restartService').setShutDown(shutDown);
}

main().catch((err) => {
    console.error('Server failed to start:', err.message);
    logService.addErrorLogErrorEntry('Server failed to start: ', err.stack || err);
    // Give the file logger a moment to flush before exiting.
    setTimeout(() => process.exit(1), 500);
});
