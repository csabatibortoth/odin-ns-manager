// The settings of the server. The value of a setting is, in this order:
//
//   1. its environment variable, so secrets do not have to live in a file;
//   2. what is saved in the settings file, by the admins in the user interface;
//   3. its default below.
//
// The module exports the values the server runs with: config.nsServerPort.
// A setting that is marked `live` changes at once when it is saved; the others
// are saved, and take effect at the next start of the server.
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { Resolver } = require('dns');
const cidr = require('../services/serverService/cidr');
// required late: notifyService reads this file
const notifyTarget = (entry) => require('../services/serverService/notifyService').parseTarget(entry);

// The log folder when nothing is set (the installers set one): a Windows path only on Windows. Elsewhere that text was taken as a
// folder name relative to freya-ns-api, and the logs ended up in node_modules (AES-86).
const DEFAULT_LOG_FOLDER = process.platform === 'win32' ? 'C:\\Temp\\Odin\\Logs' : path.join(os.tmpdir(), 'odin-ns-manager', 'logs');

const env = process.env;
const SETTINGS_FILE = path.resolve(__dirname, '..', env.ODIN_SETTINGS_FILE || 'config/settings.json');

// AES-21: admin, editor, reader. "user", the role of older versions, is still accepted: it is read as reader.
const ROLES = ['admin', 'editor', 'reader'];
const rolesCheck = (value) => (value.length > 0 && value.every((role) => [...ROLES, 'user'].includes(role))) || `must be one or more of: ${ROLES.join(', ')}`;
const HOST_NAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]([a-z0-9-]{0,61}[a-z0-9])?$/i;
const BASE_URL = /^https?:\/\/[^\s/]+\/?$/i;
const TRUE_WORDS =['1', 'true', 'yes', 'on'];

const isUpstream = (value) => {
    try {
        new Resolver().setServers([value]);
        return true;
    } catch {
        return false;
    }
};

