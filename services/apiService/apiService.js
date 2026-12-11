// The management API, the logging and the database connection of this server
// are the ones of freya-ns-api. That package reads its settings from FREYA_*
// environment variables when it is first loaded, so they are derived from our
// own config (freyaEnv.js), before anything of it is required. A FREYA_*
// variable that is already set wins.
const config = require('../../config/config');
require('./freyaEnv');

const logService = require('freya-ns-api/services/logService/logService');

let httpServer = null;
let modelService = null;
let schedules = [];

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
// A request below these that is not a read may have changed what the DNS server answers
const DNS_PATHS = ['/api/zones', '/api/records', '/api/blocking', '/api/backup/import'];

// Connects to the database of the API, which also holds the zones, the records
// and the blocking the DNS server answers from. Mongoose is only loaded when it is needed.
async function connectDb() {
    if (modelService) return;
    const manager = require('freya-ns-api/model/mongoDB/manager');
    const connection = await manager.connectToDB();
    modelService = manager;

    // What an earlier release kept in its own form
    for (const moved of await require('./migration').migrate(connection)) {
        console.log('Carried over from the release before: %s', moved);
        logService.addInfoLogBasicInfoEntry('Carried over from the release before: ', moved);
    }
}

// The DNS-01 challenge of Let's Encrypt (freya-ns-api 2.4.0 and later): the TXT record is written into one of our zones,
// so this process has to read the zones at once, and can ask its own name server whether the record is answered.
// An older freya-ns-api has no such provider: nothing to do then.
function configureDnsChallenge(onDnsChange) {
    let providers;
    try {
        providers = require('freya-ns-api/services/certificateService/dnsProviders');
    } catch (err) {
        if (err.code !== 'MODULE_NOT_FOUND') throw err;
        return;
    }
    const wildcard = ['0.0.0.0', '::'].includes(config.serverIPAddress);
    providers.configureZones({
        onChange: () => onDnsChange?.(),
        resolver: { address: wildcard ? '127.0.0.1' : config.serverIPAddress, port: config.nsServerPort },
    });
}

// Connects to the database and starts the HTTP(S) server of the API, which
// serves the user interface as well.
// Express is only loaded when the API is actually started.
// onDnsChange is called after every request that may have changed a zone, a record or the blocking.
async function startApi({ onDnsChange } = {}) {
    if (config.type !== 'DEV' && !config.secretIsPrivate) {
        throw new Error('Set ODIN_SECRET to a private value before running outside of DEV.');
    }

    if (!config.secretIsPrivate) {
        logService.addInfoLogBasicInfoEntry('ODIN_SECRET is not set - ', 'login tokens are signed with a random key: everybody signs in again after a restart');
    }

    await connectDb();
    const userService = require('freya-ns-api/services/userService/userService');
    const serverService = require('freya-ns-api/services/serverService/serverService');
    const { createApp } = require('freya-ns-api/app');

    // As freya's own start (AES-21): "user" becomes reader, the users of an older version keep their zone access,
    // and the last-admin guard counts the admins. Without it, an upgraded server's admins act as readers.
    await userService.prepareRoles();
    await userService.ensureDefaultAdmin();
    // two-factor sign-in: the key is checked before the first sign-in (AES-19)
    await require('freya-ns-api/services/totpService/totpService').prepare();
    configureDnsChallenge(onDnsChange);
    // Our own routes and the user interface come first; everything else,
    // also what is not found, is answered by the application of freya-ns-api.
    const express = require('express');
    const app = express();
    app.disable('x-powered-by');
    // X-Forwarded-For only from the proxies of the settings (AES-18): our own throttles count req.ip too
    if (config.trustedProxies?.length) app.set('trust proxy', config.trustedProxies);
    // health and readiness for a load balancer or a monitor, without signing in (AES-57)
    app.get('/health', require('../serverService/healthService').handler(config));
    app.use('/api/service', require('./serviceRoutes').createRouter());
    app.use('/api/plugins', require('../pluginService/pluginService').createRouter());
    app.use('/plugins', require('../pluginService/pluginService').createStatic());
    if (config.uiEnabled) app.use(require('../uiService/uiService').createUi());
    app.use(createApp());

    httpServer = await serverService.startServer((req, res) => {
        // a dynamic DNS update (AES-38) is a GET that changes a zone
        if (onDnsChange && ((!READ_METHODS.has(req.method) && DNS_PATHS.some((prefix) => req.url.startsWith(prefix))) || req.url.startsWith('/nic/update'))) {
            res.once('finish', onDnsChange);
        }
        app(req, res);
    });

    // What freya-ns-api does by the clock: the monitoring data that is too old
    // is deleted, and the certificate of HTTPS is renewed
    schedules = [
        require('freya-ns-api/services/blockingService/blockListService').startSchedule(),
        require('freya-ns-api/services/monitoringService/monitoringService').startSchedule(),
        require('freya-ns-api/services/certificateService/certificateService').startSchedule(),
        // marks the changes that the server stopped in the middle of as unknown (AES-22)
        require('freya-ns-api/services/auditService/auditService').startSchedule(),
        // switches records on and off at their planned times (AES-42)
        require('freya-ns-api/services/recordScheduleService/recordScheduleService').startSchedule(),
        // the health checks (AES-43): nothing runs until an admin switches them on; an older freya-ns-api has none
        healthChecks()?.startSchedule(),
    ].filter(Boolean);
    return httpServer;
}

function healthChecks() {
    try {
        return require('freya-ns-api/services/healthCheckService/healthCheckService');
    } catch {
        return null; // freya-ns-api before 2.20.0
    }
}

async function stopApi() {
    await Promise.all(schedules.map((schedule) => schedule.stop()));
    schedules = [];
    if (httpServer) {
        await require('freya-ns-api/services/serverService/serverService').stopServer(httpServer);
        httpServer = null;
    }
    if (modelService) {
        await modelService.disconnectFromDB();
        modelService = null;
    }
}

// The status of the certificate of HTTPS (null while the API is not running)
function certificateStatus() {
    if (!httpServer) return null;
    return require('freya-ns-api/services/certificateService/certificateService').status();
}

module.exports = { logService, connectDb, startApi, stopApi, certificateStatus };
