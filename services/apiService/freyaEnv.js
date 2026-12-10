// The settings of freya-ns-api, derived from ours (see apiService.js). Required before anything of freya-ns-api:
// that package reads its FREYA_* variables when it is first loaded. A FREYA_* variable that is set already wins.
// Also used by the scripts of scripts/, which reach the database of Odin through freya-ns-api.
const fs = require('fs');
const path = require('path');
const config = require('../../config/config');

const ROOT = path.resolve(__dirname, '../..');

// The files of the certificate are kept in this project, not in the package of
// freya-ns-api, which is replaced when it is updated.
const ownFile = (file) => path.resolve(ROOT, file);

// Before 2.3.0 the key and the certificate were the ones in the folder of
// freya-ns-api. They are still used when nothing was put in our own folder.
function certificateFile(file, legacy) {
    const own = ownFile(file);
    if (fs.existsSync(own)) return own;
    try {
        const old = path.resolve(path.dirname(require.resolve('freya-ns-api/package.json')), legacy);
        if (fs.existsSync(old)) return old;
    } catch {
        // The package is always there; our own file is the answer otherwise
    }
    return own;
}

const FREYA_ENV = {
    FREYA_SERVER_NAME: config.serverName,
    FREYA_COMPANY_NAME: config.companyName,
    FREYA_SECRET: config.secret,
    FREYA_DNSSEC_KEY: config.dnssecKey,
    FREYA_TYPE: config.type,
    FREYA_HTTP_ENABLED: config.httpEnabled,
    FREYA_HTTP_PORT: config.httpServerPort,
    // The manager is used from other machines: every address, as before (freya alone listens on 127.0.0.1 only, AES-103)
    FREYA_HTTP_ADDRESS: '*',
    FREYA_HTTPS_ENABLED: config.httpsEnabled,
    FREYA_HTTPS_PORT: config.httpsServerPort,
    FREYA_HTTPS_CERT_SOURCE: config.httpsCertSource,
    FREYA_HTTPS_DOMAINS: config.httpsDomains,
    FREYA_HTTPS_KEY: certificateFile(config.httpsKeyFile, 'sslcert/server.key'),
    FREYA_HTTPS_CERT: certificateFile(config.httpsCertFile, 'sslcert/server.crt'),
    FREYA_HTTPS_KEY_PASSPHRASE: config.httpsKeyPassphrase,
    FREYA_ACME_EMAIL: config.acmeEmail,
    FREYA_ACME_DIRECTORY: config.acmeDirectory,
    FREYA_ACME_HTTP_PORT: config.acmeHttpPort,
    FREYA_ACME_FOLDER: ownFile(config.acmeFolder),
    FREYA_ACME_CHALLENGE: config.acmeChallenge,
    FREYA_ACME_DNS_PROVIDER: config.acmeDnsProvider,
    FREYA_ACME_DNS_WAIT: config.acmeDnsWait,
    FREYA_ACME_DNS_SETTLE: config.acmeDnsSettle,
    FREYA_ACMEDNS_ZONE: config.acmeDnsZone,
    FREYA_ACMEDNS_ALLOW_HTTP: config.acmeDnsAllowHttp,
    FREYA_DYNDNS_ENABLED: config.dynDnsEnabled,
    FREYA_ACME_DELEGATION_ZONE: config.acmeDelegationZone,
    FREYA_ACME_CLOUDFLARE_TOKEN: config.acmeCloudflareToken,
    FREYA_ACME_CLOUDFLARE_TOKEN_FILE: config.acmeCloudflareTokenFile,
    FREYA_ACME_CLOUDFLARE_ZONE_ID: config.acmeCloudflareZoneId,
    FREYA_ACME_RFC2136_SERVER: config.acmeRfc2136Server,
    FREYA_ACME_RFC2136_ZONE: config.acmeRfc2136Zone,
    FREYA_ACME_RFC2136_KEY_NAME: config.acmeRfc2136KeyName,
    FREYA_ACME_RFC2136_KEY_ALGORITHM: config.acmeRfc2136KeyAlgorithm,
    FREYA_ACME_RFC2136_KEY_SECRET: config.acmeRfc2136KeySecret,
    FREYA_ACME_RFC2136_KEY_FILE: config.acmeRfc2136KeyFile,
    FREYA_ACME_HOOK: config.acmeHook,
    FREYA_ACME_HOOK_TIMEOUT: config.acmeHookTimeout,
    FREYA_AUTH_ENABLED: config.authEnabled,
    FREYA_TRUSTED_PROXIES: (config.trustedProxies ?? []).join(','),
    // the browser's session cookie (AES-17) and the origin its changes must come from
    FREYA_SESSION_COOKIE: 'odin_session',
    // two-factor sign-in (AES-19); its key FREYA_TOTP_KEY only ever comes from the environment
    FREYA_TOTP_REQUIRED_FOR_ADMINS: config.totpRequiredForAdmins,
    FREYA_PUBLIC_ORIGIN: config.publicOrigin,
    FREYA_DNS_WRITE_ROLES: config.dnsWriteRoles,
    FREYA_MONITORING_ROLES: config.monitoringRoles,
    FREYA_AUDIT_RETENTION_DAYS: config.auditRetentionDays,
    FREYA_AUDIT_ROLES: config.auditRoles,
    FREYA_QUERY_LOG_RETENTION_DAYS: config.queryLogRetentionDays,
    FREYA_METRICS_RETENTION_DAYS: config.metricsRetentionDays,
    FREYA_DOCS_ENABLED: config.docsEnabled,
    // The lists are downloaded by our own block service, every nsBlocklistRefresh hours
    FREYA_BLOCKLIST_REFRESH_CRON: '',
    // Networks of our own that may serve block lists (the download refuses non-public addresses); an address alone is a /32 or /128
    FREYA_BLOCKLIST_ALLOW_NETWORKS: (config.nsBlocklistAllowNetworks ?? [])
        .map((entry) => (String(entry).includes('/') ? entry : `${entry}/${String(entry).includes(':') ? 128 : 32}`))
        .join(','),
    FREYA_DB_ADDRESS: config.modelServerAddress,
    FREYA_DB_PORT: config.modelServerPort,
    FREYA_DB_USER: config.modelServerUser,
    FREYA_DB_PWD: config.modelServerPwd,
    FREYA_DB_NAME: config.modelServerDataBase,
    FREYA_LOGGING_ENABLED: config.logingEnabled,
    FREYA_LOG_FOLDER: config.basicLogFolder,
};

for (const [name, value] of Object.entries(FREYA_ENV)) {
    if (process.env[name] === undefined) process.env[name] = String(value);
}

module.exports = { FREYA_ENV };