// type: string | int | bool | list; a string with `options` is one of them. `editable: false` keeps a setting out of
// the user interface; `secret` keeps its value out of it as well.
const SETTINGS = [
    { group: 'General', key: 'serverName', env: 'ODIN_SERVER_NAME', type: 'string', fallback: 'odin-ns-manager-1', label: 'Server name', live: true, max: 64 },
    { group: 'General', key: 'companyName', env: 'ODIN_COMPANY_NAME', type: 'string', fallback: 'YourCompany', label: 'Company name', live: true, max: 64 },
    {
        group: 'General', key: 'type', env: 'ODIN_TYPE', type: 'string', fallback: 'DEV', label: 'Environment type', max: 16,
        hint: 'Queries are printed to the console in DEV. Anything else needs a private ODIN_SECRET.',
        check: (value) => /^[A-Za-z0-9_-]+$/.test(value) || 'letters, digits, "_" and "-" only',
    },
    { group: 'General', key: 'secret', env: 'ODIN_SECRET', type: 'string', fallback: '', label: 'Token signing key', editable: false, secret: true },
    { group: 'General', key: 'logingEnabled', env: 'ODIN_LOGGING_ENABLED', type: 'bool', fallback: true, label: 'File logging' },
    { group: 'General', key: 'basicLogFolder', env: 'ODIN_LOG_FOLDER', type: 'string', fallback: DEFAULT_LOG_FOLDER, label: 'Log folder', max: 260 },

    {
        group: 'DNS server', key: 'serverIPAddress', env: 'ODIN_NS_ADDRESS', type: 'string', fallback: '127.0.0.1', label: 'Listen address',
        hint: '0.0.0.0 for every IPv4 address of this machine.',
        check: (value) => net.isIP(value) !== 0 || 'must be an IP address',
    },
    { group: 'DNS server', key: 'nsServerPort', env: 'ODIN_NS_PORT', type: 'int', fallback: 53, label: 'Port', min: 1, max: 65535 },
    { group: 'DNS server', key: 'nsTcpEnabled', env: 'ODIN_NS_TCP_ENABLED', type: 'bool', fallback: true, label: 'Listen on TCP next to UDP' },
    // The limits of DNS over TCP (AES-30, njord-ns-server 2.2): 0 switches one off
    {
        group: 'DNS over TCP', key: 'nsTcpMaxConnections', env: 'ODIN_NS_TCP_MAX_CONNECTIONS', type: 'int', fallback: 256, min: 0, max: 65535,
        label: 'Open TCP connections in all',
        hint: 'A new connection over it is closed at once; the open ones are kept, so a flood of new connections can not push out the clients already served. 0: no limit.',
    },
    {
        group: 'DNS over TCP', key: 'nsTcpMaxPerClient', env: 'ODIN_NS_TCP_MAX_PER_CLIENT', type: 'int', fallback: 16, min: 0, max: 65535,
        label: 'Open TCP connections of one client',
        hint: 'A client is an IPv4 address or an IPv6 /64; this machine (loopback) is not limited. Many users behind one NAT address count as one client. 0: no limit.',
    },
    {
        group: 'DNS over TCP', key: 'nsTcpIdleTimeout', env: 'ODIN_NS_TCP_IDLE_TIMEOUT', type: 'int', fallback: 10, min: 0, max: 3600,
        label: 'Close a connection idle for (seconds)',
        hint: 'Counted from the last complete question, once every answer was sent. 0: never.',
    },
    {
        group: 'DNS over TCP', key: 'nsTcpMessageTimeout', env: 'ODIN_NS_TCP_MESSAGE_TIMEOUT', type: 'int', fallback: 5, min: 0, max: 120,
        label: 'A question must arrive whole within (seconds)',
        hint: 'From its first byte. A client that sends a byte now and then to hold a connection (slowloris) is closed. 0: no limit.',
    },
    {
        group: 'DNS over TCP', key: 'nsTcpLifetime', env: 'ODIN_NS_TCP_LIFETIME', type: 'int', fallback: 120, min: 0, max: 86400,
        label: 'Longest life of a connection (seconds)',
        hint: 'Then the questions already read are answered and the connection ends; the client opens a new one. 0: no limit.',
    },
    {
        group: 'DNS over TCP', key: 'nsTcpMaxQueries', env: 'ODIN_NS_TCP_MAX_QUERIES', type: 'int', fallback: 1000, min: 0, max: 1000000,
        label: 'Questions on one connection', hint: 'Then the same as at the end of its life. 0: no limit.',
    },
    {
        group: 'DNS over TCP', key: 'nsTcpMaxBufferedKb', env: 'ODIN_NS_TCP_MAX_BUFFERED_KB', type: 'int', fallback: 256, min: 0, max: 65536,
        label: 'Answers waiting for a client that does not read them (KiB)', hint: 'Past it the connection is closed. 0: no limit.',
    },
    {
        group: 'DNS server', key: 'nsZonesEnabled', env: 'ODIN_NS_ZONES_ENABLED', type: 'bool', fallback: true,
        label: 'Answer the zones and records of the database',
    },
    {
        group: 'DNS server', key: 'nsZoneRefresh', env: 'ODIN_NS_ZONE_REFRESH', type: 'int', fallback: 10, label: 'Check the database every (seconds)',
        live: true, min: 1, max: 3600,
    },

    {
        group: 'Rate limiting', key: 'nsRateLimitEnabled', env: 'ODIN_NS_RATE_LIMIT_ENABLED', type: 'bool', fallback: true, live: true,
        label: 'Limit the answers to one client network',
        hint: 'Protects others from this server: an attacker can send questions with a forged sender address, and the answers would go to the victim. Identical answers (UDP) to one client network are limited per second; see the settings below. TCP is never limited.',
    },
    {
        group: 'Rate limiting', key: 'nsRateLimitPerSecond', env: 'ODIN_NS_RATE_LIMIT_PER_SECOND', type: 'int', fallback: 20, live: true, min: 1, max: 1000,
        label: 'Identical answers per second to one client network',
        hint: 'A client network is a /24 (IPv4) or a /56 (IPv6). Counted per name and type for answers, per zone for "no such name", per network for REFUSED.',
    },
    {
        group: 'Rate limiting', key: 'nsRateLimitSlip', env: 'ODIN_NS_RATE_LIMIT_SLIP', type: 'int', fallback: 2, live: true, min: 0, max: 10,
        label: 'Slip: every n-th limited answer is sent as a short "ask again over TCP"',
        hint: 'A real client that is limited retries over TCP; the victim of a forged question gets little. 1 answers every limited question that way, 0 never.',
    },
    {
        group: 'Rate limiting', key: 'nsRateLimitTrustResolvers', env: 'ODIN_NS_RATE_LIMIT_TRUST_RESOLVERS', type: 'bool', fallback: true, live: true,
        label: 'Do not limit the clients that may use this server as a resolver',
        hint: 'The networks of the resolver list (private networks by default) are yours: many of them ask the same name at once. Switch off to limit them too.',
    },
    {
        group: 'Forwarding', key: 'nsRecursionAllowed', env: 'ODIN_NS_RECURSION_ALLOWED', type: 'list', label: 'Clients that may use this server as a resolver', live: true,
        fallback: ['127.0.0.0/8', '10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '100.64.0.0/10', '169.254.0.0/16', '::1/128', 'fc00::/7', 'fe80::/10'],
        hint: 'CIDR ranges or addresses, comma separated. Names that are not in one of your own zones are answered only to these clients; everybody else gets REFUSED. ' +
            'Your own zones are answered for anybody. The default is this machine and the private networks. ' +
            'To run a public resolver on purpose, add 0.0.0.0/0 and ::/0: that makes the server usable for attacks on others.',
        check: (value) => value.every((entry) => cidr.parseEntry(entry)) || 'must be addresses or ranges like 192.168.0.0/16 or 2001:db8::/32',
    },
    {
        group: 'Zone transfers', key: 'nsTransferAllowed', env: 'ODIN_NS_TRANSFER_ALLOWED', type: 'list', fallback: [], label: 'Secondary name servers that may copy the zones (AXFR)', live: true,
        hint: 'Addresses or CIDR ranges, comma separated. Empty (the default): no zone is given to anybody. A transfer is only answered over TCP, ' +
            'and only for the name of a zone itself. Each transfer is written to the security log.',
        check: (value) => value.every((entry) => cidr.parseEntry(entry)) || 'must be addresses or ranges like 192.0.2.53 or 2001:db8::/32',
    },
    {
        group: 'Zone transfers', key: 'nsNotifyTargets', env: 'ODIN_NS_NOTIFY', type: 'list', fallback: [], label: 'Secondary name servers to tell about changes (NOTIFY)', live: true,
        hint: 'Addresses, with :port when it is not 53 ([2001:db8::1]:5353 for IPv6), comma separated. When a zone changes they are told at once and copy it (IXFR), ' +
            'instead of at their next refresh. They must be in the list above too.',
        check: (value) => value.every((entry) => notifyTarget(entry)) || 'must be addresses, or address:port like 192.0.2.53:5353 or [2001:db8::53]:5353',
    },
    {
        group: 'Zone transfers', key: 'nsTransferKeyName', env: 'ODIN_NS_TRANSFER_KEY_NAME', type: 'string', fallback: '', label: 'TSIG key name of the secondaries', live: true, empty: true, max: 200,
        hint: 'Set with the secret: then a transfer is also refused unless the secondary signs it with this key (RFC 8945). The name in the key "..." statement of the secondary.',
        check: (value) => !value || /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(value) || 'letters, digits, dots, - and _ only',
    },
    {
        group: 'Zone transfers', key: 'nsTransferKeyAlgorithm', env: 'ODIN_NS_TRANSFER_KEY_ALGORITHM', type: 'string', fallback: 'hmac-sha256', label: 'TSIG algorithm', live: true,
        options: [
            { value: 'hmac-sha256', text: 'hmac-sha256' },
            { value: 'hmac-sha384', text: 'hmac-sha384' },
            { value: 'hmac-sha512', text: 'hmac-sha512' },
        ],
        hint: 'MD5 and SHA-1 keys are refused.',
    },
    {
        group: 'Zone transfers', key: 'nsTransferKeySecret', env: 'ODIN_NS_TRANSFER_KEY_SECRET', type: 'string', fallback: '', label: 'TSIG key secret', live: true, empty: true, secret: true, max: 1024,
        hint: 'The base64 secret (tsig-keygen makes one), at least 16 bytes. Not shown again.',
        check: (value) => !value || (/^[A-Za-z0-9+/]+={0,2}$/.test(value) && Buffer.from(value, 'base64').length >= 16) || 'base64, at least 16 bytes',
    },
    {
        group: 'Secondary zones', key: 'nsSecondaryPrimary', env: 'ODIN_NS_SECONDARY_PRIMARY', type: 'string', fallback: '', label: 'Primary name server to copy zones from', live: true, empty: true, max: 60,
        hint: 'Its address, with :port when it is not 53 ([2001:db8::53]:5353 for IPv6): BIND, Knot, or another Odin. The zones below are copied from it with zone transfers ' +
            '(IXFR) and kept up to date; they are read-only here. On the primary, allow transfers to this server (and send NOTIFY to it).',
        check: (value) => !value || Boolean(notifyTarget(value)) || 'must be an address, or address:port like 192.0.2.53:5353 or [2001:db8::53]:53',
    },
    {
        group: 'Secondary zones', key: 'nsSecondaryZones', env: 'ODIN_NS_SECONDARY_ZONES', type: 'list', fallback: [], label: 'Zones to copy from the primary', live: true,
        hint: 'Zone names, comma separated. A zone taken off the list is deleted here (it is a copy). A zone of this server with the same name is never overwritten. ' +
            'Do not copy these zones with the API synchronization too: its import leaves them as they are.',
        check: (value) => value.every((entry) => HOST_NAME.test(entry)) || 'must be zone names like example.com',
    },
    {
        group: 'Secondary zones', key: 'nsSecondaryKeyName', env: 'ODIN_NS_SECONDARY_KEY_NAME', type: 'string', fallback: '', label: 'TSIG key name for the primary', live: true, empty: true, max: 200,
        hint: 'Set with the secret: the transfers are signed with this key, and an answer that is not signed with it is refused. The name in the key "..." statement of the primary.',
        check: (value) => !value || /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(value) || 'letters, digits, dots, - and _ only',
    },
    {
        group: 'Secondary zones', key: 'nsSecondaryKeyAlgorithm', env: 'ODIN_NS_SECONDARY_KEY_ALGORITHM', type: 'string', fallback: 'hmac-sha256', label: 'TSIG algorithm', live: true,
        options: [
            { value: 'hmac-sha256', text: 'hmac-sha256' },
            { value: 'hmac-sha384', text: 'hmac-sha384' },
            { value: 'hmac-sha512', text: 'hmac-sha512' },
        ],
    },
    {
        group: 'Secondary zones', key: 'nsSecondaryKeySecret', env: 'ODIN_NS_SECONDARY_KEY_SECRET', type: 'string', fallback: '', label: 'TSIG key secret', live: true, empty: true, secret: true, max: 1024,
        hint: 'The base64 secret, at least 16 bytes. Not shown again.',
        check: (value) => !value || (/^[A-Za-z0-9+/]+={0,2}$/.test(value) && Buffer.from(value, 'base64').length >= 16) || 'base64, at least 16 bytes',
    },
    {
        group: 'Forwarding', key: 'nsUpstreamServers', env: 'ODIN_NS_UPSTREAM', type: 'list', fallback: ['1.1.1.1', '1.0.0.1'], label: 'Upstream DNS servers',
        live: true, hint: 'Comma separated addresses, with an optional port. Empty: the DNS servers of the system.',
        check: (value) => value.every(isUpstream) || 'must be IP addresses, e.g. 1.1.1.1 or 192.0.2.1:5353',
    },
    {
        group: 'Forwarding', key: 'nsForwardRules', env: 'ODIN_NS_FORWARD', type: 'list', fallback: [], failClosed: true, label: 'Domains with their own upstream servers',
        live: true,
        hint: 'Comma separated rules domain=servers: corp.example=10.0.0.53;10.0.0.54 sends corp.example and every name below it to those servers (tried in turn); ' +
            '10.in-addr.arpa=192.168.1.1 does the same for a reverse zone. The most specific domain wins; the other names go to the upstream servers above. ' +
            'Zones of this server are answered here and never forwarded. These answers are not checked with DNSSEC: the servers you name are trusted.',
        check: (value) => require('../services/serverService/forwardRules').check(value),
    },
    {
        group: 'Forwarding', key: 'nsParentDsZones', env: 'ODIN_NS_PARENT_DS_ZONES', type: 'list', fallback: [], label: 'Public zones whose parent may be asked for the DS record',
        live: true,
        hint: 'The DNSSEC card of a zone asks the upstream servers whether the parent has its DS record. That question names the zone, so it is only asked for the zones ' +
            'listed here (a zone below a listed name counts too): a private zone under a registered domain looks like a public one, and is never guessed. ' +
            '* lists every zone except the private endings (.lan, .local, .internal...) and the domains of the forwarding rules.',
        check: (value) => value.every((entry) => entry === '*' || HOST_NAME.test(entry)) || 'must be zone names like example.com, or *',
    },
    { group: 'Forwarding', key: 'nsUpstreamTimeout', env: 'ODIN_NS_UPSTREAM_TIMEOUT', type: 'int', fallback: 2000, label: 'Upstream timeout (milliseconds)', live: true, min: 100, max: 60000 },
    { group: 'Forwarding', key: 'nsUpstreamTries', env: 'ODIN_NS_UPSTREAM_TRIES', type: 'int', fallback: 2, label: 'Upstream attempts', live: true, min: 1, max: 10 },
    { group: 'Forwarding', key: 'nsCacheEnabled', env: 'ODIN_NS_CACHE_ENABLED', type: 'bool', fallback: true, label: 'Keep answers in the cache', live: true },
    { group: 'Forwarding', key: 'nsCacheMaxEntries', env: 'ODIN_NS_CACHE_MAX_ENTRIES', type: 'int', fallback: 10000, label: 'Cache size (answers)', live: true, min: 1, max: 1000000 },
    {
        group: 'Forwarding', key: 'nsNegativeCacheTtl', env: 'ODIN_NS_NEGATIVE_CACHE_TTL', type: 'int', fallback: 30, label: 'Keep "no such name" answers for (seconds)',
        live: true, min: 1, max: 86400,
    },
    {
        group: 'Forwarding', key: 'nsDnssec', env: 'ODIN_NS_DNSSEC', type: 'string', fallback: 'off', label: 'DNSSEC for forwarded answers', live: true,
        hint: 'Checks the answers of the upstream (addresses, MX, TXT, NS, SRV, CAA...) with bragi-ns-client. A forged answer of a signed domain is refused; the domains that are not signed work as before.',
        options: [
            { value: 'off', text: 'Off' },
            { value: 'validate', text: 'Validate the signatures here' },
            { value: 'trust-ad', text: 'Trust the validation of the upstream' },
        ],
    },

    {
        group: 'Blocking', key: 'nsBlocklistRefresh', env: 'ODIN_NS_BLOCKLIST_REFRESH', type: 'int', fallback: 24, label: 'Download the block lists every (hours)',
        live: true, min: 1, max: 720,
        hint: 'The switch of the blocking and the answer for a blocked name are on the Blocking page.',
    },

    {
        group: 'Blocking', key: 'nsBlocklistAllowNetworks', env: 'ODIN_NS_BLOCKLIST_ALLOW_NETWORKS', type: 'list', fallback: [],
        label: 'Networks of your own that may serve block lists',
        hint: 'Block lists are downloaded from public addresses only (since freya-ns-api 2.7.0): a list on a server of your own network is refused. ' +
            'CIDR ranges or addresses, comma separated, e.g. 192.168.2.0/24. Empty: public servers only. Applied at the next start.',
        check: (value) => value.every((entry) => cidr.parseEntry(entry)) || 'must be addresses or ranges like 192.168.2.0/24 or fd00::/8',
    },

    {
        group: 'Monitoring', key: 'nsQueryLogEnabled', env: 'ODIN_NS_QUERY_LOG_ENABLED', type: 'bool', fallback: true, label: 'Record the queries', live: true,
        hint: 'The query log, the clients and the hourly metrics. It shows what every client looks up.',
    },
    {
        group: 'Monitoring', key: 'queryLogRetentionDays', env: 'ODIN_QUERY_LOG_RETENTION_DAYS', type: 'int', fallback: 30, label: 'Keep the queries for (days)', min: 0, max: 3650,
        hint: '0: the queries are counted in the metrics and the clients, but not stored.',
    },
    {
        group: 'Monitoring', key: 'metricsRetentionDays', env: 'ODIN_METRICS_RETENTION_DAYS', type: 'int', fallback: 365, label: 'Keep the hourly metrics for (days)', min: 0, max: 36500,
        hint: '0: forever.',
    },
    {
        group: 'Monitoring', key: 'monitoringRoles', env: 'ODIN_MONITORING_ROLES', type: 'list', fallback: ['admin'], label: 'Roles that may read the monitoring',
        hint: `Comma separated: ${ROLES.join(', ')}.`, check: rolesCheck,
    },
    {
        group: 'Management API', key: 'auditRetentionDays', env: 'ODIN_AUDIT_RETENTION_DAYS', type: 'int', fallback: 365, label: 'Keep the audit trail for (days)', min: 0, max: 36500,
        hint: 'Who changed what, when and from where (Service > Audit). 0: forever. A change applies to the events written after it.',
    },
    {
        group: 'Management API', key: 'auditRoles', env: 'ODIN_AUDIT_ROLES', type: 'list', fallback: ['admin'], label: 'Roles that may read the audit trail',
        hint: `Comma separated: ${ROLES.join(', ')}.`, check: rolesCheck,
    },

    { group: 'Management API', key: 'apiEnabled', env: 'ODIN_API_ENABLED', type: 'bool', fallback: true, label: 'Management API', editable: false },
    { group: 'Management API', key: 'uiEnabled', env: 'ODIN_UI_ENABLED', type: 'bool', fallback: true, label: 'User interface', editable: false },
    { group: 'Management API', key: 'httpEnabled', env: 'ODIN_HTTP_ENABLED', type: 'bool', fallback: true, label: 'HTTP listener' },
    { group: 'Management API', key: 'httpServerPort', env: 'ODIN_HTTP_PORT', type: 'int', fallback: 45451, label: 'HTTP port', min: 1, max: 65535 },
    {
        group: 'Management API', key: 'httpsEnabled', env: 'ODIN_HTTPS_ENABLED', type: 'bool', fallback: false, label: 'HTTPS listener',
        hint: 'Takes the place of HTTP, and needs a certificate: see the HTTPS certificate settings.',
    },
    { group: 'Management API', key: 'httpsServerPort', env: 'ODIN_HTTPS_PORT', type: 'int', fallback: 45452, label: 'HTTPS port', min: 1, max: 65535 },
    {
        group: 'Management API', key: 'authEnabled', env: 'ODIN_AUTH_ENABLED', type: 'bool', fallback: true, label: 'Users have to sign in',
        hint: 'Without it everybody who reaches the API is an admin. For local development only.',
    },

    {
        group: 'Management API', key: 'trustedProxies', env: 'ODIN_TRUSTED_PROXIES', type: 'list', fallback: [],
        label: 'Reverse proxies in front of this server',
        hint: 'Addresses or ranges, comma separated, e.g. 127.0.0.1. Only from these is X-Forwarded-For believed as the address of the client, ' +
            'which the limits of failed sign-ins and of lost password requests count. Empty: the address of the connection. Applied at the next start.',
        check: (value) => value.every((entry) => cidr.parseEntry(entry)) || 'must be addresses or ranges like 127.0.0.1 or 10.0.0.0/8',
    },
    {
        group: 'Management API', key: 'totpRequiredForAdmins', env: 'ODIN_TOTP_REQUIRED_FOR_ADMINS', type: 'bool', fallback: false,
        label: 'Admins must use two-factor sign-in',
        hint: 'An admin without it can only set it up after the password. Needs the key FREYA_TOTP_KEY in the environment of the server ' +
            '(openssl rand -base64 32, in odin.env; never in these settings). Applied at the next start.',
        // without the key the next start would fail: admins could not sign in
        check: (value) => !value || Boolean(process.env.FREYA_TOTP_KEY) || 'needs FREYA_TOTP_KEY in the environment of the server first (see the README, Two-factor sign-in)',
    },
    {
        group: 'Management API', key: 'publicOrigin', env: 'ODIN_PUBLIC_ORIGIN', type: 'string', fallback: '', label: 'Address of this server in the browser',
        empty: true, max: 253,
        hint: 'e.g. https://dns.home.lan or https://dns.example.com:45452. A change made in the browser must come from exactly this address (protection against other sites acting with your session). ' +
            'Empty: the address the browser used, as this server sees it (behind a reverse proxy set it here, or the proxy under Reverse proxies). Applied at the next start.',
        check: (value) => value === '' || BASE_URL.test(value) || 'must be an http:// or https:// address without a path',
    },
    {
        group: 'Management API', key: 'dnsWriteRoles', env: 'ODIN_DNS_WRITE_ROLES', type: 'list', fallback: ['admin'], label: 'Roles that may change zones, records and the blocking',
        hint: `Comma separated: ${ROLES.join(', ')}. editor is always one of them. Which zones a user may read and change is set on the user (Users).`,
        check: rolesCheck,
    },
    { group: 'Management API', key: 'docsEnabled', env: 'ODIN_DOCS_ENABLED', type: 'bool', fallback: true, label: 'Swagger UI at /api/docs' },
    {
        // AES-38, needs freya-ns-api 2.18.0
        group: 'Management API', key: 'dynDnsEnabled', env: 'ODIN_DYNDNS_ENABLED', type: 'bool', fallback: false, label: 'Dynamic DNS updates (dyndns2, /nic/update)',
        hint: 'Routers and ddclient set the address of a name an admin enrolled (zone page, Dynamic DNS). HTTPS only. Needs MongoDB as a replica set: install.sh update makes it one.',
    },

    {
        group: 'HTTPS certificate', key: 'httpsCertSource', env: 'ODIN_HTTPS_CERT_SOURCE', type: 'string', fallback: 'custom', label: 'Certificate from',
        options: [{ value: 'custom', text: 'Files of your own' }, { value: 'letsencrypt', text: "Let's Encrypt" }],
        hint: "Let's Encrypt needs the public names below, and port 80 of them reaching this server.",
    },
    {
        group: 'HTTPS certificate', key: 'httpsDomains', env: 'ODIN_HTTPS_DOMAINS', type: 'list', fallback: [], label: "Let's Encrypt: public names of this server",
        hint: 'Comma separated, e.g. dns.example.com. A wildcard (*.example.com) needs the DNS challenge below. No IP addresses.',
        check: (value) => value.every((name) => HOST_NAME.test(name.replace(/^\*\./, ''))) || 'must be full public host names (a wildcard is *.example.com)',
    },
    { group: 'HTTPS certificate', key: 'acmeEmail', env: 'ODIN_ACME_EMAIL', type: 'string', fallback: '', label: "Let's Encrypt: e-mail of the account", empty: true, max: 254 },
    {
        group: 'HTTPS certificate', key: 'acmeChallenge', env: 'ODIN_ACME_CHALLENGE', type: 'string', fallback: 'http-01', label: "Let's Encrypt: how the names are proven",
        options: [
            { value: 'http-01', text: 'HTTP: the authority connects to port 80 (default)' },
            { value: 'dns-01', text: 'DNS: a TXT record is written (wildcards, no port 80)' },
            { value: 'auto', text: 'DNS for a wildcard name, HTTP for the rest' },
        ],
        hint: 'Takes effect at the next start. The DNS challenge needs a provider below.',
    },
    {
        group: 'HTTPS certificate', key: 'acmeDnsProvider', env: 'ODIN_ACME_DNS_PROVIDER', type: 'string', fallback: 'zones', label: "Let's Encrypt, DNS challenge: where the record is written",
        options: [
            { value: 'zones', text: 'A zone of this server (no account)' },
            { value: 'delegation', text: 'Any DNS: a CNAME to a zone of this server' },
            { value: 'cloudflare', text: 'Cloudflare (API token)' },
            { value: 'rfc2136', text: 'Any name server that takes dynamic updates (RFC 2136 + TSIG key)' },
            { value: 'hook', text: 'A program of yours (set in the environment: ODIN_ACME_HOOK)' },
        ],
        hint: 'The Certificate page lists the CNAME records to add for the delegation.',
    },
    {
        group: 'HTTPS certificate', key: 'acmeDelegationZone', env: 'ODIN_ACME_DELEGATION_ZONE', type: 'string', fallback: '', label: "Let's Encrypt, delegation: zone of this server", empty: true, max: 200,
        hint: 'A zone hosted here, e.g. acme.example.net, that the _acme-challenge names of your domains point to.',
        check: (value) => !value || HOST_NAME.test(value) || 'must be a host name',
    },
    {
        group: 'HTTPS certificate', key: 'acmeCloudflareToken', env: 'ODIN_ACME_CLOUDFLARE_TOKEN', type: 'string', fallback: '', label: "Let's Encrypt, Cloudflare: API token", empty: true, secret: true, max: 256,
        hint: 'Limited to one zone, with the permissions Zone: DNS: Edit and Zone: Zone: Read. Never the global API key. Not shown again.',
    },
    { group: 'HTTPS certificate', key: 'acmeCloudflareTokenFile', env: 'ODIN_ACME_CLOUDFLARE_TOKEN_FILE', type: 'string', fallback: '', label: "Let's Encrypt, Cloudflare: file with the API token", editable: false, empty: true },
    {
        group: 'HTTPS certificate', key: 'acmeCloudflareZoneId', env: 'ODIN_ACME_CLOUDFLARE_ZONE_ID', type: 'string', fallback: '', label: "Let's Encrypt, Cloudflare: zone id", empty: true, max: 64,
        hint: 'Optional. Without it the zone is found by name.',
        check: (value) => !value || /^[A-Za-z0-9]+$/.test(value) || 'letters and digits only',
    },
    {
        group: 'HTTPS certificate', key: 'acmeRfc2136Server', env: 'ODIN_ACME_RFC2136_SERVER', type: 'string', fallback: '', label: "Let's Encrypt, RFC 2136: master name server", empty: true, max: 260,
        hint: 'Host name or address, with an optional :port (53 if omitted). Reached over TCP. The master of the zone, not a secondary.',
        check: (value) => !value || /^(?:\[[0-9a-fA-F:.]+\]|[A-Za-z0-9._-]+)(?::\d{1,5})?$/.test(value) || 'a host name or address, optionally with :port',
    },
    {
        group: 'HTTPS certificate', key: 'acmeRfc2136Zone', env: 'ODIN_ACME_RFC2136_ZONE', type: 'string', fallback: '', label: "Let's Encrypt, RFC 2136: zone to update", empty: true, max: 200,
        hint: 'For example example.com. Every _acme-challenge name has to be inside it.',
        check: (value) => !value || HOST_NAME.test(value) || 'must be a host name',
    },
    {
        group: 'HTTPS certificate', key: 'acmeRfc2136KeyName', env: 'ODIN_ACME_RFC2136_KEY_NAME', type: 'string', fallback: '', label: "Let's Encrypt, RFC 2136: TSIG key name", empty: true, max: 200,
        hint: 'The name in the key "..." statement of the name server.',
        check: (value) => !value || /^[A-Za-z0-9_][A-Za-z0-9_.-]*$/.test(value) || 'letters, digits, dots, - and _ only',
    },
    {
        group: 'HTTPS certificate', key: 'acmeRfc2136KeyAlgorithm', env: 'ODIN_ACME_RFC2136_KEY_ALGORITHM', type: 'string', fallback: 'hmac-sha256', label: "Let's Encrypt, RFC 2136: TSIG algorithm",
        options: [
            { value: 'hmac-sha256', text: 'hmac-sha256' },
            { value: 'hmac-sha384', text: 'hmac-sha384' },
            { value: 'hmac-sha512', text: 'hmac-sha512' },
        ],
        hint: 'MD5 and SHA-1 keys are refused.',
    },
    {
        group: 'HTTPS certificate', key: 'acmeRfc2136KeySecret', env: 'ODIN_ACME_RFC2136_KEY_SECRET', type: 'string', fallback: '', label: "Let's Encrypt, RFC 2136: TSIG key secret", empty: true, secret: true, max: 1024,
        hint: 'The base64 secret (tsig-keygen makes one). Allow the key to change only _acme-challenge TXT records on the name server. Not shown again.',
        check: (value) => !value || /^[A-Za-z0-9+/]+={0,2}$/.test(value) || 'base64 only',
    },
    { group: 'HTTPS certificate', key: 'acmeRfc2136KeyFile', env: 'ODIN_ACME_RFC2136_KEY_FILE', type: 'string', fallback: '', label: "Let's Encrypt, RFC 2136: file with the TSIG key secret", editable: false, empty: true },
    { group: 'HTTPS certificate', key: 'acmeHook', env: 'ODIN_ACME_HOOK', type: 'string', fallback: '', label: "Let's Encrypt, hook: program", editable: false, empty: true },
    {
        group: 'HTTPS certificate', key: 'acmeHookTimeout', env: 'ODIN_ACME_HOOK_TIMEOUT', type: 'int', fallback: 60, label: "Let's Encrypt, hook: seconds before the program is stopped", min: 1, max: 300,
    },
    {
        // AES-4, needs freya-ns-api 2.15.0
        group: 'HTTPS certificate', key: 'acmeDnsZone', env: 'ODIN_ACMEDNS_ZONE', type: 'string', fallback: '', label: 'acme-dns endpoint for other servers: its zone', empty: true, max: 253,
        hint: 'Empty: off. A zone of this server (e.g. auth.example.com) that certbot, lego, Caddy and others may prove their names through, with credentials an admin makes.',
        check: (value) => value === '' || HOST_NAME.test(value.replace(/\.$/, '')) || 'a domain name, e.g. auth.example.com',
    },
    {
        group: 'HTTPS certificate', key: 'acmeDnsAllowHttp', env: 'ODIN_ACMEDNS_ALLOW_HTTP', type: 'bool', fallback: false, label: 'acme-dns endpoint: allow plain HTTP',
        hint: 'The key of a credential then travels unencrypted. Leave off and use HTTPS.',
    },
    {
        group: 'HTTPS certificate', key: 'acmeDnsSettle', env: 'ODIN_ACME_DNS_SETTLE', type: 'int', fallback: 60, label: "Let's Encrypt, DNS challenge: seconds to wait after the record is visible", min: 0, max: 120,
        hint: 'The authority validates from other places, and a DNS node there can serve the previous order\'s removed records for up to a minute. 0 switches the wait off.',
    },
    {
        group: 'HTTPS certificate', key: 'acmeDnsWait', env: 'ODIN_ACME_DNS_WAIT', type: 'int', fallback: 120, label: "Let's Encrypt, DNS challenge: seconds to wait for the record", min: 10, max: 1800,
    },
    {
        group: 'HTTPS certificate', key: 'acmeDirectory', env: 'ODIN_ACME_DIRECTORY', type: 'string', fallback: 'production', label: "Let's Encrypt: directory", max: 500,
        hint: 'production, staging (for trying it out), or the directory URL of another ACME certificate authority.',
        check: (value) => ['production', 'staging'].includes(value) || /^https?:\/\/\S+$/.test(value) || 'must be production, staging or a URL',
    },
    {
        group: 'HTTPS certificate', key: 'acmeHttpPort', env: 'ODIN_ACME_HTTP_PORT', type: 'int', fallback: 80, label: "Let's Encrypt: port that answers the challenge", min: 1, max: 65535,
        hint: 'The authority always connects to port 80 of the name: change it only when that port is forwarded to another one.',
    },
    { group: 'HTTPS certificate', key: 'acmeFolder', env: 'ODIN_ACME_FOLDER', type: 'string', fallback: 'sslcert/letsencrypt', label: "Let's Encrypt: folder of the keys", editable: false },
    { group: 'HTTPS certificate', key: 'httpsKeyFile', env: 'ODIN_HTTPS_KEY', type: 'string', fallback: 'sslcert/server.key', label: 'Own certificate: private key file', editable: false },
    { group: 'HTTPS certificate', key: 'httpsCertFile', env: 'ODIN_HTTPS_CERT', type: 'string', fallback: 'sslcert/server.crt', label: 'Own certificate: certificate file', editable: false },
    {
        group: 'DNSSEC', key: 'dnssecKey', env: 'ODIN_DNSSEC_KEY', type: 'string', fallback: '', label: 'Key that protects the DNSSEC keys of the zones',
        editable: false, secret: true, empty: true,
        hint: '32 random bytes in base64 (openssl rand -base64 32). The installer makes one. Keep a copy: without it the signing keys of the zones can not be read, and a signed zone answers SERVFAIL.',
    },
    {
        group: 'HTTPS certificate', key: 'httpsKeyPassphrase', env: 'ODIN_HTTPS_KEY_PASSPHRASE', type: 'string', fallback: '', label: 'Own certificate: passphrase of the key',
        editable: false, secret: true, empty: true,
    },

    {
        group: 'E-mail', key: 'mailEnabled', env: 'ODIN_MAIL_ENABLED', type: 'bool', fallback: false, label: 'Send e-mails', live: true,
        hint: 'Notifications, the lost password mails and what plugins send.',
    },
    { group: 'E-mail', key: 'mailHost', env: 'ODIN_MAIL_HOST', type: 'string', fallback: '', label: 'SMTP server', live: true, empty: true, max: 253 },
    { group: 'E-mail', key: 'mailPort', env: 'ODIN_MAIL_PORT', type: 'int', fallback: 587, label: 'SMTP port', live: true, min: 1, max: 65535 },
    {
        group: 'E-mail', key: 'mailSecurity', env: 'ODIN_MAIL_SECURITY', type: 'string', fallback: 'starttls', label: 'Connection', live: true,
        options: [{ value: 'starttls', text: 'STARTTLS (port 587)' }, { value: 'tls', text: 'TLS from the start (port 465)' }, { value: 'none', text: 'Not encrypted' }],
    },
    { group: 'E-mail', key: 'mailUser', env: 'ODIN_MAIL_USER', type: 'string', fallback: '', label: 'SMTP user', live: true, empty: true, max: 254 },
    { group: 'E-mail', key: 'mailPassword', env: 'ODIN_MAIL_PASSWORD', type: 'string', fallback: '', label: 'SMTP password', live: true, empty: true, secret: true, max: 256 },
    {
        group: 'E-mail', key: 'mailFrom', env: 'ODIN_MAIL_FROM', type: 'string', fallback: '', label: 'Sender address', live: true, empty: true, max: 254,
        hint: 'For example: Odin NS <odin@example.com>',
    },
    {
        group: 'E-mail', key: 'mailAdmins', env: 'ODIN_MAIL_ADMINS', type: 'list', fallback: [], label: 'Notify these addresses', live: true,
        hint: 'Comma separated. They get a mail when the synchronization fails, and when it works again; plugins can send to them as well. Empty: no notifications.',
        check: (value) => value.every((address) => /^[^\s@]+@[^\s@]+$/.test(address)) || 'must be e-mail addresses',
    },
    {
        group: 'E-mail', key: 'publicUrl', env: 'ODIN_PUBLIC_URL', type: 'string', fallback: '', label: 'Address of this interface', live: true, empty: true, max: 253,
        hint: 'For the links in the mails, for example https://dns.example.com:45452. Without it there is no lost password mail.',
        check: (value) => value === '' || BASE_URL.test(value) || 'must be an http:// or https:// address',
    },

    {
        group: 'Synchronization', key: 'syncEnabled', env: 'ODIN_SYNC_ENABLED', type: 'bool', fallback: false, label: 'Copy from a primary server', live: true,
        hint: 'This server becomes a secondary: it reads the export of the primary on a schedule and imports it. The primary needs no setting, only an API token of an admin with the scope backup:export (or an admin account).',
    },
    { group: 'Synchronization', key: 'syncUrl', env: 'ODIN_SYNC_URL', type: 'string', fallback: '', label: 'Address of the primary', live: true, empty: true, max: 253,
        hint: 'For example https://primary.example.com:45452',
        check: (value) => value === '' || BASE_URL.test(value) || 'must be an http:// or https:// address' },
    { group: 'Synchronization', key: 'syncToken', env: 'ODIN_SYNC_TOKEN', type: 'string', fallback: '', label: 'API token of the primary', live: true, empty: true, secret: true, max: 256,
        hint: 'Made on the primary under Account, API tokens, by an admin, with the scope backup:export (and users:export to copy the users). Preferred to a user and password: this server then keeps no admin password of the primary.',
        check: (value) => value === '' || /^odin_[0-9a-f]{24}_[A-Za-z0-9_-]{43}$/.test(value) || 'must be an API token (odin_...)' },
    { group: 'Synchronization', key: 'syncUser', env: 'ODIN_SYNC_USER', type: 'string', fallback: '', label: 'Admin user on the primary (without a token)', live: true, empty: true, max: 254,
        hint: 'The older way, used only when no API token is set; it will be removed in a later version.' },
    { group: 'Synchronization', key: 'syncPassword', env: 'ODIN_SYNC_PASSWORD', type: 'string', fallback: '', label: 'Password of that user', live: true, empty: true, secret: true, max: 256 },
    { group: 'Synchronization', key: 'syncInterval', env: 'ODIN_SYNC_INTERVAL', type: 'int', fallback: 15, label: 'Synchronize every (minutes)', live: true, min: 1, max: 10080 },
    {
        group: 'Synchronization', key: 'syncSections', env: 'ODIN_SYNC_SECTIONS', type: 'list', fallback: ['zones', 'records', 'blocking'], label: 'What to copy', live: true,
        hint: 'Any of: zones, records, blocking, users.',
        check: (value) => value.every((section) => ['zones', 'records', 'blocking', 'users'].includes(section)) || 'must be zones, records, blocking or users',
    },
    {
        group: 'Synchronization', key: 'syncExisting', env: 'ODIN_SYNC_EXISTING', type: 'string', fallback: 'overwrite', label: 'What is here already', live: true,
        options: [{ value: 'overwrite', text: 'Update it from the primary' }, { value: 'skip', text: 'Keep it: only what is missing is created' }],
    },
    { group: 'Synchronization', key: 'syncInsecure', env: 'ODIN_SYNC_INSECURE', type: 'bool', fallback: false, label: 'Accept a certificate that is not trusted', live: true, hint: 'For a primary with a certificate of its own. The token or the password is sent to it: use only inside a network you trust.' },

    {
        group: 'Plugins', key: 'pluginsFolder', env: 'ODIN_PLUGINS_FOLDER', type: 'string', fallback: 'plugins', label: 'Folder of the plugins', max: 260,
        hint: 'Relative to the folder of the server.',
    },
    {
        group: 'Plugins', key: 'pluginsEnabled', env: 'ODIN_PLUGINS_ENABLED', type: 'list', fallback: [], label: 'Plugins that run',
        hint: 'Comma separated names of the folders. A plugin is code that runs with the rights of the server: enable only what you trust.',
        check: (value) => value.every((name) => /^[a-z0-9][a-z0-9_-]{0,63}$/i.test(name)) || 'must be names of plugin folders',
    },

    { group: 'Database', key: 'modelServerAddress', env: 'ODIN_DB_ADDRESS', type: 'string', fallback: '127.0.0.1', label: 'MongoDB address', editable: false },
    { group: 'Database', key: 'modelServerPort', env: 'ODIN_DB_PORT', type: 'string', fallback: '27017', label: 'MongoDB port', editable: false },
    { group: 'Database', key: 'modelServerDataBase', env: 'ODIN_DB_NAME', type: 'string', fallback: 'odin-ns-manager-1', label: 'Database name', editable: false },
    { group: 'Database', key: 'modelServerUser', env: 'ODIN_DB_USER', type: 'string', fallback: 'Test', label: 'User', editable: false, empty: true },
    { group: 'Database', key: 'modelServerPwd', env: 'ODIN_DB_PWD', type: 'string', fallback: 'Test', label: 'Password', editable: false, secret: true, empty: true },
];

const BY_KEY = new Map(SETTINGS.map((setting) => [setting.key, setting]));

// Settings of the releases before 2.3.0 that now live in the database, with the blocking of freya-ns-api.
// What was set for them is read once more, to be carried over: see services/apiService/migration.js.
const LEGACY = { nsBlockingEnabled: 'ODIN_NS_BLOCKING_ENABLED', nsBlockMode: 'ODIN_NS_BLOCK_MODE' };
const legacy = {};
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

///--- Reading

// The value of the environment variable of a setting; undefined when it is not set
function fromEnv(setting) {
    const raw = env[setting.env];
    if (raw === undefined) return undefined;
    if (setting.type === 'bool') return TRUE_WORDS.includes(raw.toLowerCase());
    if (setting.type === 'list') return raw.split(',').map((item) => item.trim()).filter(Boolean);
    // 0 is a value of its own
    if (setting.type === 'int') return raw.trim() !== '' && Number.isInteger(Number(raw)) ? Number(raw) : undefined;
    return raw || setting.empty ? raw : undefined;
}

// Returns the value in the form it is kept in, or throws an Error with the
// reason it can not be accepted.
function parse(setting, value, reading) {
    const fail = (reason) => {
        throw new Error(reason);
    };

    if (setting.type === 'bool') {
        if (typeof value !== 'boolean') fail('must be true or false');
    } else if (setting.type === 'int') {
        if (!Number.isInteger(value)) fail('must be a whole number');
        if (value < setting.min || value > setting.max) fail(`must be from ${setting.min} to ${setting.max}`);
    } else if (setting.type === 'list') {
        if (typeof value === 'string') value = value.split(',');
        if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) fail('must be a list of texts');
        value = [...new Set(value.map((item) => item.trim()).filter(Boolean))];
    } else {
        if (typeof value !== 'string') fail('must be a text');
        value = value.trim();
        if (!value && !setting.empty) fail('must not be empty');
        if (setting.max && value.length > setting.max) fail(`must be at most ${setting.max} characters`);
    }

    if (setting.options && !setting.options.some((option) => option.value === value)) {
        fail(`must be one of: ${setting.options.map((option) => option.value).join(', ')}`);
    }
    // A setting that fails closed is read as it is written (the consumer keeps a wrong entry as a rule that fails); the check
    // refuses it when it is changed. Dropping the whole setting here would drop every rule with one wrong one (AES-44 review).
    const checked = setting.check && !(reading && setting.failClosed) ? setting.check(value) : true;
    if (checked !== true) fail(checked);
    return value;
}

// What is saved in the settings file; what is not valid in it is left out
// Settings that fail closed (failClosed) and whose value in the settings file can not be read at all (a wrong shape): the consumer
// refuses what the setting guards until it is set again (AES-44 review)
const unreadable = new Set();
// What the file holds for them (kept when other settings are saved, so a restart still finds it wrong) and whether the whole file
// could not be read: then nothing is known of them either
const unreadableRaw = new Map();
let fileUnreadable = false;

// All the settings of the file are lost, among them the ones that fail closed: what they guard is refused until they are set again.
// Remembered whatever the environment says: the environment only wins for as long as it is set (a restart without it finds the file).
// The keys of the root object of a JSON text that JSON.parse accepted, decoded, duplicates included
function topLevelKeys(text) {
    const keys = [];
    let depth = 0;
    let i = 0;
    while (i < text.length) {
        const c = text[i];
        if (c === '"') {
            let j = i + 1;
            while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
            if (depth === 1) {
                let k = j + 1;
                while (k < text.length && /\s/.test(text[k])) k++;
                if (text[k] === ':') keys.push(JSON.parse(text.slice(i, j + 1)));
            }
            i = j + 1;
        } else {
            if (c === '{' || c === '[') depth++;
            else if (c === '}' || c === ']') depth--;
            i++;
        }
    }
    return keys;
}

function loseFile(reason) {
    console.error(`The settings file ${SETTINGS_FILE} can not be read: ${reason}`);
    fileUnreadable = true;
    for (const setting of SETTINGS) if (setting.failClosed) unreadable.add(setting.key);
}

function readStored() {
    let saved;
    let text;
    try {
        text = fs.readFileSync(SETTINGS_FILE, 'utf8');
        saved = JSON.parse(text);
    } catch (err) {
        if (err.code !== 'ENOENT') loseFile(err.message);
        return {};
    }
    // JSON.parse keeps the LAST of two equal keys without a word: which of them was meant is not known, for a setting that fails closed.
    // The keys are compared as the text they decode to ("nsForward\u0052ules" is nsForwardRules)
    const keys = topLevelKeys(text);
    const twice = SETTINGS.find((setting) => setting.failClosed && keys.filter((key) => key === setting.key).length > 1);
    if (twice) {
        loseFile(`"${twice.key}" is there twice`);
        return {};
    }
    // JSON that is not an object ([], null, 5, "text") holds no settings either (AES-44 review)
    if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
        loseFile('it is not a JSON object');
        return {};
    }

    const stored = {};
    for (const [key, value] of Object.entries(saved)) {
        if (key in LEGACY) {
            legacy[key] = value;
            continue;
        }
        const setting = BY_KEY.get(key);
        try {
            if (!setting || setting.editable === false) throw new Error('can not be set here');
            stored[key] = parse(setting, value, true);
        } catch (err) {
            if (setting?.failClosed) {
                unreadable.add(key);
                unreadableRaw.set(key, value);
                console.error(`Setting "${key}" of ${SETTINGS_FILE} can not be read (${err.message}): what it guards is refused until it is set again`);
            } else {
                console.error(`Setting "${key}" of ${SETTINGS_FILE} is ignored: ${err.message}`);
            }
        }
    }
    return stored;
}

let stored = readStored();
if (env[LEGACY.nsBlockingEnabled] !== undefined) legacy.nsBlockingEnabled = TRUE_WORDS.includes(env[LEGACY.nsBlockingEnabled].toLowerCase());
if (env[LEGACY.nsBlockMode] !== undefined) legacy.nsBlockMode = env[LEGACY.nsBlockMode];

// The value a setting has when the server starts now. A value of the
// environment that is not one of the options of the setting is not used.
function wanted(setting) {
    let value = fromEnv(setting);
    if (value !== undefined && setting.options && !setting.options.some((option) => option.value === value)) value = undefined;
    value = value ?? stored[setting.key] ?? setting.fallback;
    // a role list (AES-21 review): "user" of older versions is reader, from the environment and the settings file
    // alike, so that Odin's own checks read it as freya's do
    return setting.check === rolesCheck ? [...new Set(value.map((role) => (role === 'user' ? 'reader' : role)))] : value;
}

const config = {};
for (const setting of SETTINGS) config[setting.key] = wanted(setting);
// A setting that fails closed is checked whole, wherever its value comes from, the environment included (AES-44 review): one wrong
// entry anywhere makes the setting unreadable, and what it guards is refused until it is set right
for (const setting of SETTINGS) {
    // Each source that is there is checked, not only the one that wins: a wrong saved list is not made right by an environment value
    let checked = true;
    if (setting.failClosed) {
        for (const value of [fromEnv(setting), stored[setting.key], config[setting.key]]) {
            if (value !== undefined && checked === true) checked = setting.check(value);
        }
    }
    if (checked !== true) {
        unreadable.add(setting.key);
        console.error(`Setting "${setting.key}" is not valid (${checked}): what it guards is refused until it is set right`);
    }
}

// AES-103: login tokens are never signed with a key that anyone can know ("Test" was the default of older versions). Without
// one of its own a random key for this run: signing in lasts until the server is restarted.
config.secretIsPrivate = Boolean(config.secret) && config.secret !== 'Test';
if (!config.secretIsPrivate) config.secret = require('crypto').randomBytes(32).toString('hex');

config.version = require('../package.json').version;
config.modelServerType = 'MNG';

///--- Changing

const listeners = [];

function invalid(details) {
    return Object.assign(new Error('Validation failed'), { status: 400, details });
}

// Every setting with its value, where the value comes from, and whether it
// waits for a restart; grouped for the user interface.
function describe() {
    const groups = [];
    for (const setting of SETTINGS) {
        const fromEnvironment = fromEnv(setting) !== undefined;
        let source = 'default';
        if (fromEnvironment) source = 'environment';
        else if (setting.key in stored) source = 'saved';

        const item = {
            key: setting.key,
            label: setting.label,
            type: setting.type,
            hint: setting.hint,
            options: setting.options,
            min: setting.min,
            max: setting.max,
            env: setting.env,
            source,
            editable: setting.editable !== false && !fromEnvironment,
            live: Boolean(setting.live),
        };
        if (setting.secret) {
            item.secret = true;
            // What is saved counts, also when the server only uses it from the next start
            item.isSet = Boolean(wanted(setting));
        } else {
            item.value = config[setting.key];
            item.fallback = setting.fallback;
            // Saved, but the server still runs with the value it was started with
            if (!same(wanted(setting), config[setting.key])) item.pending = wanted(setting);
        }

        let group = groups.find((candidate) => candidate.title === setting.group);
        if (!group) groups.push((group = { title: setting.group, settings: [] }));
        group.settings.push(item);
    }
    return { groups, restartNeeded: groups.some((group) => group.settings.some((item) => 'pending' in item)) };
}

// changes: { key: value } - null brings a setting back to its default. Saves
// them to the settings file, and applies the live ones. Nothing is changed
// when one of them is not valid. Returns the keys that were changed.
function update(changes) {
    if (!changes || typeof changes !== 'object' || Array.isArray(changes)) {
        throw Object.assign(new Error('The request body must be a JSON object'), { status: 400 });
    }

    const next = { ...stored };
    const details = {};
    for (const [key, value] of Object.entries(changes)) {
        const setting = BY_KEY.get(key);
        if (!setting) details[key] = `${key} is not a setting`;
        else if (setting.editable === false) details[key] = `${setting.label} can only be set with ${setting.env}`;
        else if (fromEnv(setting) !== undefined) details[key] = `${setting.label} is set by ${setting.env} in the environment`;
        else if (value === null && unreadable.has(key)) next[key] = BY_KEY.get(key).fallback; // "back to the default" repairs it
        else if (value === null) delete next[key];
        else {
            try {
                next[key] = parse(setting, value);
            } catch (err) {
                details[key] = `${setting.label} ${err.message}`;
            }
        }
    }

    // Changes that would lock everybody out at the next start
    const after = (key) => fromEnv(BY_KEY.get(key)) ?? next[key] ?? BY_KEY.get(key).fallback;
    if (('type' in changes) && !details.type && after('type') !== 'DEV' && !config.secretIsPrivate) {
        details.type = 'Set ODIN_SECRET to a private value first: the API does not start outside of DEV without it';
    }
    if (!after('httpEnabled') && !after('httpsEnabled')) {
        const key = 'httpsEnabled' in changes && !('httpEnabled' in changes) ? 'httpsEnabled' : 'httpEnabled';
        details[key] ??= 'HTTP or HTTPS has to stay enabled';
    }
    // The names and the way they are proven have to fit together, or the certificate cannot be requested at the next start
    const touches = ['httpsDomains', 'acmeChallenge', 'acmeDnsProvider', 'acmeDelegationZone', 'acmeCloudflareToken', 'acmeRfc2136Server', 'acmeRfc2136Zone', 'acmeRfc2136KeyName', 'acmeRfc2136KeySecret'].some((key) => key in changes);
    if (touches && !Object.keys(details).length && after('httpsCertSource') === 'letsencrypt') {
        if (after('acmeChallenge') === 'http-01' && after('httpsDomains').some((name) => name.startsWith('*.'))) {
            details.acmeChallenge = 'A wildcard name can only be proven through DNS: choose the DNS challenge, or remove the wildcard';
        }
        if (after('acmeChallenge') !== 'http-01' && after('acmeDnsProvider') === 'delegation' && !after('acmeDelegationZone')) {
            details.acmeDelegationZone = 'The delegation needs a zone of this server';
        }
        if (after('acmeChallenge') !== 'http-01' && after('acmeDnsProvider') === 'rfc2136') {
            for (const [key, text] of [['acmeRfc2136Server', 'a name server'], ['acmeRfc2136Zone', 'a zone'], ['acmeRfc2136KeyName', 'a key name']]) {
                if (!after(key)) details[key] = `RFC 2136 needs ${text}`;
            }
            if (!after('acmeRfc2136KeySecret') && !after('acmeRfc2136KeyFile')) details.acmeRfc2136KeySecret = 'RFC 2136 needs the TSIG key secret (or ODIN_ACME_RFC2136_KEY_FILE in the environment)';
        }
        if (after('acmeChallenge') !== 'http-01' && after('acmeDnsProvider') === 'hook' && !after('acmeHook')) {
            details.acmeDnsProvider = 'The hook needs a program: set ODIN_ACME_HOOK in the environment (it cannot be set here, on purpose)';
        }
    }
    // A setting that fails closed and can not be read is repaired by setting it, not by saving something else (AES-44 review)
    for (const key of unreadable) {
        if (fileUnreadable && !(key in changes) && !details[key]) {
            details[key] = `${BY_KEY.get(key).label}: the settings file could not be read, so it is not known. ${fromEnv(BY_KEY.get(key)) === undefined ? 'Set it in this save (an empty list is allowed), or fix the file' : 'Fix the settings file (it holds a wrong value, and the environment does not make it right)'}`;
        }
    }
    if (Object.keys(details).length) throw invalid(details);

    const changed = Object.keys(changes).filter((key) => !same(stored[key], next[key]));
    if (!changed.length) return [];

    fs.mkdirSync(path.dirname(SETTINGS_FILE), { recursive: true });
    const temporary = `${SETTINGS_FILE}.tmp`;
    // Holds passwords and tokens: only the owner reads it
    // the wrong value of a setting that can not be read stays in the file, so that a restart still finds it wrong
    const kept = {};
    for (const [key, raw] of unreadableRaw) if (unreadable.has(key) && !(key in changes)) kept[key] = raw;
    fs.writeFileSync(temporary, `${JSON.stringify({ ...next, ...kept }, null, 4)}\n`, { mode: 0o600 });
    fs.renameSync(temporary, SETTINGS_FILE);
    stored = next;
    for (const key of changed) {
        unreadable.delete(key); // set again: it can be read now
        unreadableRaw.delete(key);
    }
    if (!unreadable.size) fileUnreadable = false;

    const live = changed.filter((key) => BY_KEY.get(key).live);
    for (const key of live) config[key] = wanted(BY_KEY.get(key));
    if (live.length) for (const listener of listeners) listener(live);
    return changed;
}

// listener(keys) is called after live settings were changed
function onChange(listener) {
    listeners.push(listener);
}

// Not enumerable: the values are what the object is about
Object.defineProperties(config, {
    describe: { value: describe },
    update: { value: update },
    unreadableSettings: { value: unreadable },
    // true when a setting that fails closed has no usable value: the file or the environment is wrong, or the file can not be read at all
    isUnreadable: { value: (key) => unreadable.has(key) },
    onChange: { value: onChange },
    settingsFile: { value: SETTINGS_FILE },
    // { nsBlockingEnabled?, nsBlockMode? } - what was set before the blocking moved to the database
    legacy: { value: legacy },
});

module.exports = config;
