# odin-ns-manager

The manager service of the Odin name server stack. It runs the DNS server, the
management API, its user interface and the DNS client side in one process. The
zones and records that are managed in the browser or through the API are stored
in MongoDB, and answered by the DNS server.

Current version: **3.9.0** - see the [release notes](#release-notes).

![The dashboard of the manager](docs/screenshots/dashboard.png)

It brings four packages together:

| Package | Role in the manager |
| --- | --- |
| [njord-ns-server](https://github.com/csabatibortoth/njord-ns-server) | The DNS server: answers queries over UDP and TCP, and looks up unknown names at upstream DNS servers. Its record classes and validators are what the zones are built of |
| [freya-ns-api](https://github.com/csabatibortoth/freya-ns-api) | The management API: zones and records, standalone records, blocking, monitoring, export and import, the HTTPS certificate, users, authentication, logging and the MongoDB connection |
| [bragi-ns-client](https://github.com/csabatibortoth/bragi-ns-client) | The DNS client: a cached replacement of `dns.lookup` for outgoing connections, and the DNSSEC validation of the forwarded answers |
| [athena-ui-js](https://github.com/csabatibortoth/athena-ui) | The user interface: page layout, menu, login form and dialogs |

### Which versions belong together

Each package has its own version number and repository. A release of Odin pins the others in its `package-lock.json`;
the installer and `npm ci` install exactly those. This is what each release of Odin was built and tested with (from
the lock file of its tag); another combination is not tested. An update of Odin brings its packages along, so they are
never updated one by one on a server.

| Odin | freya-ns-api | njord-ns-server | bragi-ns-client | athena-ui-js |
| --- | --- | --- | --- | --- |
| 3.9.0 | 2.20.0 | 2.9.0 | 2.2.0 | 2.19.0 |
| 3.8.0 | 2.20.0 | 2.9.0 | 2.2.0 | 2.17.1 |
| 3.7.1 | 2.19.2 | 2.9.0 | 2.2.0 | 2.17.1 |
| 3.7.0 | 2.19.1 | 2.9.0 | 2.2.0 | 2.17.1 |
| 3.6.0 | 2.17.0 | 2.9.0 | 2.2.0 | 2.17.1 |
| 3.5.0 | 2.17.0 | 2.9.0 | 2.2.0 | 2.17.1 |
| 3.4.0 | 2.16.0 | 2.9.0 | 2.2.0 | 2.17.1 |
| 3.3.0 | 2.15.1 | 2.8.0 | 2.1.1 | 2.17.1 |
| 3.2.1 | 2.15.1 | 2.7.0 | 2.1.1 | 2.17.1 |
| 3.2.0 | 2.15.1 | 2.7.0 | 2.1.1 | 2.17.1 |
| 3.1.0 | 2.15.0 | 2.6.1 | 2.1.1 | 2.17.1 |
| 3.0.0 | 2.14.0 | 2.6.0 | 2.1.0 | 2.16.0 |
| 2.21.1 | 2.14.0 | 2.6.0 | 2.1.0 | 2.14.0 |
| 2.21.0 | 2.14.0 | 2.6.0 | 2.1.0 | 2.14.0 |
| 2.20.0 | 2.13.0 | 2.5.0 | 2.1.0 | 2.14.0 |
| 2.19.0 | 2.12.0 | 2.4.0 | 2.1.0 | 2.14.0 |
| 2.18.0 | 2.12.0 | 2.4.0 | 2.1.0 | 2.14.0 |
| 2.17.1 | 2.12.0 | 2.3.0 | 2.1.0 | 2.14.0 |
| 2.17.0 | 2.12.0 | 2.2.0 | 2.1.0 | 2.14.0 |
| 2.16.0 | 2.11.0 | 2.1.0 | 2.1.0 | 2.14.0 |
| 2.15.0 | 2.10.0 | 2.1.0 | 2.1.0 | 2.14.0 |
| 2.14.0 | 2.9.0 | 2.1.0 | 2.1.0 | 2.14.0 |
| 2.13.0, 2.13.1 | 2.8.0 | 2.1.0 | 2.1.0 | 2.14.0 |
| 2.12.0 | 2.7.0 | 2.1.0 | 2.1.0 | 2.14.0 |
| 2.11.1 | 2.6.0 | 2.1.0 | 2.1.0 | 2.14.0 |
| 2.11.0 | 2.6.0 | 2.1.0 | 2.1.0 | 2.13.0 |
| 2.10.1 | 2.6.0 | 2.1.0 | 2.1.0 | 2.10.0 |
| 2.10.0 | 2.6.0 | 2.1.0 | 2.1.0 | 2.7.0 |
| 2.9.0 | 2.5.1 | 2.1.0 | 2.1.0 | 2.7.0 |
| 2.8.1 | 2.3.1 | 2.1.0 | 2.1.0 | 2.7.0 |
| 2.8.0 | 2.3.1 | 2.1.0 | 2.1.0 | 2.6.0 |
| 2.7.0 | 2.3.1 | 2.1.0 | 2.1.0 | 2.5.0 |
| 2.4.0 to 2.6.1 | 2.3.1 | 2.1.0 | 2.1.0 | 1.0.0 |
| 2.2.0 to 2.3.0 | 2.2.0 | 2.1.0 | 2.0.0 | 0.4.1 |
| 2.0.0 | 2.0.0 | 2.1.0 | 2.0.0 | – |

## Status

| Area | Status |
| --- | --- |
| DNS server over UDP and TCP | Available |
| Forwarding of unknown names to upstream DNS servers | Available |
| Conditional forwarding: a domain to its own servers | Available |
| In-memory cache of answers | Available |
| Management API: users and authentication | Available |
| Zones and records stored in MongoDB, answered from memory | Available |
| Management of zones and records through the API | Available |
| Standalone records: single names without a zone | Available |
| Blocking: names that are not looked up, from block lists such as hosts files and from rules set by hand | Available |
| Monitoring: the query log, the clients and the most asked names | Available |
| DNSSEC validation of the forwarded answers (addresses and the other record types) | Available, off by default |
| DNSSEC signing of your own zones, per zone | Available, off by default |
| Zone files (RFC 1035, as BIND writes them): import with a preview, export of a zone | Available |
| Export and import of the configuration | Available |
| HTTPS with a certificate of Let's Encrypt, or one of your own | Available |
| Swagger UI of the API at `/api/docs` | Available |
| Settings changed by the admins in the browser | Available |
| Graphs of the queries, the answer time, the memory and the cache | Available |
| Synchronization of several servers, secondaries copying from a primary | Available |
| E-mail: notifications and lost password links | Available |
| Plugins that extend the server | Available |
| Reporting to a Heimdall Monitoring System, as the plugin `heimdall` | Available |
| Zone transfers (AXFR) to secondary servers | Planned |
| User interface in the browser | Available |
| Themes: Default, Aesir, Norse, Bridge and Console, each in a light and a dark mode | Available |

A query for a name of one of its own zones is answered by the server itself;
every other query is forwarded to the upstream DNS servers. The zones, the users
and the service itself are managed in the browser, or through the API.

## Tests

Run the server-side test suite with `npm test`. The browser checks live in
`test/ui`; start a disposable Odin instance with authentication disabled, then
run `npm run test:ui` to exercise the 13 real-input flows. The scripts accept
the HTTP port as their final argument (default `45461`).

`npm run test:ui:probe` checks a page for browser errors, and
`npm run test:ui:shots -- <folder> [port]` captures the interface. The other
scripts in `test/ui` support seeding, traffic, authentication checks, and
README screenshots. They require a local Chrome/Chromium executable; set
`CHROME_PATH` when it is not found automatically.

**Run these only against a throwaway instance** (its own database, settings file
and ports), never against a server in use: `odin-e2e.mjs` creates and deletes a
zone, `odin-shots.mjs` adds example zone data to an empty database,
`odin-readme-shots.mjs` changes the server name to `odin-demo`, and
`odin-seed.mjs` creates users and records, listens on port 45470 and sends DNS
traffic. `odin-access-e2e.mjs <port> <admin password>` checks what the interface offers to a limited editor, a
reader without zones and a reader of every zone, against an instance with signing in on; it creates and deletes
two zones and three users. `odin-tokens-e2e.mjs <port> <admin password>` (signing in on) makes, uses and revokes
API tokens, synchronizes the instance from itself with a token, and ends by signing the admin out everywhere; it
creates a zone and a user and changes the synchronization settings (switched off again at the end).
`odin-2fa-e2e.mjs <port> <admin password>` (signing in on, `FREYA_TOTP_KEY` set) sets up two-factor sign-in on the
Account page, signs in with a code and with a recovery code, resets another user's on the Users page and switches it
off; with a third argument `required` (and `ODIN_TOTP_REQUIRED_FOR_ADMINS=true`) it checks that an admin without it
can only set it up. It creates a user.
`odin-session-e2e.mjs <port> <admin password>` (signing in on) signs in with the form and checks that the session
is an HttpOnly cookie that no script reads, that a change without the CSRF header is refused, and that signing out
ends it; it creates two zones.

The browser tests drive Chrome through the CDP helper in `test/ui/cdp.mjs`.
Its MIT license is included alongside it.

## Requirements

- Node.js 22 or newer
- A MongoDB server the manager can reach, for the management API and the zones.
  Without it the DNS server runs as a forwarder only.

## Installing as a service

The installers in `install/` set up a machine from nothing: they install
Node.js and MongoDB where they are missing, download the manager, ask the
questions of the configuration, and run it as a service that starts with the
system. The same script updates and uninstalls it.

**Linux** - Debian, Ubuntu, Raspberry Pi OS, CentOS / RHEL / Rocky / Alma (8 or
newer) and Alpine:

```
curl -fsSLO https://raw.githubusercontent.com/csabatibortoth/odin-ns-manager/master/install/install.sh
sudo sh install.sh install
```

**Windows** - 10, 11 or Server 2016 and newer, in PowerShell:

```
Invoke-WebRequest https://raw.githubusercontent.com/csabatibortoth/odin-ns-manager/master/install/install.ps1 -OutFile install.ps1
powershell -ExecutionPolicy Bypass -File install.ps1 install
```

| Command | What it does |
| --- | --- |
| `install` | Installs what is missing, asks the questions, and starts the service |
| `update` | Brings the program to the newest version of its branch, and restarts it. The settings and the data stay |
| `configure` | Asks the questions again, with the current values as the defaults |
| `status` | The version, the addresses and the state of the service |
| `uninstall` | Removes the service and the program. Asks before the settings, the logs or the database are removed |

Without a command the script shows a menu. `--branch develop` (`-Branch` on
Windows) installs another branch, a tag or a commit; `--source <folder>`
installs from a copy of the project instead of the repository; `--yes` asks
nothing, and takes its answers from the `ODIN_*` variables that the head of
each script lists.

The questions are: the name of the server, the address and port of the DNS
server, the upstream servers, DNSSEC, the query log, the port of the user
interface or HTTPS with Let's Encrypt, where the database is, and the first
admin account. Their answers are saved as settings, so they can be changed on
the Settings page afterwards; only the key of the tokens, the database and the
folders are fixed in `odin.env`.

| | Linux | Windows |
| --- | --- | --- |
| Program | `/opt/odin-ns-manager` | `C:Program FilesOdinNsManager` |
| `odin.env` | `/etc/odin-ns-manager` | `C:ProgramDataOdinNsManager` |
| Settings, certificates | `/var/lib/odin-ns-manager` | `C:ProgramDataOdinNsManager` |
| Logs | `/var/log/odin-ns-manager` | `C:ProgramDataOdinNsManagerlogs` |
| Service | systemd, or OpenRC on Alpine; the user `odin` | A task of the Task Scheduler, as Local Service |
| Node.js | NodeSource packages; `apk` on Alpine; the build of nodejs.org on 32-bit ARM | winget, or the installer of nodejs.org |

Where MongoDB comes from depends on the system, as its makers do not build it
for all of them:

| System | MongoDB |
| --- | --- |
| Ubuntu (x86-64, ARM64), Debian (x86-64), CentOS / RHEL family | The packages of repo.mongodb.org, when they exist for the release; or a Docker container |
| Raspberry Pi OS 64-bit, Debian on ARM64, Alpine | A Docker container. MongoDB 4.4 on a processor without ARMv8.2 (Raspberry Pi 4) or without AVX |
| Raspberry Pi OS 32-bit | A MongoDB server on another machine |
| Windows | winget (`MongoDB.Server`) |

A MongoDB server that runs already, on the machine or elsewhere, can always
be chosen instead.

On Linux the installer runs the MongoDB it set up (the package, or its container) as a **single-node replica set**
(`rs0`): the same data and the same address, and transactions, which [dynamic DNS](#dynamic-dns) needs. `install`,
`configure` and `update` make an existing one into a replica set once, after asking (MongoDB restarts once, for a few
seconds); a run that was cut off goes on where it stopped. A MongoDB of your own, one elsewhere, one that asks for a
password, and the MongoDB of the Windows installer are left as they are: make it a replica set yourself (see the
MongoDB documentation, "Convert a Standalone to a Replica Set") if you want dynamic DNS.

On Linux, when the DNS server is to listen on port 53 of every address, the
installer offers to switch off the listener of systemd-resolved, which holds
`127.0.0.53:53`; uninstalling switches it on again. It also offers to open the
ports in ufw, firewalld or the Windows firewall.

## Getting started

To run the manager from its folder, as for development:

```
npm install
npm start        # or: npm run dev, which restarts on every change
```

By default the DNS server listens on `127.0.0.1:53` (UDP and TCP), and the
user interface and the management API on `http://localhost:45451`, with MongoDB
at `127.0.0.1:27017`.

Port 53 usually needs administrator rights and may be in use already. To try
the server on another port:

```
ODIN_NS_PORT=5300 npm start
nslookup -port=5300 example.com 127.0.0.1
```

When MongoDB is not reachable at the start, the error is logged and the DNS
server keeps running as a forwarder: no zones are served and the management API
is not started until the next start.

On the first start, when there are no users yet, an admin account named `admin`
is created. Set `FREYA_ADMIN_PWD` beforehand to choose its password; otherwise a
random password is printed once to the console. Open `http://localhost:45451`,
sign in with it, and change it on the **Account** page.

Without the browser, three requests put a name on the air: log in, create a zone, and add
a record to it.

```
curl -X POST http://localhost:45451/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"<password>"}'

curl -X POST http://localhost:45451/api/zones \
  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"name":"example.test","soa":{"host":"ns1.example.test"}}'

curl -X POST http://localhost:45451/api/zones/<zoneId>/records \
  -H "Authorization: Bearer <token>" -H "Content-Type: application/json" \
  -d '{"name":"www","type":"A","data":{"target":"192.0.2.1"}}'

nslookup www.example.test 127.0.0.1
```

The first answer holds the `token`, the second the `id` of the zone.

## Configuration

Defaults live in `config/config.js`. Every value can be overridden with an
environment variable, so secrets do not have to be stored in the file.

Admins can also change most of the settings in the browser, on the
[Settings](#settings) page. The value of a setting is, in this order: its
environment variable, what was saved in the browser, its default.

### General

| Variable | Default | Purpose |
| --- | --- | --- |
| `ODIN_TYPE` | `DEV` | Environment type. Queries are printed to the console in `DEV`. Anything else requires a private `ODIN_SECRET` |
| `ODIN_ACMEDNS_ZONE` | – | The zone of the acme-dns compatible endpoint at `/api/acme-dns`, for certbot, lego, Caddy and others; empty: off. See the freya-ns-api README, "acme-dns endpoint": credentials are made by an admin with `POST /api/acme-dns/register` |
| `ODIN_DYNDNS_ENABLED` | `false` | [Dynamic DNS](#dynamic-dns) at `/nic/update` (dyndns2, HTTPS only). Needs MongoDB as a replica set |
| `ODIN_ACMEDNS_ALLOW_HTTP` | `false` | Accept registrations and updates of that endpoint over plain HTTP (the key travels unencrypted). Otherwise they need HTTPS, or a trusted proxy that ends it |
| `ODIN_SECRET` | a random one | Key used to sign the login tokens of the API. The installer sets one. Without it (or with `Test`, the default of older versions) a new key is made at every start, so everybody signs in again after a restart |
| `FREYA_HTTP_ADDRESS` | `*` | The address plain HTTP listens on (`127.0.0.1`: only this machine). Passwords and tokens travel unencrypted over plain HTTP: switch HTTPS on for access over a network you do not trust. Needs freya-ns-api 2.15.0 |
| `ODIN_SERVER_NAME` / `ODIN_COMPANY_NAME` | `odin-ns-manager-1` / `YourCompany` | Shown in the welcome message of the API |
| `ODIN_LOGGING_ENABLED` / `ODIN_LOG_FOLDER` | `true` / `C:\Temp\Odin\Logs` on Windows, `<temp folder>/odin-ns-manager/logs` elsewhere (the installers set their own) | File logging |

### DNS server

| Variable | Default | Purpose |
| --- | --- | --- |
| `ODIN_NS_ADDRESS` / `ODIN_NS_PORT` | `127.0.0.1` / `53` | Where the DNS server listens |
| `ODIN_NS_TCP_ENABLED` | `true` | Listen on TCP next to UDP |
| `ODIN_NS_TCP_MAX_CONNECTIONS` / `ODIN_NS_TCP_MAX_PER_CLIENT` | `256` / `16` | Open TCP connections in all, and of one client (an IPv4 address or an IPv6 /64; this machine is not held to the second). A new connection over a cap is closed at once; the open ones are kept. `0`: no limit |
| `ODIN_NS_TCP_IDLE_TIMEOUT` / `ODIN_NS_TCP_MESSAGE_TIMEOUT` | `10` / `5` | Seconds a TCP connection may be idle (after its last complete question, with every answer sent), and within which a question must arrive whole from its first byte (against slowloris). `0`: no limit |
| `ODIN_NS_TCP_LIFETIME` / `ODIN_NS_TCP_MAX_QUERIES` | `120` / `1000` | Seconds a TCP connection may live, and questions on it; then the questions already read are answered and it ends. `0`: no limit |
| `ODIN_NS_TCP_MAX_BUFFERED_KB` | `256` | KiB of answers waiting for a client that does not read them; past it the connection is closed. `0`: no limit |
| `ODIN_NS_ZONES_ENABLED` | `true` | Answer the zones and records of the database. Set to `false` to forward every query |
| `ODIN_NS_ZONE_REFRESH` | `10` | Seconds between two checks of the database for changed zones |
| `ODIN_NS_UPSTREAM` | `1.1.1.1,1.0.0.1` | Comma separated DNS servers that are asked for unknown names. Empty means the DNS servers of the system |
| `ODIN_NS_FORWARD` | empty | Comma separated rules `domain=server;server`: the domain and every name below it are asked of those servers instead of the upstream above, e.g. `corp.example=10.0.0.53;10.0.0.54,10.in-addr.arpa=192.168.1.1`. See [Conditional forwarding](#conditional-forwarding) |
| `ODIN_NS_TRANSFER_ALLOWED` | empty | Comma separated addresses and CIDR ranges of the secondary name servers that may copy the zones. Empty: no zone transfer for anybody. See [Zone transfers](#zone-transfers) |
| `ODIN_NS_NOTIFY` | empty | Comma separated addresses (with `:port` when it is not 53, `[2001:db8::53]:5353` for IPv6) of the secondaries that are told when a zone changes (NOTIFY). See [Zone transfers](#zone-transfers) |
| `ODIN_NS_TRANSFER_KEY_NAME` / `ODIN_NS_TRANSFER_KEY_ALGORITHM` / `ODIN_NS_TRANSFER_KEY_SECRET` | empty / `hmac-sha256` / empty | The TSIG key the secondaries must sign with (name and secret both set): `hmac-sha256`, `-384` or `-512`, the secret in base64 |
| `ODIN_NS_SECONDARY_PRIMARY` | empty | The name server this server copies zones from (with `:port` when it is not 53). See [Secondary zones](#secondary-zones) |
| `ODIN_NS_SECONDARY_ZONES` | empty | Comma separated zones copied from it |
| `ODIN_NS_SECONDARY_KEY_NAME` / `ODIN_NS_SECONDARY_KEY_ALGORITHM` / `ODIN_NS_SECONDARY_KEY_SECRET` | empty / `hmac-sha256` / empty | The TSIG key the transfers from the primary are signed with |
| `ODIN_NS_RECURSION_ALLOWED` | loopback and private networks | Comma separated addresses and CIDR ranges of the clients that may use this server as a resolver. Everybody else gets `REFUSED` for names that are not in one of your own zones. See [Who may use the resolver](#who-may-use-the-resolver) |
| `ODIN_NS_RATE_LIMIT_ENABLED` / `ODIN_NS_RATE_LIMIT_PER_SECOND` | `true` / `20` | Rate limit of the answers to one client network (UDP): identical answers per second, see [Rate limiting](#rate-limiting) |
| `ODIN_NS_RATE_LIMIT_SLIP` / `ODIN_NS_RATE_LIMIT_TRUST_RESOLVERS` | `2` / `true` | Every n-th limited answer is sent as a short "ask again over TCP" (0 never, 1 always); do not limit the clients of the resolver list |
| `ODIN_NS_UPSTREAM_TIMEOUT` / `ODIN_NS_UPSTREAM_TRIES` | `2000` / `2` | Milliseconds to wait for an upstream answer, and the number of attempts |
| `ODIN_NS_CACHE_ENABLED` | `true` | Keep answers in memory |
| `ODIN_NS_CACHE_MAX_ENTRIES` | `10000` | Size of the cache; the oldest entry is dropped when it is full |
| `ODIN_NS_NEGATIVE_CACHE_TTL` | `30` | Seconds a "no such name" or "no such record" answer is kept |
| `ODIN_NS_DNSSEC` | `off` | [DNSSEC](#dnssec) for the forwarded answers: `off`, `validate` (the signatures are verified here) or `trust-ad` (the validation of the upstream is trusted) |
| `ODIN_NS_BLOCKLIST_REFRESH` | `24` | Hours between two downloads of a block list. The switch of the [blocking](#blocking) and its answer are kept in the database, and set on the Blocking page |
| `ODIN_NS_QUERY_LOG_ENABLED` | `true` | Record the queries for the [monitoring](#monitoring) |
| `ODIN_QUERY_LOG_RETENTION_DAYS` | `30` | Days a recorded query is kept. `0`: the queries are counted, but not stored |
| `ODIN_METRICS_RETENTION_DAYS` | `365` | Days the hourly metrics are kept. `0`: forever |

### Management API

| Variable | Default | Purpose |
| --- | --- | --- |
| `ODIN_API_ENABLED` | `true` | Start the management API. Set to `false` to run the DNS server only; the zones of the database are still served |
| `ODIN_HTTP_ENABLED` / `ODIN_HTTP_PORT` | `true` / `45451` | Plain HTTP listener |
| `ODIN_HTTPS_ENABLED` / `ODIN_HTTPS_PORT` | `false` / `45452` | HTTPS listener; takes precedence over HTTP when enabled. See [HTTPS](#https) |
| `ODIN_HTTPS_CERT_SOURCE` | `custom` | Where the certificate comes from: `custom` (files of your own) or `letsencrypt` |
| `ODIN_HTTPS_KEY` / `ODIN_HTTPS_CERT` | `sslcert/server.key` / `sslcert/server.crt` | `custom`: the private key and the certificate, in PEM |
| `ODIN_HTTPS_KEY_PASSPHRASE` | – | `custom`: the passphrase of the private key, when it is encrypted |
| `ODIN_HTTPS_DOMAINS` | – | `letsencrypt`: the public names of this server, comma separated. Required |
| `ODIN_ACME_EMAIL` / `ODIN_ACME_DIRECTORY` | – / `production` | `letsencrypt`: the e-mail of the account, and `production`, `staging` or the directory URL of another ACME authority |
| `ODIN_ACME_HTTP_PORT` / `ODIN_ACME_FOLDER` | `80` / `sslcert/letsencrypt` | `letsencrypt`: the port that answers the challenge, and where the keys are kept |
| `ODIN_ACME_CHALLENGE` | `http-01` | `letsencrypt`: how the names are proven: `http-01` (port 80), `dns-01` (a TXT record; wildcards), or `auto` (DNS for a wildcard, HTTP for the rest) |
| `ODIN_ACME_DNS_PROVIDER` | `zones` | `dns-01`: where the record is written: `zones` (a zone of this server), `delegation` (a CNAME at any DNS to a zone of this server), `cloudflare`, `rfc2136` (a signed DNS UPDATE to any name server that takes dynamic updates), `hook` (a program of yours) |
| `ODIN_ACME_DELEGATION_ZONE` | – | `delegation`: a zone hosted on this server, e.g. `acme.example.net` |
| `ODIN_ACME_CLOUDFLARE_TOKEN` / `ODIN_ACME_CLOUDFLARE_TOKEN_FILE` / `ODIN_ACME_CLOUDFLARE_ZONE_ID` | – | `cloudflare`: an API token limited to one zone (`Zone: DNS: Edit`, `Zone: Zone: Read`), or a file whose first line is the token (only from the environment); the zone id is optional |
| `ODIN_ACME_RFC2136_SERVER` / `_ZONE` / `_KEY_NAME` / `_KEY_ALGORITHM` | – / – / – / `hmac-sha256` | `rfc2136`: the master name server (`host` or `host:port`, reached over TCP), the zone to update, and the name and algorithm (`hmac-sha256`, `-sha384`, `-sha512`) of the TSIG key |
| `ODIN_ACME_RFC2136_KEY_SECRET` / `ODIN_ACME_RFC2136_KEY_FILE` | – | `rfc2136`: the base64 secret of the key (write-only in the settings), or a file whose first line is the secret (preferred; environment only; the file must be mode 600 or 400 and owned by root or the user of Odin, not supported on Windows). Let the key change only `_acme-challenge` TXT records on the name server |
| `ODIN_ACME_HOOK` / `ODIN_ACME_HOOK_TIMEOUT` | – / `60` | `hook`: the absolute path of your program, called as `<program> create\|remove <name> <value>`, and the seconds before it is stopped. **The path can only be set in the environment**, the program and every folder above it must not be writable by others, and it is not available on Windows (a setting in the user interface could make the server run any program). The program must not be writable by others; it gets an empty environment. See the README of freya-ns-api |
| `ODIN_ACME_DNS_WAIT` / `ODIN_ACME_DNS_SETTLE` | `120` / `60` | `dns-01`: seconds to wait until the record is answered, and then the seconds to wait before the authority is asked (0 switches it off; needs freya-ns-api 2.5.1) |
| `ODIN_DOCS_ENABLED` | `true` | The Swagger UI of the API at `/api/docs` |
| `ODIN_MONITORING_ROLES` | `admin` | Roles that may read the query log, the clients and the metrics |
| `ODIN_AUDIT_RETENTION_DAYS` | `365` | Days an event of the [audit trail](#audit-trail) is kept. `0`: forever. A change applies to the events written after it |
| `ODIN_AUDIT_ROLES` | `admin` | Roles that may read the audit trail (Service > Audit) |
| `ODIN_AUTH_ENABLED` | `true` | Set to `false` to skip token checks. For local development only |
| `ODIN_TOTP_REQUIRED_FOR_ADMINS` | `false` | Admins must use [two-factor sign-in](#two-factor-sign-in): an admin without it can only set it up after the password. Can be switched on only when `FREYA_TOTP_KEY` is in the environment |
| `ODIN_PUBLIC_ORIGIN` | – | The address of this server in the browser, e.g. `https://dns.home.lan`: a change made in the browser must come from exactly this address. Empty: the address the browser used, as this server sees it. Set it, or `ODIN_TRUSTED_PROXIES`, behind a reverse proxy that does HTTPS |
| `ODIN_UI_ENABLED` | `true` | Serve the user interface next to the API |
| `ODIN_DNS_WRITE_ROLES` | `admin` | Roles that may change zones, records and the blocking, comma separated, e.g. `admin,user`. Every signed-in user may read them |
| `ODIN_DB_ADDRESS` / `ODIN_DB_PORT` / `ODIN_DB_NAME` | `127.0.0.1` / `27017` / `odin-ns-manager-1` | MongoDB location |
| `ODIN_DB_USER` / `ODIN_DB_PWD` | `Test` / `Test` | MongoDB credentials; set the user to an empty value to connect without authentication |

These settings are handed to freya-ns-api as its own `FREYA_*` variables. A
`FREYA_*` variable that is set explicitly wins, and is also the way to reach
the settings that have no `ODIN_*` counterpart, such as `FREYA_DB_URI`,
`FREYA_TOKEN_EXPIRES_IN`, `FREYA_BLOCKLIST_MAX_SIZE_MB`, `FREYA_IMPORT_MAX_SIZE_MB` and
`FREYA_ADMIN_USER` / `FREYA_ADMIN_EMAIL` / `FREYA_ADMIN_PWD`. See the
[freya-ns-api documentation](https://github.com/csabatibortoth/freya-ns-api#configuration).

### Settings

The Settings page of the user interface shows every setting with its value and
where the value comes from, and lets the admins change them. What is saved
there is written to `config/settings.json` (`ODIN_SETTINGS_FILE` names another
file), which is not part of the repository.

- **At once** – the name of the server and the company, the upstream servers
  with their timeout and attempts, DNSSEC, the cache, the recording of the queries, and the time
  between two checks of the database change while the server runs. A change of the upstream
  empties the cache.
- **After a restart** – the addresses, ports and listeners, the roles, logging
  and the environment type are saved, and take effect at the next start. The
  page shows the saved value next to the one the server still runs with.
  When the server runs as a service of systemd or OpenRC (as the installer
  sets it up), the page offers **Restart now** to admins: the server stops in
  order and the service manager starts it again (a few seconds without DNS
  answers; audited as `service.restart`). On Windows, or for a server started
  by hand, restart it the way it was started.
- **Fixed by the environment** – a setting that has its environment variable
  set can not be changed in the browser.
- **Not in the browser** – `ODIN_SECRET`, the database connection,
  `ODIN_API_ENABLED` and `ODIN_UI_ENABLED` are only set in the environment.
  Changes that would lock everybody out are refused: switching both HTTP and
  HTTPS off, or leaving `DEV` with the default secret.

Every change is written to the security log, with the name of the admin.

![The settings of the DNS server and of the forwarding](docs/screenshots/settings.png)

### Build number

The footer of the user interface and the dashboard show the build next to the
version: the number of commits of the repository, and its last commit. An
installation that is deployed without its git repository takes them from
`build.json`, which `npm run build-info` writes before the deployment, or from
`ODIN_BUILD_NUMBER`, `ODIN_BUILD_COMMIT` and `ODIN_BUILD_DATE`.

![The build on the dashboard and in the footer](docs/screenshots/dashboard-state.png)

## DNS server

### Own zones

A query for a name that is in one of the active zones of the database is
answered by the server itself, as an authoritative answer, and is never sent to
the upstream. When zones overlap, the one with the longest matching name
answers: `www.sub.example.com` belongs to `sub.example.com` when that zone
exists, and to `example.com` otherwise.

- **Records** – the active A, AAAA, CNAME, MX, NS, PTR, SRV, TXT, CAA, TLSA,
  SSHFP, NAPTR, SVCB, HTTPS and DNAME records of the name, and of any other data
  type kept as hex (`TYPE65280`, or by its name: `HINFO`; RFC 3597), with their
  own TTL or the TTL of the zone, and the SOA record of the zone itself. The
  record dialog has a form for each type; "Other" takes the type and the data
  as hex.
- **Mail records** (SPF, DMARC, DKIM) – a TXT value is checked while it is
  typed: a second SPF record at the name, `+all`, more than 10 DNS lookups,
  syntax, a DKIM key under 2048 bits, a DMARC or DKIM record where nobody reads
  it. *Build the value: SPF / DMARC / DKIM* opens a small form that writes the
  value (and, for DMARC and DKIM, the name: `_dmarc`, `<selector>._domainkey`);
  a DKIM key may be pasted as a PEM file. The zone checks report the same for
  the saved records.
- **DNAME** – a DNAME record redirects every name below its owner (RFC 6672):
  `www.old.example.com` is answered with the DNAME, a CNAME to
  `www.<target>` made from it (with the TTL of the DNAME), and the records of
  that name, looked up like the target of a CNAME. A new name longer than 253
  characters is answered YXDOMAIN.
- **Aliases** – a CNAME record is answered together with the records of its
  target, which are looked up in the zones, or at the upstream when the target
  is outside of them.
- **Wildcards** – a `*` record stands for the names below it that do not exist.
- **No such name** – a name that is not in the zone is answered with "no such
  name"; a name that exists without records of the asked type gets an empty
  answer.
- **Inactive** zones and records are not served. The names of an inactive zone
  are forwarded to the upstream like any other name.

The zones are kept in memory, so a query never waits for the database. A change
that is made through the API of this process is served as soon as the request
is done. Changes that are made elsewhere, such as by another manager on the same
database, are noticed by the serial of the zone, within `ODIN_NS_ZONE_REFRESH`
seconds. When the database can not be read, the zones in memory are served on.

Answers of the own zones have the AA flag. A name that does not exist
(NXDOMAIN), or has no record of the type asked (NODATA), is answered with the
SOA record of its zone in the authority section, so resolvers keep the negative
answer for the zone's minimum TTL (RFC 2308) instead of asking again at once.
Along a CNAME chain inside the zones, the code and the SOA are those of the last
name. Positive answers carry no authority section (minimal responses, as BIND
and Knot answer by default): the NS records are answered when they are asked.
The RA flag is set only for the clients that may use the recursion.

### Zone files

A zone moves from BIND, Knot or a DNS provider, and back, as a **zone file**
(the text format of RFC 1035). On the Zones page, **Import zone file** reads a
file and creates the zone; **Preview** first shows what would be created and
which lines of the file are not taken, each with its line number, and writes
nothing. On the page of a zone, **Export zone file** saves it as `<zone>.zone`.

- Read: `$ORIGIN` and `$TTL` (also `1h30m`), relative names and `@`, an owner
  left out, records over several lines in parentheses, comments, A, AAAA, CNAME,
  NS, PTR, MX, SRV, TXT, CAA, TLSA, SSHFP, NAPTR, SVCB, HTTPS, DNAME, DS, and any
  type written as `\# <length> <hex>` (RFC 3597).
- Left out, and listed: `$INCLUDE`, `$GENERATE`, classes other than IN, and the
  signed data (DNSKEY, RRSIG, NSEC...), which this server makes itself when the
  zone is signed. A line that is wrong does not stop the import of the others.
- A zone or record that is here already is kept, or updated from the file
  (*What is here already*); nothing is deleted. A new zone keeps the serial of
  the file. A record that is switched off is written as a comment.
- Checked against BIND 9.18: `named-checkzone` reads the export, and reads back
  what it writes itself.

### Zone transfers

A secondary name server (BIND, Knot, NSD, PowerDNS) can keep a copy of the
zones with zone transfers (AXFR). A transfer hands out every name of a zone at
once, so it is closed until it is set up:

- Only the addresses of *Secondary name servers that may copy the zones*
  (`ODIN_NS_TRANSFER_ALLOWED`) get one. Empty, the default: nobody.
- Only over TCP, and only for the name of a zone itself.
- With a TSIG key (RFC 8945) set, the request must also be signed with it, and
  every message of the answer is signed. An address can be faked on a shared
  network; the key can not. Use one: `tsig-keygen -a hmac-sha256
  transfer.example.com` writes a key for both sides.
- Each transfer is in the security log, with the zone, its serial, the number of
  records, the secondary and the key. Refused ones too, at most once per client
  every ten minutes.

A query signed with the key (the SOA query a secondary sends first) is answered
signed; one signed with an unknown key, a wrong secret or a clock more than five
minutes off gets NOTAUTH.

**Changes reach the secondaries at once.** Put them in *Secondary name servers
to tell about changes* (`ODIN_NS_NOTIFY`) as well: when a zone gets a new serial
(every change through the API raises it), each of them gets a NOTIFY, sent from
the address the DNS server listens on, and asks for the changes. After a start
every zone is announced, so a secondary that missed changes catches up. The
NOTIFY itself is not signed: it only makes the secondary look early, and the
transfer that follows is what the key protects.

**Incremental transfers (IXFR).** The secondary gets only what changed since its
serial. The differences of the last 20 versions are kept in memory (up to 1000
changed records, or the size of the zone when it is larger); a secondary whose
serial is older than that, or that asks after a restart of this server, gets the
whole zone, which RFC 1995 allows. An IXFR is answered over TCP, like an AXFR.

Other operations than questions and NOTIFY (an UPDATE, for example) are answered
NOTIMP. A NOTIFY is answered when it comes from the primary of a
[secondary zone](#secondary-zones), REFUSED otherwise. A BIND secondary:

```
key "transfer.example.com" { algorithm hmac-sha256; secret "<the base64 secret>"; };
zone "example.com" {
    type secondary;
    file "example.com.db";
    primaries { 192.0.2.53 key "transfer.example.com"; };
};
```

With `ODIN_NS_NOTIFY=192.0.2.54` (the secondary's address) it copies every change
within a second; without it, at the refresh interval of the SOA record.

### Dynamic DNS

With *Dynamic DNS updates* on (`ODIN_DYNDNS_ENABLED`), routers, ddclient and the like keep the address of a name up to
date themselves (dyndns2). An admin enrolls the name on the zone page (card *Dynamic DNS*, *Enroll a name*: the name, IPv4,
IPv6 or both, optionally the addresses it may be used from). The username and the key are shown once, with the lines for
ddclient; *Revoke* stops the credential (the records it set stay). The client calls
`https://<this server>/nic/update?hostname=<name>` with HTTP Basic; the key is never accepted in the URL. Plain HTTP is
refused: use HTTPS, or a proxy that ends it and is in *Trusted proxies*. A change is answered at once by the DNS server.

It needs MongoDB as a replica set (the Linux installer makes its own MongoDB one): each update is one transaction, so
the records and the serial never get out of step, and the other changes of the zone wait for it. Without it the card
says why and the updates are refused. Details: the freya-ns-api README, "Dynamic DNS".

### Secondary zones

This server can also be the **secondary**: it keeps copies of the zones of
another name server (BIND, Knot, or another Odin) and answers for them. Open
[Settings](#settings), group *Secondary zones*:

| Setting | Variable | Meaning |
| --- | --- | --- |
| Primary name server to copy zones from | `ODIN_NS_SECONDARY_PRIMARY` | Its address, with `:port` when it is not 53 (`192.0.2.53`, `[2001:db8::53]:5353`) |
| Zones to copy from the primary | `ODIN_NS_SECONDARY_ZONES` | Zone names, comma separated |
| TSIG key name / algorithm / secret | `ODIN_NS_SECONDARY_KEY_NAME`, `_ALGORITHM`, `_SECRET` | The key the transfers are signed with (hmac-sha256/384/512); an answer that is not signed with it is refused |

- The first copy is an AXFR; after that an IXFR from the serial held here, so
  only the changes travel. Deletions on the primary are deleted here.
- The copy is stored in the database like the zones of this server, marked as a
  copy: the zone list shows *Copy of <primary>*, and the zone, its records and
  its challenge records of Let's Encrypt cannot be changed here (the API answers
  `409`). Change them on the primary.
- The primary is asked again after the *refresh* time of the zone's SOA, after
  its *retry* time when that fails, and **at once when it sends a NOTIFY**. A
  NOTIFY is taken only from the primary's address, for a zone of the list, and,
  when a TSIG key is set, only **signed with that key** (BIND: `key` in
  `also-notify`, below); any other NOTIFY is answered REFUSED.
- The TSIG key is set with its name and its secret, or not at all. With only one
  of them set nothing is asked of the primary and no NOTIFY is taken: the
  dashboard says why. Without a key the transfers are unsigned and a NOTIFY is
  trusted by its source address alone; use that only on a network you trust.
- Only a change list that starts from the serial held here is applied; any other
  answer brings the whole zone.
- A copy that could not be checked for the *expire* time of its SOA is no
  longer answered, until the next transfer works.
- A zone taken off the list is deleted here. A zone of this server with the same
  name is never overwritten: the dashboard says why it is not copied.
- Every data type is copied: the ones with a form of their own as their fields,
  any other (HINFO, DS, LOC...) as hex. Records that can not be kept (outside the
  zone, or not valid) are left out, and the dashboard lists them.
- The dashboard card *Secondary zones* shows the primary, whether the transfers
  are signed, and the zones that failed.

On a BIND primary:

```
key "transfer.example.com" { algorithm hmac-sha256; secret "<the base64 secret>"; };
zone "example.com" {
    type primary;
    file "example.com.db";
    allow-transfer { key "transfer.example.com"; };
    also-notify { 192.0.2.54 key "transfer.example.com"; };   // this server, the NOTIFY signed
};
```

**Secondary zones or the synchronization?** Both can bring zones from another
server. A zone transfer works with any name server and sends only the changes;
the [synchronization](#synchronization) copies between Odin servers, also the
blocking and the users. Use one of the two for each zone: a zone that comes both
ways is left by the synchronization (the copy by zone transfer wins), and its
report and the log say so.

### Standalone records

A record does not need a zone: a standalone record is a single name the server
answers itself, such as `nas.home.example A 10.0.0.5`, without a SOA record
and name servers around it. They are for the names of a local network, and for
giving a name of somebody else another answer on this server.

- **The name is answered whole** – a name with standalone records is not
  forwarded any more, also not for the types it has no record of: those get an
  empty answer. The names around it are forwarded as before.
- **Types, aliases, TTL** – the same record types as in a zone (a DNAME has its
  effect only in a zone). A CNAME is
  answered together with the records of its target. A record has its own
  TTL, or 3600 seconds.
- **Wildcards** – `*.dev.example` stands for every name below `dev.example`
  that has no standalone records of its own.
- **Zones come first** – a name inside one of the zones is answered by the
  zone: a standalone record for it is not served, so add it to the zone.

They are the standalone records of freya-ns-api (`/api/records`): the records
without a zone. A record without a TTL of its own is answered with 3600
seconds. They are kept in memory and refreshed together with the zones.

![The standalone records](docs/screenshots/records.png)

### Blocking

The server does not look up unwanted names: advertising, trackers, malware.
What is blocked is the blocking of freya-ns-api, managed on the Blocking page
or through `/api/blocking`, and comes from two places:

- **Block lists** – lists of names that are downloaded from their address,
  such as `https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts`.
  The lines of a hosts file (`0.0.0.0 ads.example.com`), plain names, and the
  `||ads.example.com^` rules of ad blockers are understood. A list is matched
  by the exact name.
- **Rules** – single domains that are blocked, or allowed, by hand, optionally
  with every name below them. A rule wins over the lists: the rule of the name
  itself decides, or else the nearest one above it that includes its subdomains.

How the server uses them:

- **The answer** – a blocked name gets the address `0.0.0.0` (`::` for AAAA,
  and an empty answer for the other types), or "no such name". It is not sent
  to the upstream. The answer, and the switch of all blocking, are the settings
  of the blocking: they are kept in the database, and changed on the Blocking
  page.
- **Aliases** – a name that is an alias (CNAME) of a blocked name, at any
  link of the chain, gets the same answer ("CNAME cloaking": a tracker behind
  a name of the site itself). For that the server asks the upstream for the
  CNAME of each name of the chain, next to the lookup itself, while blocking is
  on and a list or a block rule exists; at most 8 links, a loop ends the walk.
  When the upstream fails such a question (a timeout, SERVFAIL, REFUSED), the
  chain is unknown and the answer is SERVFAIL: the alias could lead to a blocked
  name. It is asked again at the next question. "No CNAME" and "no such name"
  are answers, and end the chain.
  The chain is kept with the answer in the cache, and checked at every answer:
  a rule set later counts at once. An allow rule of the alias itself does not
  let a blocked target through; an allow rule of the target does.
- **From memory** – the names and the rules are kept in memory, so a query
  never waits for the database. A change is picked up when its request is
  done, and within 15 seconds when it was made elsewhere.
- **Own names come first** – the names of the zones and the standalone records
  are never blocked.
- **Refresh** – a list is downloaded again every `ODIN_NS_BLOCKLIST_REFRESH`
  hours, and on request. When a download fails, the names of the last one stay
  in use, the reason is shown with the list, and it is tried again 15 minutes
  later. (`FREYA_BLOCKLIST_REFRESH_CRON` adds a schedule by the clock.)
- **Check** – the Blocking page tells whether a domain is blocked, and why.

The lists and the rules are changed by the roles in `ODIN_DNS_WRITE_ROLES`.
The server downloads whatever address it is given: leave those roles to the
people who are trusted with that. A download is limited to 64 MB.

![The blocking: its switch, the block lists and the rules](docs/screenshots/blocking.png)

### Monitoring

The DNS server reports every query it answered to the monitoring of
freya-ns-api: the client, the name, the type, the response code, whether it was
blocked, and how long the answer took. They are noted in memory and written
every five seconds, so a query never waits for the database.

- **Queries** – the query log, with filters for the name, the client, the type
  and the answer. A name can be blocked or allowed straight from it.
- **Clients** – every address that sent a query, with its counters. A client
  can be given a name.
- **Dashboard** – the totals of the last 24 hours, the most asked and the most
  blocked names, and the busiest clients.

The queries show what every client looks up, so the monitoring can only be
read by the roles in `ODIN_MONITORING_ROLES`. `ODIN_NS_QUERY_LOG_ENABLED=false`
switches the recording off; `ODIN_QUERY_LOG_RETENTION_DAYS` and
`ODIN_METRICS_RETENTION_DAYS` say how long the data is kept.

![The query log](docs/screenshots/queries.png)

### DNSSEC

#### Checking the answers of the upstream

With `ODIN_NS_DNSSEC` the answers of the upstream are checked with the DNSSEC
validation of bragi-ns-client before they are passed on: the addresses (A and
AAAA) and the records of the types NS, PTR, MX, TXT, SRV, CAA, SOA, NAPTR,
CNAME, DNAME, TLSA, SSHFP, SVCB and HTTPS. It is off by default.

| Mode | Who validates | Cost |
| --- | --- | --- |
| `validate` | This server: the signatures are verified up to the root keys | A few extra queries for the first lookup in a domain |
| `trust-ad` | The upstream; its "authentic data" flag is believed. Only for an upstream that validates, over a network you trust | One extra query |

- A **forged or broken** answer of a signed domain is refused: the client gets
  a server failure, as from any validating resolver.
- For a **signed** domain nothing but the validated data is answered: when the
  upstream's answer is not the one that was validated, the validated data
  replaces it; where that can not be made into a record, the client gets a
  server failure.
- A domain that is **not signed** – most of them – is answered as before.
- The other types (ANY, DNSKEY, DS...) are not checked.

The dashboard counts the checked lookups, and the Lookup page shows what
DNSSEC said about a name. The `validate` mode needs a correct system clock,
and an upstream that hands over the DNSSEC records, which nearly all do.

![Lookup of a signed name: DNSSEC signed and valid](docs/screenshots/lookup-dnssec.png)

#### Signing your own zones

A zone can be signed, one zone at a time, on the page of the zone (**DNSSEC**
card) or through the API (`/api/zones/<id>/dnssec`). It is off for every zone
until you switch it on, and most zones of a home or office network should stay
like that: a broken signature takes the whole zone down for every resolver that
checks signatures.

- The key is made by the server (ECDSA P-256, algorithm 13; NSEC for the
  denial of existence). The page shows the **DS record**: give it to the
  registrar or to the parent zone. Until the parent has it, nobody checks the
  signatures. DNSKEY, CDS and CDNSKEY are published at the top of the zone.
- The card also shows whether the **parent publishes the DS record** (asked of the
  upstream and validated): *published*, *only some keys*, *not published yet*, or
  *a different DS record*, which makes validating resolvers refuse the zone.
  Switching DNSSEC off warns while the parent still has one. Before and after
  either switch, check by hand: the DS record at the parent (`dig DS <zone>`),
  and every secondary name server of the zone, which would serve it unsigned.
  The keys of a zone are one record of the database and every change of them
  (add, remove, restore) is a single write, so a request that fails or runs at
  the same time as another never leaves a signed zone without its keys.
- Signatures are made when a client asks with the DO flag and are kept for a
  week; the answers of a client without DO are as they were.
- **Key change:** *Start a key change* adds a second key (both sign). Give the
  parent the new DS record, wait until the old DS record is out of the caches
  (its TTL), then remove the old key. *Switch DNSSEC off* only after the DS
  record at the parent is gone and its TTL has passed.
- `ODIN_DNSSEC_KEY` (32 random bytes in base64; the installers make one) protects the keys in the database. Keep a
  copy: without it the keys can not be read, and a signed zone answers SERVFAIL (it is never served unsigned).
- A **signed zone is not transferred** (AXFR/IXFR are refused): a secondary
  would serve it unsigned, or with signatures that run out, under the DS
  record of the parent.
- An export of the configuration holds the keys only with `include=dnssec`
  (encrypted with `ODIN_DNSSEC_KEY`, for an admin and not for an API token); the
  import needs the same key.

### Who may use the resolver

A DNS server that answers recursive questions for everybody who can reach it is
an *open resolver*: it is used to amplify attacks on other networks. So the
names that are **not** in one of your own zones (or standalone records) are
answered only to the clients in `ODIN_NS_RECURSION_ALLOWED`; everybody else gets
`REFUSED`. Your own zones are answered for anybody, which is what an
authoritative server is for, and so is a question from this machine itself.

The default is safe: the loopback range, the private networks (`10.0.0.0/8`,
`172.16.0.0/12`, `192.168.0.0/16`), the shared address space of VPNs such as
Tailscale (`100.64.0.0/10`), link-local addresses, and their IPv6 counterparts
(`::1`, `fc00::/7`, `fe80::/10`). Set the list in the settings (group
*Forwarding*; it applies at once) or in the environment, e.g.
`ODIN_NS_RECURSION_ALLOWED=192.168.1.0/24,203.0.113.7`. An empty list serves
nobody but this machine. To run a public resolver on purpose, add `0.0.0.0/0`
and `::/0`; do that only behind your own rate limiting.

The dashboard counts the refused queries (a tile, a row in the DNS server card, and the
counter `refused` of the Heimdall metric `aesir.dns.queries`). Administrators and
the monitoring roles can see the clients that were refused most often at
`GET /api/service/refused`. That table is kept in memory only (at most 200
clients, it is gone at a restart), and refused queries are not written to the
query log: anybody on the internet can send them.

**When upgrading:** a server that was reachable from the internet and answered
everybody now refuses the public clients. The clients of your own networks are
unaffected. If you serve other public addresses on purpose, add their ranges.

### Rate limiting

An attacker can send questions with a **forged sender address**: the answers then go to the victim, and a DNS server that answers everybody is a
tool for that (reflection). Odin limits what it sends back from its own data, over UDP:

- **Identical answers** to one client network (a /24 of IPv4, a /56 of IPv6) are limited to `ODIN_NS_RATE_LIMIT_PER_SECOND` (default 20, with a burst of the same size). The same
  name and type from the same network count together.
- **"No such name"** answers are counted per zone (random names below your zone cannot make endless fresh counters), and **REFUSED** answers per client network.
- The surplus is dropped. Every `ODIN_NS_RATE_LIMIT_SLIP`-th limited answer (default 2) is sent as a tiny **truncated** answer instead (TC flag, nothing in it): a real client that was limited
  asks again over TCP, which cannot be forged and is not limited; the victim of a forged question gets almost nothing.
- **Not limited:** TCP (it has limits of its own: see below), the machine itself, the clients of the resolver list `ODIN_NS_RECURSION_ALLOWED` (switch `ODIN_NS_RATE_LIMIT_TRUST_RESOLVERS` off to limit them too: a
  whole office asking the same name at once is normal), forwarded and blocked answers (only those clients get them).
- **Size of UDP answers:** an answer that does not fit in a UDP packet is sent as a truncated one (512 bytes, or what the client announces with EDNS0, at most 1232 bytes: no fragmented packets).
  The client then asks over TCP. An answer to a question with EDNS0 carries an OPT record (UDP size 1232, version 0, DO clear), also when it is truncated, and its size counts.
  An unknown EDNS version is answered BADVERS, a wrong OPT record FORMERR (counted in the status API `dns.limits.edns`).
- **TCP** is not rate limited, but held to the limits of the *DNS over TCP* settings (`ODIN_NS_TCP_*`): connections in all and per client, idle time, the time a question
  may take to arrive (against slowloris), the lifetime and the questions of a connection, unread answers. What they did is on the DNS server card and in the status API `dns.limits.tcp`.
- Limited answers are counted (dashboard tile "Rate limited", the DNS server card, the status API `dns.rateLimit`, the Heimdall metric `aesir.dns.queries{kind=limited}`) and are **not written to the query log**.
- The settings are live: a change takes effect at once. The table of counters is bounded (50,000 entries in memory).

Limits: the counters are per name for positive answers, so a flood of different existing names (for example a wildcard record) is not slowed down by the name; and the
clients that are behind one NAT address share one network.

### Forwarding

Every other query is answered with the records the upstream DNS servers have
for it. The A, AAAA, CNAME, MX, NS, PTR, SOA, SRV and TXT records can be looked
up; a query for another type is answered with "not implemented".

- **Cache** – an answer is kept in memory until its TTL runs out, and is sent
  with the TTL that is left of it. The upstream only reports the TTL of A and
  AAAA records; the other records are kept for 60 seconds.
- **Negative cache** – names and records that do not exist are remembered for
  `ODIN_NS_NEGATIVE_CACHE_TTL` seconds. Timeouts and other failures are not.
- **One lookup per name** – queries for the same name and type that arrive
  while a lookup is in flight wait for that lookup instead of sending their own.

The cache lives in the memory of the process and is empty after a restart. It
is only for the answers of the upstream; the own zones are not in it.

### Conditional forwarding

A network with an Active Directory, or behind a VPN, has names that only its own DNS servers know (`corp.example`, or the
reverse zone `10.in-addr.arpa`). A **rule** sends such a domain, and every name below it, to servers of its own; all other
names go to the upstream servers as before. Rules are the setting *Domains with their own upstream servers*
(`ODIN_NS_FORWARD`), changed at once, one rule per entry:

```
corp.example=10.0.0.53;10.0.0.54
10.in-addr.arpa=192.168.1.1:5353
```

- The servers of a rule are separated by `;` and tried in turn, like the upstream servers; a server may have a `:port`
  (`[2001:db8::53]:53` for IPv6).
- The **most specific** domain wins: with rules for `corp.example` and `dev.corp.example`, `a.dev.corp.example` goes to the
  second. A domain holds itself and the names below it at a label border: `corp.example` does not hold `notcorp.example`.
- The **zones of this server come first**: a name in an own zone is answered here and never forwarded.
- When the servers of a rule do not answer, the name fails (SERVFAIL). It is **never sent to the default upstream**: a
  private name is not leaked to the outside.
- Answers of a forwarded domain are **not checked with DNSSEC**, whatever *DNSSEC for forwarded answers* says: the servers
  you name are trusted, and an internal domain has no chain to the root. They are never marked as authenticated (AD).
- **A wrong setting is not guessed at.** The whole list is checked, from the settings file and from the environment alike, **each of them when it is there**: a wrong saved list is not made right by a good environment value, nor the other way round. One wrong
  entry anywhere (a missing `=`, quotes, a bad address, a name that is not a name, text that is not a list, a duplicate domain, the
  key twice in the file (found by the name it decodes to, so an escaped spelling counts too), a settings file that is not a JSON object) makes the **setting unreadable**: nothing of it is used, **every
  forwarded name fails** (SERVFAIL, the zones of this server still answer) until it is set right, and the log says why. Salvaging
  what could be read of a wrong entry always left a way for a private name to reach the default upstream. A good value in
  `ODIN_NS_FORWARD` does not make a wrong settings file right. The wrong value stays in the file when other settings are saved, and
  while the whole file is unreadable a save of other settings is refused (an empty list for this setting is allowed), so a restart
  still finds it. International names (`büro.example`) are written as you like and held in their `xn--` form.
- **Aliases** (CNAME, DNAME) are followed one step at a time, each name at its own route, as soon as there is a rule: a public name that is an alias of a private
  one has the private name asked of its rule's servers only, and a private name that is an alias of a public one has the public name
  asked of the default upstream only. This costs one more question per name (its CNAME); without rules nothing changes. A chain that loops or is
  of 8 or more names was not seen to its end: the name fails (SERVFAIL) and no address is asked for it.
- **Who may ask**: a client outside the recursion list (*Clients that may use this server as a resolver*) is refused for names that
  are not ours, as before. It also gets an alias of our own zone that leads out of our zones (a CNAME or DNAME to another name) **as it is**, with no lookup at any upstream.
- The DNSSEC card of a zone asks the upstream servers whether the parent has its DS record. That question names the zone, so it is
  asked **only for the zones listed as public** in the setting *Public zones whose parent may be asked for the DS record*
  (`ODIN_NS_PARENT_DS_ZONES`, empty by default: nothing is asked; a zone below a listed name counts too). A private zone under a registered
  domain looks like a public one, so it is never guessed. `*` lists every zone except the private endings (`.lan`, `.local`, `.internal`,
  `.home.arpa`, private reverse zones...) and the domains of the forwarding rules. Otherwise the card says it could not be asked.
- Known limit: a recursive server of a rule, or the default upstream, may follow an alias itself into a name of another route; what it asks of
  its own upstreams is its own business. The routing above is Odin's own, for the chains it can see: the CNAME questions and the final
  question are separate observations, so the servers you name (and the upstream) have to be trusted to answer the same way twice.
- At most 100 rules and 8 servers a rule; a domain can have one rule only (put its servers into one entry). The cache works as
  for the other names; a changed rule empties it.

## Synchronization

Several installed servers can hold the same zones, records and blocking. One of
them is the **primary**; the others are **secondaries** that copy from it. The
primary needs no setting: an admin makes an **API token** there (Account > API
tokens, scope *Export*, and *Export also the users* to copy the users), and each
secondary uses it. The older way, an admin user and password of the primary,
still works when no token is set; it will be removed in a later version.

On a secondary, open [Settings](#settings), group *Synchronization*, and set:

| Setting | Variable | Meaning |
| --- | --- | --- |
| Copy from a primary server | `ODIN_SYNC_ENABLED` | Switches it on |
| Address of the primary | `ODIN_SYNC_URL` | For example `https://primary.example.com:45452` |
| API token of the primary | `ODIN_SYNC_TOKEN` | Made on the primary with the scope `backup:export` (and `users:export` to copy the users) |
| Admin user / password (without a token) | `ODIN_SYNC_USER`, `ODIN_SYNC_PASSWORD` | The older way: an account on the primary |
| Synchronize every (minutes) | `ODIN_SYNC_INTERVAL` | Default 15 |
| What to copy | `ODIN_SYNC_SECTIONS` | `zones`, `records`, `blocking`, `users` (default: the first three) |
| What is here already | `ODIN_SYNC_EXISTING` | `overwrite` (default) or `skip` |
| Accept a certificate that is not trusted | `ODIN_SYNC_INSECURE` | For a primary with a certificate of its own |

Every run reads `/api/backup/export` of the primary and imports it here, like
the import of the Backup page does. The **Synchronization** page of the
interface shows the last run, how the secondary signs in, when its token ends
(a warning from 14 days before), and can start a run at once. The token, or the
password, is better kept in the environment than in the settings file. A token
lives at most a year: make the next one on the primary before it ends.

The copy goes one way, and an import never deletes: a zone that was deleted on
the primary has to be deleted on the secondaries as well. Changes made on a
secondary are overwritten by the next run, so change things on the primary.
Copy the users only when the same accounts are wanted everywhere: their
password hashes are copied with them.

## E-mail

The server can send e-mails: notifications to the admins, lost password links,
and what [plugins](#plugins) send. Set it up in [Settings](#settings), group
*E-mail*:

| Setting | Variable | Meaning |
| --- | --- | --- |
| Send e-mails | `ODIN_MAIL_ENABLED` | Switches it on |
| SMTP server, port, connection | `ODIN_MAIL_HOST`, `ODIN_MAIL_PORT`, `ODIN_MAIL_SECURITY` | `starttls` (587), `tls` (465) or `none` |
| SMTP user / password | `ODIN_MAIL_USER`, `ODIN_MAIL_PASSWORD` | Empty for a server without login |
| Sender address | `ODIN_MAIL_FROM` | For example `Odin NS <odin@example.com>` |
| Notify these addresses | `ODIN_MAIL_ADMINS` | Get a mail when the synchronization fails, and when it works again |
| Address of this interface | `ODIN_PUBLIC_URL` | For the links in the mails |

The *Send a test e-mail* button of the group checks the settings.

**Lost password.** When e-mail is set up and the address of the interface is
given, the sign in page offers *Forgot your password?*. The user enters the
e-mail address of their account and gets a link that works for 30 minutes and
one use. The answer does not tell whether the address is known, and the requests
are limited. Only a hash of each link is stored, in the database, so a restart
keeps the links; a password change (or *sign out everywhere*) makes the older
links of the account invalid.

## Plugins

A plugin is a folder in the `plugins` folder (`ODIN_PLUGINS_FOLDER`). It can
add an API route, a page to the menu, jobs, and react to changes of the DNS
data and to synchronizations. Plugins run with the rights of the server: enable
only code you trust. A plugin runs when its name is in *Plugins that run*
(`ODIN_PLUGINS_ENABLED`, comma separated); changing it needs a restart. The
**Plugins** page lists what was found and what state it is in.
`plugins/example` shows all of it; see [docs/plugins.md](docs/plugins.md) for
the api.

`plugins/pihole-import` takes over the local DNS records of a Pi-hole backup: see
[its README](plugins/pihole-import/README.md).

`plugins/heimdall` makes the server an agent of the
[Heimdall Monitoring System](https://gitlab.com/heimdall-monitoring-system): it
sends the counters and the state of the DNS server, the zones, the blocking and
the cache as metrics, and what changed as logs. Add `heimdall` to *Plugins that
run*, restart, and enter the address of Heimdall, the UID and the license key of
the agent on its page (**Plugins > Heimdall**). The names that clients asked
for are never sent. See [plugins/heimdall/README.md](plugins/heimdall/README.md).

## HTTPS

Set `ODIN_HTTPS_ENABLED=true` to serve the API and the user interface over
HTTPS; the plain HTTP listener is not started then. The certificate comes from
one of two sources, `ODIN_HTTPS_CERT_SOURCE`:

- **`custom`** (default) – a private key and a certificate of your own, in
  `sslcert/server.key` and `sslcert/server.crt` of this project. They can be
  replaced without a restart: on the Certificate page, or by overwriting the
  files, which the server notices within the hour.
- **`letsencrypt`** – the server requests a certificate for the names in
  `ODIN_HTTPS_DOMAINS` on the first start, and renews it by itself. Every name
  must lead to this server in the public DNS, and port 80 must reach it from
  the internet. Try it with `ODIN_ACME_DIRECTORY=staging` first.

  With `ODIN_ACME_CHALLENGE=dns-01` (or `auto`) the names are proven through a
  TXT record instead of port 80, which also allows wildcard names such as
  `*.example.com`. The record is written into a zone of this server
  (`zones`), through a CNAME that you add once at any DNS host
  (`delegation`), or through the API of Cloudflare (`cloudflare`). The settings
  are in the group *HTTPS certificate*; they take effect at the next start. The
  Cloudflare token is write-only: it is never shown again, and the settings file
  is readable by its owner only. See the
  [freya-ns-api documentation](https://github.com/csabatibortoth/freya-ns-api#dns-validation-dns-01).
  Needs freya-ns-api 2.4.0 or later.

The Certificate page has a button **Test with Let's Encrypt staging**: it runs a
whole order with the real settings (names, challenge, provider) against the
staging authority, shows every step (`record written`, `record visible`,
`record removed`, `authority validated the names`, ...) and the reason when one
fails, and installs nothing. Use it after changing the names, the challenge or
the provider (needs freya-ns-api 2.5.0 or later; the button is not shown with an
older one).

Under **CAA records** the same page shows, for every name of a Let's Encrypt certificate, which authority may issue
for it, and warns when a record would stop the renewal. **Add record** restricts an open name to Let's Encrypt and, as
long as the box stays ticked, to this server's account (the test against staging is then refused for that name). Nothing
is added by itself. It needs freya-ns-api 2.15.0.

The Certificate page shows the certificate that is served and when it expires,
how its names are proven, and, for the delegation, the CNAME records to add at
the DNS of your domains. The Heimdall plugin sends `aesir.certificate.days_left`,
and a mail is sent when a renewal fails or fewer than 14 days are left.
The keys are kept under `sslcert/`, which is not part of the repository. See
the [freya-ns-api documentation](https://github.com/csabatibortoth/freya-ns-api#https)
for the details.

## User interface

The user interface is served by the HTTP(S) server of the management API, at
`http://localhost:45451` by default, and works with the same accounts. It is
built on [Athena UI](https://github.com/csabatibortoth/athena-ui) (2.16),
which is served from its package: the page loads nothing from other servers.
The pages are made of the components of Athena UI: its menu with submenus,
tabs, cards, stats, badges, buttons, pagination, breadcrumbs, the fields of the
forms, toasts and dialogs, and its router.

The menu has the groups Dashboard, DNS, Monitoring, Service and, for the
signed-in user, their name:

- **On a wide screen** (1000 pixels and more) it is the bar of the header, and
  every group opens as a dropdown. The user menu, with the account and signing
  out, is at the right end of it.
- **On a tablet and a phone** it is a bar of tabs at the bottom of the screen,
  within reach of the thumb. A group opens as a sheet above the bar, and a
  touch anywhere else closes it.

On a phone the rows of the tables are shown as blocks, so nothing has to be
scrolled sideways.

Notices (a saved zone, a failure) appear at the bottom right of the window, above the tabs on a phone, so they never cover the buttons
at the top of a page. The graphs of the dashboard can be read with the keyboard: Tab to the graph, then the arrow keys move from value to value
(Home and End go to the first and the last, Esc hides the value).

| | | |
| --- | --- | --- |
| ![The dashboard on a phone](docs/screenshots/mobile-dashboard.png) | ![The menu on a phone](docs/screenshots/mobile-menu.png) | ![The records of a zone on a phone](docs/screenshots/mobile-records.png) |
| **Dashboard** on a phone | **The menu**: a group opens as a sheet above the bar | **A table**: every row is a block |

### Themes

The button at the right of the header, and the Appearance card of the Account
page, choose the look of the interface: a theme, and a mode.

| Theme | Colors |
| --- | --- |
| **Default** | The look of the releases before 2.5.0: blue and grey |
| **Aesir** | Navy `#000099`, orange `#FFA500` and grey `#71797E`, with white and black. Text is black on white, or white on black; navy is the header and the buttons in the light mode, and orange the buttons and links in the dark one, where navy would not show |
| **Norse** | Old Norse: birch and ox blood, or fjord night and steel; a band of runes, carved double frames, and for every page the emblem of a god (Odin's raven, Thor's hammer, Heimdall's horn, ...). Its runes and emblems are the SVG files in `ui/img/norse`, drawn for Odin |
| **Bridge** | Inspired by LCARS: swept frames, pill buttons and, from 1000 pixels, the menu in a rail at the side. Dark until a mode is chosen. Its short animations are off when the system asks for reduced motion |
| **Console** | The look of the Aesir product page (AES-124): near-black blue and cyan, or a light variant with the same cyan; record types and modes are mono tags, and the result of a lookup and a log are windows with a title bar. Dark until a mode is chosen |

Every theme is made in a light and a dark mode. **Like the system** follows the
light or dark mode of the operating system and changes with it, and is the
default. The choice is kept in the browser, so it is the same on the sign in page,
and is different on every device. The Bridge and Console themes are shown dark until a mode is
chosen.

| | |
| --- | --- |
| ![The Aesir theme, light](docs/screenshots/theme-aesir.png) **Aesir**, light | ![The Aesir theme, dark](docs/screenshots/theme-aesir-dark.png) **Aesir**, dark |
| ![The menu of the look of the interface](docs/screenshots/appearance-menu.png) **The menu of the header**: the theme and the mode | |

A theme is a block of colors in `ui/css/themes.css` for each mode, and an entry
in `THEMES` of `ui/js/theme.js`; nothing in the stylesheet `ui/css/theme.css`
has a color of its own. The shapes of the Bridge theme are in
`ui/css/bridge.css`, those of the Norse theme in `ui/css/norse.css`. The text and the background of the Aesir theme are
checked against the contrast of WCAG AA (4.5 for text, 3 for lines and markers).

| Page | Who | What it does |
| --- | --- | --- |
| Dashboard | signed in | Graphs of the queries per minute, the answer time, the memory and the cache, over the last 15 minutes to 24 hours; and the state of the service, the DNS server, the zones and the upstream servers. Admins can reload the zones and clear the cache |
| Zones | signed in | List and search the zones; add, edit and delete them |
| *a zone* | signed in | The SOA record and the records of a zone; add, edit and delete records |
| Records | signed in | The standalone records, which belong to no zone; add, edit and delete them |
| Blocking | signed in | The switch and the answer of the blocking, the block lists with their state and their names, the rules, and the check of a domain |
| Lookup | signed in | Asks the DNS server for a name, and shows where the answer came from: a zone, the standalone records, the blocking or the upstream, and what DNSSEC said |
| Queries | monitoring roles | The query log, with its filters; block or allow a name from it |
| Clients | monitoring roles | The clients of the DNS server and their counters; name or forget them |
| Users | admin | List, add, edit and delete users, and set their passwords |
| Logs | admin | The general, error and security log of a day |
| Backup | admin | Export the zones, records, blocking and users as a file, and import such a file |
| Certificate | admin | The certificate of HTTPS; renew it, or replace your own |
| Settings | admin | The configuration of the server; see [Settings](#settings) |
| API docs | signed in | Opens the Swagger UI of the API |
| Account | signed in | Your own account: display name, e-mail and password, and for admins the username |

Zones, records and the blocking can be changed by the roles in `ODIN_DNS_WRITE_ROLES`; the
other users see them read-only.

The history behind the graphs is kept in memory: a sample every 10 seconds for
the last hour, and one per minute for the last day. It starts empty after a
restart. Every graph has its values as a table below it.

![The values of a graph, at the pointer and as a table](docs/screenshots/dashboard-graph.png)

### Screenshots

The screenshots (retaken for 2.7.0) are of a demo installation with sample zones and records, a block list of generated names, and generated queries from a few clients.

| | |
| --- | --- |
| ![Sign in](docs/screenshots/login.png) **Sign in** | ![Dashboard](docs/screenshots/dashboard.png) **Dashboard**: figures and graphs of the chosen period |
| ![The values of a graph](docs/screenshots/dashboard-graph.png) **A graph**: the values at the pointer, and all of them as a table | ![The most asked names](docs/screenshots/dashboard-top.png) **Dashboard**, further down: the last 24 hours, the most asked and most blocked names, the busiest clients |
| ![The state of the service](docs/screenshots/dashboard-state.png) **Dashboard**, at the end: the state of the service, with its build | ![Zones](docs/screenshots/zones.png) **Zones** |
| ![The records of a zone](docs/screenshots/zone-records.png) **The records of a zone** | ![Adding a record](docs/screenshots/add-record.png) **Adding a record**: the fields follow the type |
| ![A record that is not valid](docs/screenshots/record-validation.png) **A value that is not valid** is marked at its field | ![The record is added](docs/screenshots/record-added.png) **Saved**: the serial of the zone is raised |
| ![Standalone records](docs/screenshots/records.png) **Records**: the standalone records, without a zone | ![Adding a standalone record](docs/screenshots/add-standalone-record.png) **Adding a standalone record**, with its whole name |
| ![Blocking](docs/screenshots/blocking.png) **Blocking**: the switch, the answer and the block lists | ![Adding a block list](docs/screenshots/add-blocklist.png) **Adding a block list** by its address |
| ![The check of a domain](docs/screenshots/blocking-check.png) **Is a domain blocked?** The answer, and what decides it | ![The rules](docs/screenshots/blocking-rules.png) **Rules**: domains blocked or allowed by hand |
| ![Adding a rule](docs/screenshots/add-rule.png) **Adding a rule**, for a domain and the names below it | ![Lookup](docs/screenshots/lookup.png) **Lookup**, answered from an own zone |
| ![Lookup of a blocked name](docs/screenshots/lookup-blocked.png) **Lookup** of a name that is blocked | ![Lookup with DNSSEC](docs/screenshots/lookup-dnssec.png) **Lookup** of a signed name, validated with DNSSEC |
| ![Queries](docs/screenshots/queries.png) **Queries**: the query log, with a button to block or allow a name | ![Clients](docs/screenshots/clients.png) **Clients**, with the names they were given |
| ![Backup](docs/screenshots/backup.png) **Backup**: export and import | ![Settings](docs/screenshots/settings.png) **Settings**: where a value comes from, and when a change applies |
| ![Editing settings](docs/screenshots/settings-edit.png) **Editing the settings** of a group | ![Users](docs/screenshots/users.png) **Users** |
| ![Account](docs/screenshots/account.png) **Account**: the profile and the password of the signed-in user | ![Logs](docs/screenshots/logs.png) **Logs** |
| ![Dark mode](docs/screenshots/zones-dark.png) **Dark mode** | ![The dashboard in dark mode](docs/screenshots/dashboard-dark.png) **Dashboard** in dark mode |
| ![The Aesir theme](docs/screenshots/theme-aesir.png) **Aesir** theme, light | ![The Aesir theme in dark mode](docs/screenshots/theme-aesir-dark.png) **Aesir** theme, dark |
| ![The blocking in dark mode](docs/screenshots/blocking-dark.png) **Blocking** in dark mode | ![The query log on a phone](docs/screenshots/mobile-queries.png) **On a phone**: the query log |

## Management API

All paths are under `/api`. Requests and responses are JSON. After logging in,
send the token with every request as `Authorization: Bearer <token>`.

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/` | signed in | Welcome message |
| POST | `/auth/login` | anyone | `{ username, password }` returns a token |
| GET | `/auth/me` | signed in | The current user |
| POST | `/auth/logout` | signed in | Revokes every token of the current user |
| GET, POST | `/users` | admin | List and create users |
| GET, PATCH, DELETE | `/users/:id` | admin or self | Read, update and delete a user |
| PUT | `/users/:id/password` | admin or self | Change a password |
| GET, POST | `/zones` | signed in, admin | List and create zones: `{ name, soa: { host, ... }, ttl?, active? }` |
| GET, PATCH, DELETE | `/zones/:zoneId` | signed in, admin | Read, update and delete a zone. Deleting a zone deletes its records |
| GET, POST | `/zones/:zoneId/records` | signed in, admin | List and create records: `{ name, type, data, ttl?, active? }` |
| GET, PATCH, DELETE | `/zones/:zoneId/records/:recordId` | signed in, admin | Read, update and delete a record |
| GET, POST, PATCH, DELETE | `/records`, `/records/:recordId` | signed in, admin | The standalone records: `{ name, type, data, ttl?, active? }`, with a fully qualified name |
| GET, PATCH | `/blocking/settings` | signed in, admin | The switch and the answer of the blocking: `{ enabled, mode }` |
| GET | `/blocking/check?domain=` | signed in | Whether a domain is blocked, and why |
| GET, POST, PATCH, DELETE | `/blocking/lists`, `/blocking/lists/:listId` | signed in, admin | The block lists: `{ name, url, description?, active? }`; `.../refresh` downloads, `.../entries` lists the names |
| GET, POST, PATCH, DELETE | `/blocking/rules`, `/blocking/rules/:ruleId` | signed in, admin | The rules: `{ domain, action, includeSubdomains?, comment?, active? }` |
| GET, DELETE | `/monitoring/queries` | monitoring roles | The query log |
| GET | `/monitoring/metrics`, `/monitoring/top` | monitoring roles | The counters of a period, and the most asked names and busiest clients |
| GET, PATCH, DELETE | `/monitoring/clients`, `/monitoring/clients/:clientId` | monitoring roles | The clients |
| GET | `/zones/:zoneId/export` | signed in | The zone as a zone file |
| POST | `/zones/import` | admin | A zone file (text) as a zone; `?dryRun=true` is the preview, `?origin=` names a zone for a file without `$ORIGIN` |
| GET, POST | `/backup/export`, `/backup/import` | admin | Everything as one JSON document, and reading it back |
| GET, PUT | `/certificate`; POST `/certificate/renew` | admin | The certificate of HTTPS |
| GET | `/docs`, `/docs/openapi.json` | anyone | Swagger UI, and the OpenAPI description |

Everything but the login, the docs and `/service/info` needs a token: without one the
answer is 401, also for a path that does not exist.

Zones, records and the blocking can be read by every signed-in user, and changed by the roles
in `ODIN_DNS_WRITE_ROLES`. The SOA record of a zone and its serial are kept by
the API; the serial is raised on every change.

```
curl -X POST http://localhost:45451/api/auth/login \
  -H "Content-Type: application/json" \
  -d '{"username":"admin","password":"<password>"}'
```

These endpoints are the ones of freya-ns-api; see its
[documentation](https://github.com/csabatibortoth/freya-ns-api#api) for the
details of every endpoint, or open `/api/docs`.

The manager adds these, for the service itself:

| Method | Path | Who | Purpose |
| --- | --- | --- | --- |
| GET | `/service/info` | anyone | Name, version and build, and whether signing in is needed |
| GET | `/service/status` | signed in | The state of the service, the DNS server, the zones, the blocking, the monitoring, DNSSEC and the cache |
| GET | `/service/metrics?range=` | signed in | The history of the queries, the answer time, the memory and the cache: `15m`, `1h`, `6h` or `24h` |
| GET | `/service/config` | admin | Every setting, with its value and where it comes from |
| PATCH | `/service/config` | admin | Changes settings: `{ key: value }`; `null` brings a setting back to its default |
| GET | `/service/lookup?name=&type=` | signed in | Asks the DNS server of the manager for a name |
| POST | `/service/zones/reload` | admin | Reads the zones from the database now |
| POST | `/service/cache/clear` | admin | Empties the cache of upstream answers |
| GET | `/service/logs?target=&date=&lines=` | admin | The end of a log file: `log`, `error` or `security`, of a day written as `YYYY-MM-DD` |

## Users and what they may do

Service > Users (admins) manages who may sign in. There are three roles: **admin** (everything, also the users
and the service), **editor** and **reader**. Which zones an editor may change and a reader may read is set on the
user: under *Every zone* (none, read or edit) and per zone. A new user sees no zone until it is given; the
standalone records and the blocking need access to every zone. A zone a user may not read is not in their lists.
The server checks all of it, on every request; the interface only leaves out what the user may not do.

Users of an older version keep what they had: `user` became `reader` with every zone to read (and to edit, when
`ODIN_DNS_WRITE_ROLES` named it). An admin can not change their own role, and the last admin can not be removed,
demoted or deactivated, also not by two changes at once. A user marked *admin change not finished* (the server
stopped in the middle of the change) acts as a reader: edit and save them to finish it. A change of role signs the
user out. The synchronization copies the zone access with the users, by the names of the zones.

## Signing in

The interface keeps the session in an **HttpOnly cookie** (`odin_session`, `__Host-odin_session` with `Secure` on
HTTPS, `SameSite=Strict`): no script of the page can read it, so a script that got into the page (or a plugin's
page) can not carry it off. It can still act while the page is open, so install only plugins you trust. Every change
the interface makes carries the header `X-CSRF-Protection: 1` and must come from this server's own address (see
`ODIN_PUBLIC_ORIGIN`); another site can not make your browser change anything here. The session lasts an hour, and
a reload does not end it; *Sign out* ends it. Scripts keep using `Authorization: Bearer`, with the token of
`POST /api/auth/login` or an [API token](#api-tokens).

## Two-factor sign-in

Every user can add a second step to the password: the six-digit code of an authenticator app (any app for TOTP
codes), under **Account > Two-factor sign-in**. The setup shows a QR code (drawn in the browser; the setup key is
sent nowhere else), proves it with one code, and then shows **10 recovery codes once**: each signs in once when the
phone is not at hand. Signing in then asks for the code after the password.

Type one recovery code at a time: a code is spent when it is checked, so two sign-ins sent at the same moment with
two different codes give one session but may spend both. When few are left, switch it off and on again under
Account for 10 new ones.

It needs a key that encrypts the secrets in the database. Put it into `odin.env` (`/etc/odin-ns-manager/odin.env`,
readable by root only), never into the settings, and restart Odin:

```
FREYA_TOTP_KEY=<the output of: openssl rand -base64 32>
```

**Back up `odin.env` with the database.** Without the key, or with another one, codes can not be checked: the users
who set it up can then sign in only with a recovery code (never with the password alone), or an admin resets it.

- **An admin resets it** for a user who lost the phone and the codes: *Users > Reset 2FA*. Their sessions end; their
  API tokens stay valid, and the dialog offers to revoke them too.
- **The last admin lost everything:** on the server, as the user of Odin and with its environment,
  `node scripts/reset-2fa.js <user name>` in the program folder (audited as the server's command line).
- **A new key:** stop Odin; `FREYA_TOTP_KEY_OLD=<old> FREYA_TOTP_KEY_NEW=<new> node scripts/rotate-totp-key.js`
  with the rest of `odin.env`; put the new key into `odin.env` and start Odin. A run that was cut short is run again.
- **Each server on its own:** it protects the account on this server only. It is not exported and not synchronized:
  on a secondary, set it up there (with its own key).
- **Admins must use it:** the setting *Admins must use two-factor sign-in* (`ODIN_TOTP_REQUIRED_FOR_ADMINS`). An admin
  without it is signed in only to set it up. Set the key first.
- The codes depend on the time: the card shows the server's clock. Keep the server's time right (NTP).

## Health

`GET /health` (not under `/api`, no sign-in) tells a load balancer, a monitor or a script whether this server works:

```
{"status":"ok","checks":{"dns":{"udp":true,"tcp":true},"database":true,"certificate":{"daysLeft":61}}}
```

- `fail` (HTTP 503): a DNS socket is not listening, the database does not answer within a second, or the HTTPS
  certificate has expired. `warn` (HTTP 200): the certificate ends within 14 days. `ok` (HTTP 200) otherwise.
- `tcp` is `null` when `ODIN_NS_TCP_ENABLED` is off; `certificate` is `null` without HTTPS.
- The answer holds nothing else (no version, name or address), is never cached by a proxy, and is worked out at most
  every 5 seconds, so asking often costs nothing.
- It is served by the management API, which starts only when the database is reachable: no answer at all means not
  ready (the DNS server may still be forwarding).

## Health checks and failover

Since 3.8.0, with freya-ns-api 2.20.0 (AES-43). **Monitoring → Health checks** (admins only): the policy (a switch, OFF
by default; the networks, the ports per kind and the zones the checks may reach; a private CA for internal HTTPS servers)
and the checks. Needs MongoDB as a replica set (as dynamic DNS; `install.sh update` makes a single-node one); not for
secondary zones. A check belongs to a name and type (A or AAAA) and checks every address of it (`tcp`, `http` or `https`).
An address is down after 3 failed checks in a row, up after 2 good ones; **the name server leaves a down address out of
its answers, unless every address is down: then it answers with all of them**. Loopback, link-local, cloud metadata and
this server's own addresses are never checked. The answers change at the next zone refresh (`ODIN_NS_ZONE_REFRESH`,
10 s): keep the TTL of a checked name low (30 to 60 s). Also limit the server's outgoing traffic with a firewall. The
details of the API are in freya-ns-api's README (*Health checks*).

## API tokens

Scripts and secondary servers use an **API token** instead of a person's password. Every user makes their own
under Account > *API tokens*: a name, what it may do (read or change the zones, read or change the blocking, read
the monitoring, and for admins the export of a secondary), optionally one zone only and the networks it may come
from, and when it ends (at most a year). A token for one zone reaches nothing else: it can not also read the
blocking or the monitoring, or export (the dialog does not offer it). It is shown once, with a copy button; the server keeps only a hash. Send it
as `Authorization: Bearer odin_...` to the [management API](#management-api).

A token may do what it allows **and** its owner may do at the time; it never does what only an admin may do (users,
settings, the service pages of Odin), except the export, and it can not make tokens. Changing the password, being
deactivated, and *Sign out everywhere* on the Account page end every token of the user; a plain sign-out does not.
An admin sees and revokes the tokens of every user under Users > *Tokens*. Making, revoking and refused tokens are in
the [audit trail](#audit-trail).

## Audit trail

Service > Audit (for the roles of `ODIN_AUDIT_ROLES`, admins by default) shows who changed what, when, from
which address, and how it ended. Every change is written there **before** it is made: of the zones, records and
blocking, the users and their passwords, the settings, the certificate, an import or export, the synchronization
(also when it runs by itself), a lost-password mail and its link, a call of a plugin, the DNS cache, and the
scheduled download of a block list (when its event can not be written, the download waits 15 minutes). If the event
can not be written, the change is refused and nothing is changed. The sign-ins are recorded too.

Only the names of the fields that were sent are kept, with a few harmless values (a TTL, a record type, a role, a
name). Passwords, keys, tokens, the values of settings and the data of records never are: a TXT record can hold a
verification token. "Unknown" means the server stopped while making the change; it may or may not have happened.
The events are kept for `ODIN_AUDIT_RETENTION_DAYS` (365 by default) and can not be changed or deleted from the
interface. The API is `GET /api/audit` of freya-ns-api.

## Logs

When logging is enabled, three files are written per day to the log folder:
`log-<date>.log` (general), `error-<date>.log` (failures) and
`security-<date>.log` (logins and every change to a user). Changes to zones and
records, and every (re)load of the zones by the DNS server, are written to the
general log.

## Tests

```
npm test
```

The tests ask a DNS server on a local port for the names of zones, standalone
records and blocked names that are held in memory, and change the settings in a
temporary file; they need no database.

## Project layout

| Path | Contents |
| --- | --- |
| `server.js` | Entry point: starts the DNS server, the management API and the user interface |
| `config/` | Configuration: the settings, their defaults, and the file the admins save them to |
| `services/serverService/blockService.js` | The blocking: loading the lists and rules from MongoDB, answering from memory, and the refresh of the lists |
| `services/serverService/queryLogService.js` | Reports the answered queries to the monitoring |
| `services/serverService/zoneService.js` | The own zones and standalone records: loading from MongoDB and answering from memory |
| `services/serverService/searchService.js` | Upstream lookups, their DNSSEC check and the in-memory cache |
| `services/serverService/statusService.js` | Counters of the DNS server and their history, for the dashboard |
| `services/serverService/buildInfo.js` | The build number of the running server |
| `services/apiService/apiService.js` | Database connection, start and stop of the management API, logging |
| `services/apiService/serviceRoutes.js` | The `/api/service` endpoints |
| `services/serverService/syncService.js` | The synchronization with a primary server |
| `services/serverService/mailService.js` | Sending e-mails, and the notifications |
| `services/serverService/passwordResetService.js` | The lost password links |
| `services/pluginService/pluginService.js` | Loads the plugins |
| `plugins/` | The plugins; `example` is one to start from |
| `services/apiService/migration.js` | Carries the data of the releases before 2.3.0 over |
| `services/uiService/uiService.js` | Serves the user interface |
| `install/` | The installers for Linux (`install.sh`) and Windows (`install.ps1`), and what they share: the launcher of the service and the writer of the settings |
| `ui/` | The user interface: page, theme and scripts |
| `docs/screenshots/` | Screenshots of the user interface |
| `test/` | Tests |

## Automatic deployment of a test server

For a server that follows a branch through Gitea Actions (the `deploy-*` jobs of `.gitea/workflows/ci.yml`). Not for production.

Once on the server, which already runs Odin (`install.sh install`), with the project in the current folder:

```sh
sudo bash install/setup-ci-deploy.sh --repo https://your.git.server/owner/odin-ns-manager.git --branch develop
```

It asks for a read-only repository token and for an admin account of this test server (without two-factor sign-in), both kept where only root reads them. It lets the user `gitea-runner` run exactly one command as root, `odin-deploy`, which takes a commit on its standard input. The command refuses a commit that is not on the branch, is older than the running one, or has no passed `test` job in Gitea. The packages are installed by the user `odin-build` without their install scripts, and nothing that was fetched runs as root. Afterwards it checks that the commit runs and that the account can read the users, at `http://127.0.0.1:45451` unless `--check-url` says otherwise. Run the setup again when `install.sh`, `odin-deploy` or `check-deploy.js` change.

There is no automatic rollback: the version before stays in `/opt/odin-ns-manager.previous`, and the log of the update says how to go back.

## Release notes

### 3.9.0

- **Theme Console** (AES-124): the look of the Aesir product page: near-black blue and cyan, or a light variant with the same
  cyan. Record types and modes are small mono tags; the result of a lookup and the log are windows with a title bar. It is
  chosen on the Account page like the other themes (it is **not** the default) and is dark until a mode is chosen. The name
  and the description are in all 39 languages; a test checks that every theme is complete.
- The hint of "Switch on at" now quotes the word of the Active checkbox exactly in 23 languages (AES-123).
- Packages: athena-ui-js 2.19.0 (the window, tag and status parts); freya-ns-api, njord-ns-server and bragi-ns-client unchanged.

Upgrading from 3.8.0: nothing changes until a user chooses the Console theme.

### 3.8.0

- **Health checks and failover** (AES-43, freya-ns-api 2.20.0): Monitoring → Health checks (admins only). A check
  watches every address of a name (TCP, HTTP or HTTPS); an address that is down is left out of the answers, unless
  every address of the name is down: then all of them are answered. Off by default; checks reach only the networks,
  ports and zones an admin lists. See [Health checks and failover](#health-checks-and-failover).
- A secondary zone (a copy of another server's zone) is always answered as transferred.
- The new texts are machine-written in 38 languages (native-speaker review: AES-111).
- Packages: freya-ns-api 2.20.0, njord-ns-server 2.9.0, bragi-ns-client 2.2.0.

Upgrading from 3.7.1: nothing changes until an admin switches the health checks on. They need MongoDB as a replica set
(an install made by `install.sh` has one; `install.sh update` makes one): on a standalone MongoDB the page shows the
policy but it can not be saved. Keep the TTL of a checked name low (30 to 60 s). The checks and their policy are not in
the backup yet (AES-125).

### 3.7.1

- Languages (AES-121): the texts of 3.7.0 (dynamic DNS, mail records, records on a schedule, bulk work, CSV import,
  templates) are translated in 38 languages (machine wording, to be read by native speakers).
- **A zone file import keeps what the file can not say** (AES-122, freya-ns-api 2.19.2): importing a zone file with
  *overwrite* keeps a record that was switched off by hand switched off, and keeps its planned start and end; the TTL
  follows the file.
- Packages: freya-ns-api 2.19.2, njord-ns-server 2.9.0, bragi-ns-client 2.2.0.

Upgrading from 3.7.0: nothing to do.

### 3.7.0

- **Dynamic DNS** (AES-38, freya-ns-api 2.18.0): *Dynamic DNS updates* (`ODIN_DYNDNS_ENABLED`, off by default) and the
  *Dynamic DNS* card of the zone page for admins. See [Dynamic DNS](#dynamic-dns).
- **Mail records** (AES-41, freya-ns-api 2.18.0): SPF, DMARC and DKIM values are checked while they are typed in the record dialog, and *Build the value* writes them from a small form; the zone checks report the saved ones (two SPF records, `+all`, more than 10 lookups, weak DKIM keys). See [Own zones](#own-zones).
- **Records on a schedule, TTL presets** (AES-42, freya-ns-api 2.19.0): *Switch on at* and *Switch off at* in the record dialog ("this name points here until Friday"); the server does it within a minute, as a change of the zone (the serial rises, secondaries follow), and the list shows what is planned. Buttons under the TTL fill in 5 min, 1 hour, 1 day or the default. The zone checks report a TTL under 300 s that has stayed for a week (`ttl-low`).
- **MongoDB as a single-node replica set** (AES-38): the Linux installer sets its own MongoDB up so; every change of a
  zone is then one transaction, and the DNS server reads each zone at one moment.
- **Bulk work, CSV import and templates** (AES-40): choose records and set the TTL, switch them on or off, move them to
  another zone or delete them together; *Import CSV* and *Add from a template* (web, mail) on the zone page.

Upgrading from 3.6.0:

- `install.sh update` asks to make the installer's MongoDB a replica set and restarts it once (a few seconds of no
  answers from the DNS server). Answer no to keep it as it is: everything but dynamic DNS works as before.

### 3.6.0

- **Conditional forwarding** (AES-44): the setting *Domains with their own upstream servers* (`ODIN_NS_FORWARD`, e.g. `corp.example=10.0.0.53;10.0.0.54,10.in-addr.arpa=192.168.1.1`) sends a domain, and the names below it, to servers of its own; the rest goes to the upstream servers as before. The most specific domain wins, the zones of this server come first, and a name whose servers do not answer fails: it is never sent to the default upstream. These answers are not checked with DNSSEC. See [Conditional forwarding](#conditional-forwarding).
- **A wrong rule setting is never guessed at**: one wrong entry, a duplicate, or a settings file that cannot be read makes every forwarded name fail until it is set right, and the log says why.
- **Aliases follow the rules**: with rules set, a CNAME or DNAME is followed hop by hop, each name at its own route; a loop, or a chain of 8 names or more, fails the name.
- **Clients outside the recursion list** no longer cause a lookup at the upstream when an alias of one of your zones leads out of your zones: they get the alias as it is.
- **DNSSEC card: the DS question is opt-in** (`ODIN_NS_PARENT_DS_ZONES`, *Public zones whose parent may be asked for the DS record*): the question names the zone, so it is only asked for the zones you list (`*` lists all except private endings and forwarded domains).
- Packages: freya-ns-api 2.17.0, njord-ns-server 2.9.0, bragi-ns-client 2.2.0.

Upgrading from 3.5.0:

- The DNSSEC card of a signed zone shows *could not be asked* for the parent DS record until you list the zone (or `*`) in *Public zones whose parent may be asked for the DS record*. Nothing else changes for a zone.
- Nothing changes for forwarding until you set rules. Once you do, every query costs one more question to the upstream (the CNAME of the name) when it is not in the cache.

### 3.5.0

- **Reverse zones** (AES-39, freya-ns-api 2.17.0): *New reverse zone* on the Zones page makes the zone from a network (`192.168.1.0/24` becomes `1.168.192.in-addr.arpa`, IPv6 `2001:db8::/32` becomes `8.b.d.0.1.0.0.2.ip6.arpa`).
- **The PTR record with the address**: the record dialog has *Also create the PTR record* for A and AAAA records. The message says what became of it: created, no reverse zone here (and which one to create), already there, or the address has a PTR of another name (left as it is).
- **Zone checks**: an A or AAAA record without a PTR, a PTR of another name, and a PTR whose host has no such address are reported (only where both zones are on this server).
- Languages (AES-99, AES-110): the texts of DNSSEC, zone files, reverse zones and PTR are translated in 38 languages (machine wording, to be read by native speakers).
- Packages: freya-ns-api 2.17.0, njord-ns-server 2.9.0, bragi-ns-client 2.2.0.

Upgrading from 3.4.0: nothing to do.

### 3.4.0

- **DNSSEC signing of your own zones** (AES-34, AES-36), per zone and **off by default**: on the page of a zone, with the DS record for the registrar, the check whether the parent has it, a key change and switching off. ECDSA P-256, NSEC. See [Signing your own zones](#signing-your-own-zones).
- **DNSSEC validation for every record type** (AES-35): the forwarded answers of MX, TXT, NS, SRV, CAA, SOA, PTR, NAPTR, CNAME, DNAME, TLSA, SSHFP, SVCB and HTTPS are checked like the addresses (with *DNSSEC for forwarded answers* on). AD is set only for what was validated.
- **Zone files** (AES-37): import (with a preview) and export of a zone in the BIND text format (RFC 1035).
- Languages (AES-99): the interface is available in 39 languages. The new texts of DNSSEC and zone files are in English until they are translated.
- Packages: freya-ns-api 2.16.0, njord-ns-server 2.9.0, bragi-ns-client 2.2.0.

Upgrading from 3.3.0:

- Nothing changes for a zone until you switch DNSSEC on for it. The installers (`install.sh`, `install.ps1`) now make `ODIN_DNSSEC_KEY` for a new installation; for an **existing** installation add it yourself (`openssl rand -base64 32`) before you switch signing on, and keep a copy: without it the keys can not be read and the signed zone answers SERVFAIL.
- A **signed zone is not transferred** (AXFR/IXFR are refused), so secondaries of a zone you sign must be removed first or they serve it unsigned.
- With DNSSEC validation on, a bogus answer of a signed domain for MX, TXT and the other types is now a server failure, as for addresses.
- An automatic test deployment (AES-89) that uses `install/` needs the changed `install.sh`: copy `install/` to the servers and run `setup-ci-deploy.sh` again.

### 3.3.0

- **Delegation** (todo 3.4): `NS` records on a name below the apex of a zone delegate that name. Queries at or below it get a referral to those name servers, with the `A` / `AAAA` records the zone holds for them (glue). **Records that a zone holds below such a name are no longer answered** (they serve as glue only). The server does not follow the referral itself, also not for the clients of the resolver list.

### 3.2.1

- Import from Pi-hole: the choices of *What is here already* were shown without their text. The plugin has its own [README](plugins/pihole-import/README.md).

### 3.2.0

- **Import from Pi-hole**, a new plugin (`pihole-import`, add it to the plugins that run): takes over the local DNS records (A, AAAA, CNAME) of a Pi-hole 6 Teleporter backup, with a preview first. Records of a zone of this server go into that zone, so create the zone before importing. Nothing else of Pi-hole is imported, and Pi-hole 5 backups are not supported.
- For plugins: `api()` of the page sends a `File` as it is.
- Packages: freya-ns-api 2.15.1, njord-ns-server 2.7.0, which no longer bring `bunyan` and the old `mv`, `rimraf` and `glob` (AES-107).

### 3.1.0

- **Norse theme** (AES-106): runes, carved frames and a god for every page. Not tried in Firefox or Safari.
- **CAA records** (todo 1.7): the Certificate page shows which authority may issue for each name of the certificate, warns when a record would stop the renewal, and adds a record that restricts a name to Let's Encrypt (and, if wanted, to this server's account) when asked to.
- **acme-dns endpoint** (todo 1.8): with `ODIN_ACMEDNS_ZONE` set, certbot, lego, acme.sh, Caddy and Traefik can prove names through a zone of this server (`/api/acme-dns`). It needs HTTPS unless plain HTTP is allowed by `ODIN_ACMEDNS_ALLOW_HTTP`.
- **Import dry run** in the API: `POST /api/backup/import?dryRun=true` reports what an import would do and writes nothing.
- Security: without `ODIN_SECRET` (or with `Test`) the login tokens are signed with a random key that is new at every start, so everybody signs in again after a restart (AES-103). The installer sets one.
- Packages: freya-ns-api 2.15.0, njord-ns-server 2.6.1, bragi-ns-client 2.1.1, athena-ui-js 2.17.1.

### 3.0.0

#### Breaking change: plugins

- **jQuery is gone** (ATH-17). The page of a plugin gets a plain DOM element, and the building blocks in `ui` return DOM elements. A plugin written for 2.x has to be changed: see [Moving a plugin from Odin 2.x](docs/plugins.md#moving-a-plugin-from-odin-2x). The bundled `heimdall` and `example` plugins are changed.

#### Changed

- Athena UI 2.16.0: on touch screens every control is at least 44 x 44 px.
- The elements of the pages are made with Athena's `el()`, which refuses unsafe addresses.

### 2.21.1

- Automatic deployment of test servers from Gitea Actions (`install/setup-ci-deploy.sh`, `install.sh update --prebuilt`).

### 2.21.0

#### New features

- **More record types** (todo 4.1): CAA, TLSA, SSHFP, NAPTR, SVCB, HTTPS and DNAME, each with its own fields in the record dialog, and any other data type as hex (RFC 3597), so a zone taken from elsewhere keeps everything. They are answered, carried by zone transfers, kept in secondary zones (before, these were skipped), and forwarded: HTTPS, CAA and the rest asked of the upstream are answered (before: NOTIMP). DNAME redirects the names below it. The lookup page asks for them too, and shows them as a zone file does. Needs njord-ns-server 2.6.0 and freya-ns-api 2.14.0.

### 2.20.0

#### New features

- **Secondary zones** (AES-28): this server can keep copies of the zones of another name server (BIND, Knot, another Odin) with AXFR and IXFR, TSIG-signed, at once on its NOTIFY, and answer for them; the copies are read-only, deletions on the primary are applied, an expired copy is no longer answered. Checked with BIND 9.18 as the primary: the first AXFR, then a change made with `nsupdate` arrived as an IXFR within a second of BIND's NOTIFY. See [Secondary zones](#secondary-zones). Needs njord-ns-server 2.5.0 and freya-ns-api 2.13.0.

#### Changed

- A NOTIFY sent to this server is answered REFUSED (before: NOTIMP), unless it comes from the primary of a secondary zone.
- A zone transfer must be signed with the key of the secondaries (`ODIN_NS_TRANSFER_KEY_*`) itself: this server now also knows the key of its own primary, and a transfer signed with that one is refused.
- The NOTIFY this server sends to its secondaries is signed with that key when it is set (a BIND secondary logs `received notify ... TSIG`).
- A key of the secondaries set by half (a name without a secret, or the other way) refuses every transfer; before, the transfers went unsigned. The dashboard shows it.

### 2.19.0

#### New features

- **NOTIFY and IXFR** (AES-28): the secondaries of `ODIN_NS_NOTIFY` are told at once when a zone gets a new serial (and about every zone after a start), with the SOA in the message; an IXFR gets only the changes since the secondary's serial, from the last 20 versions kept in memory, the SOA alone when it is up to date, the whole zone otherwise. Checked with a BIND 9.18 secondary: a change arrived as an 8-record IXFR a moment after the NOTIFY. See [Zone transfers](#zone-transfers).

#### Fixed

- **Other operations than questions** (UPDATE, NOTIFY, STATUS) were answered as if they were questions; they are answered NOTIMP now.

### 2.18.0

Needs njord-ns-server 2.4.0 (installed with it).

#### New features

- **Zone transfers** (AES-27): secondary name servers can copy the zones (AXFR; IXFR is answered with the whole zone). Closed by default: only the addresses of `ODIN_NS_TRANSFER_ALLOWED`, only over TCP, and with a TSIG key set (`ODIN_NS_TRANSFER_KEY_*`) only when the request is signed with it; every message of the answer is signed. Each transfer is in the security log. Any signed query is answered signed, and one with an unknown key or a wrong signature gets NOTAUTH. Checked with a BIND 9.18 secondary. See [Zone transfers](#zone-transfers).

#### Fixed

- **Negative answers of the own zones** (AES-26): NXDOMAIN and NODATA carry the SOA record of the zone in the authority section, with the negative TTL (RFC 2308), so resolvers cache them; before, they had no authority section and were asked again at once. A dangling CNAME inside the zones answers NXDOMAIN (RFC 6604). RA is cleared for a client that may not use the recursion. See [Own zones](#own-zones).

### 2.17.1

#### Fixed

- **CNAME cloaking** (AES-49): a forwarded name that is an alias of a blocked name, at any link of the chain, is blocked too: before, it was answered with the address of the blocked name. The chain is asked of the upstream next to the lookup, while blocking is on, and is in the cache with the answer; the query log marks it blocked. When the upstream fails the question for the chain (not "no CNAME"), the answer is SERVFAIL while blocking is on, and the next question asks again. See [Blocking](#blocking).
- **The AD bit** (AES-92, njord-ns-server 2.3.0): every answer copied the AD bit of the question, so a client that set it (`dig` does by default) was told that data nobody validated is authentic. Now AD is set only for a forwarded answer whose addresses DNSSEC validated (setting *DNSSEC for forwarded addresses*), and only for a client that asked for it (AD or DO). The own zones are not signed and never have it.

### 2.17.0

#### New

- **Limits of DNS over TCP and EDNS0** (AES-30, needs njord-ns-server 2.2.0): caps on TCP connections in all and per client, an idle timeout, a deadline for a question to arrive whole (slowloris), a lifetime and a question limit per connection, and a limit on unread answers, all in the new *DNS over TCP* settings (they take effect at a restart). Answers to a question with EDNS0 carry an OPT record (UDP size 1232), also when cut short to TC for UDP; an unknown EDNS version is answered BADVERS, a wrong OPT record FORMERR. The Service page shows what the limits did. The idle timeout of a TCP connection goes from 30 to 10 seconds.
- **Restart now** (AES-61): the Settings page restarts the server when saved settings wait for a restart, where systemd or OpenRC starts it again (`POST /api/service/restart`, admins, audited). See [Settings](#settings).
- **Zone checks** (AES-32, needs freya-ns-api 2.12.0): the Zones page counts the problems of each zone, and the zone's page lists them: no NS record (an *Add NS* button adds it), a name server that is a CNAME, or a name server in a zone of this server without an address (*Add A record* opens the record dialog filled in). Names outside the zones of this server are not looked up.
- **Health** (AES-57): `GET /health` for a load balancer or a monitor: the DNS sockets, the database and the HTTPS certificate, 503 when a part fails. See [Health](#health).

#### Changed

- CI: the MongoDB service image is pinned by digest (AES-77); minimatch 11.0.10 under nodemon, a development dependency (AES-80).
- README: [Which versions belong together](#which-versions-belong-together), the packages each release of Odin ships (AES-63).

### 2.16.0

#### New

- **Two-factor sign-in** (AES-19, freya-ns-api 2.11.0): codes of an authenticator app and recovery codes, set up under Account; the second step at sign-in; the reset of another user's on the Users page (it says how many API tokens of theirs stay valid, and can revoke them); `scripts/reset-2fa.js` and `scripts/rotate-totp-key.js` on the server. See [Two-factor sign-in](#two-factor-sign-in).
- Setting **Admins must use two-factor sign-in** (`ODIN_TOTP_REQUIRED_FOR_ADMINS`, off).
- The Users page marks the users with two-factor sign-in.

#### Upgrading

- Nothing changes until `FREYA_TOTP_KEY` is in `odin.env`. Then back up `odin.env` together with the database.

### 2.15.0

#### New

- **The session of the interface is an HttpOnly cookie** (AES-17, freya-ns-api 2.10.0) instead of a token in the tab's storage: a script in the page can no longer read it. Changes need the CSRF header and this server's own address; a reload keeps you signed in. See [Signing in](#signing-in).
- Setting **Address of this server in the browser** (`ODIN_PUBLIC_ORIGIN`).

#### Upgrading

- Sign in again after the update (an open tab keeps working until its old session ends, at most an hour).
- **Behind a reverse proxy that does HTTPS**: set `ODIN_TRUSTED_PROXIES` to the proxy (so the forwarded scheme and host are believed) or `ODIN_PUBLIC_ORIGIN` to the address you open; otherwise the changes made in the browser are refused as coming from another site.
- Scripts with `Authorization: Bearer` are not affected.

### 2.14.0

#### New

- **API tokens** (AES-20, freya-ns-api 2.9.0): Account > *API tokens* makes named tokens for scripts and secondaries, with what they may do, an end (at most a year), optionally one zone and some networks; shown once. Users > *Tokens* lets an admin see and revoke them. *Sign out everywhere* on the Account page also ends the tokens. See [API tokens](#api-tokens).
- **A secondary synchronizes with an API token** (`ODIN_SYNC_TOKEN`, scope `backup:export`) instead of an admin password of the primary. The Synchronization page shows how it signs in and warns 14 days before the token ends.

#### Changed

- Odin's own routes (`/api/service/...`) refuse API tokens: they are for the user interface.

#### Upgrading

- Nothing has to change: a secondary with a user and password keeps working. To move it to a token: on the primary, Account > API tokens > New token with *Export*; on the secondary, set *API token of the primary* and clear the user and password.

### 2.13.1

#### Fixed

- **After the update to 2.13.0 the admins of an existing installation acted as readers** ("You are not allowed to do this" on the Users page), and users of the older version saw no zones: Odin did not run the start-up step of freya 2.8.0 that counts the admins, turns `user` into `reader` and keeps the zone access of the existing users. 2.13.1 runs it at every start; nothing to do but update.
- **An update now installs the packages again when they changed.** The installers installed the packages only when there were none, so the update to 2.13.0 kept freya-ns-api 2.7.0 and the management API did not start ("Cannot find module ... auditService"; the DNS server kept working). Now an update runs `npm ci` whenever `package-lock.json` differs from the one the packages came from (its SHA-256 is kept in `node_modules/.odin-packages`).

#### Upgrading

- A server still on 2.13.0 without its API: run `cd /opt/odin-ns-manager && sudo npm ci --omit=dev --no-audit --no-fund && sudo chown -R root:root /opt/odin-ns-manager && sudo systemctl restart odin-ns-manager` once, or update to 2.13.1 with the installer of 2.13.1.

### 2.13.0

#### New

- **Audit trail** (Service > Audit, AES-22). Every change is written there before it is made: of the zones, records and blocking, the users and passwords, the settings, the certificate, an import or export, the synchronization, a lost-password mail, a plugin call, the DNS cache, and the scheduled block-list downloads. If the event can not be written, the change is refused and nothing changes. Sign-ins are recorded too. No password, key, token or record value is stored. Settings `ODIN_AUDIT_RETENTION_DAYS` (365) and `ODIN_AUDIT_ROLES` (admin). See [Audit trail](#audit-trail).
- **Roles admin, editor, reader and zone access per user** (AES-21). On the Users page an admin gives each user access to every zone (none, read, edit) or to single zones; the interface only offers what the user may do, and the server checks all of it. See [Users and what they may do](#users-and-what-they-may-do).
- **The last admin is protected**, also against two changes at once; an admin change cut short shows "admin change not finished" (acts as a reader until saved again).
- Plugins: roles `editor` and `reader`, and `api.can()` to check zone access.

#### Upgrading

- Nothing to do by hand. At the first start, users with role `user` become readers, and every existing user keeps exactly the zone access they had. Role settings naming `user` are read as `reader`.
- **A user created after the update sees no zone** until an admin gives access in Service > Users.
- An admin can not change their own role; a change of role signs the user out.
- freya-ns-api 2.8.0.

### 2.12.0

#### Security

- **Lost password links survive a restart and are used once.** A link is stored only as a hash in MongoDB (collection `passwordresets`), works for **30 minutes** (was an hour, in memory), can be used once (also when it is sent twice at the same moment), and ends when the password is changed in any way. Two different links of one account used at the same moment can no longer overwrite each other's password. The token is sent in the body of the requests, not in the address, which a proxy in front logs (AES-23).
- **Failed sign-ins are limited** (freya-ns-api 2.7.0): per account from one address, per account from everywhere and per address. While an account waits, the sign-in answers like a wrong password, also for the right one, so the waits tell nothing about which accounts exist; an address that tried too many accounts gets "Too many failed sign-ins" with the time to wait (AES-18).
- **Block lists are downloaded from public addresses only** (freya-ns-api 2.7.0), with a time limit, at most 3 redirects and a size limit that also counts unpacked data. Their addresses are shortened in the logs and for users who may not change them, because an address can hold a download token (AES-24).
- Dependencies updated (node-forge 1.4.4, mongoose 9.13.1, mssql 12.8.4, nodemailer 10.6.3, router 2.3.0, jquery 4.1.0, freya-ns-api 2.7.0); `npm audit` of the production dependencies: 0.

#### New

- Setting **Networks of your own that may serve block lists** (Blocking, `ODIN_NS_BLOCKLIST_ALLOW_NETWORKS`).
- Setting **Reverse proxies in front of this server** (Management API, `ODIN_TRUSTED_PROXIES`): only from these is `X-Forwarded-For` believed.

#### Changed

- The boxes inside a page and the note of the dashboard use Athena's alert and note, with their colours in light and dark (AES-83).
- The repository no longer carries `node_modules`: the installer runs `npm install` (AES-65). Tests run on Gitea Actions with MongoDB and an `npm audit` report.
- Off Windows the default log folder is `<temp>/odin-ns-manager/logs` (it was a Windows path); the installers set their own folder, as before (AES-86).

#### Upgrading from 2.11.1

- **The server needs `registry.npmjs.org`** during the update: the update removes the old `node_modules` from the repository and the installer installs them (`install.sh` / `install.ps1` run `npm install --omit=dev` when they are missing). An instance updated with a bare `git pull` must run `npm install --omit=dev` itself before it starts.
- **Block lists from your own network** stop downloading ("not a public address") until you add the network in **Networks of your own that may serve block lists**, e.g. `192.168.2.0/24`.
- **Behind a reverse proxy** add its address in **Reverse proxies in front of this server**, or every client counts as the proxy for the sign-in limits.
- Lost password links mailed before the update stop working: ask for a new one.

### 2.11.1

#### Fixed

- The confirmation dialogs of delete actions focus **Cancel**, so pressing Enter does not delete (AES-81).

#### Changed

- The user interface library, Athena UI, is updated from 2.13.0 to 2.14.0 (through 2.13.1). Nothing you see changes: the new library parts are not used yet.
- No upgrade steps: no setting or data changes.

### 2.11.0

#### New

- A third theme, **Bridge**, inspired by LCARS: swept frames, pill buttons and, from 1000 pixels, the menu in a rail at the side. It is dark until a mode is chosen, and nobody gets it without choosing it. It is chosen in the appearance menu.

#### Changed

- Phones and touch screens: the values of the settings are shown without scrolling sideways; buttons, fields, tabs and menu entries are at least 44 pixels; fields have 16 pixel text, so iOS does not zoom in when one gets the focus.
- The user interface library, Athena UI, is updated from 2.10.0 to 2.13.0. The bottom tabs on a phone stay equally wide.

Checked in headless Chromium only: not tried on real devices, in Safari, in Firefox or with screen readers.

#### Upgrading from 2.10.1

Nothing to do: no setting, data or installer changes.

### 2.10.1

#### Changed

- The user interface library, Athena UI, is updated from 2.7.0 to 2.10.0. The pages of Odin look and work as before.
- It brings one stricter check with it: an address that starts with a slash and a backslash is no longer taken for a path of this server.

#### Upgrading from 2.10.0

Nothing to do: no setting, data or installer changes.

### 2.10.0

#### Security

- **Rate limiting of the answers** (UDP): identical answers to one client network are limited per second, the surplus is dropped or answered with a short "ask again over TCP" (slip), "no such name" and REFUSED answers are limited too, and an answer that does not fit in a UDP packet is cut to a truncated one. The clients of the resolver list, TCP and this machine are not limited. See [Rate limiting](#rate-limiting). On by default (20 identical answers per second per client network): if a public client network legitimately asks the same name more often, raise `ODIN_NS_RATE_LIMIT_PER_SECOND`.
- A question packet that was cut off could have confused the reading of the EDNS0 option; it is read with bounds checks (the tests send such packets to the running server).

#### New

- **DNS validation through RFC 2136 + TSIG** and **through your own program**: two more places where the TXT record of the Let's Encrypt DNS challenge can be written (freya-ns-api 2.6.0). With `rfc2136` any
  name server that takes dynamic updates (BIND, Knot, PowerDNS ...) is updated with a signed DNS UPDATE; the settings are the name server, the zone and the key (the secret is write-only).
  With `hook` a program of the administrator sets and removes the record: its path is **environment only** (`ODIN_ACME_HOOK`) and the settings page cannot change it.
  The Test button of the Certificate page works with both.

#### Upgrading from 2.9.0

- Nothing changes unless you choose one of the new providers.

### 2.9.0

#### Security

- **No open resolver.** Names that are not in your own zones are answered only to the clients of `ODIN_NS_RECURSION_ALLOWED` (default: loopback and private networks); others get `REFUSED`. Own zones stay open to everybody. See [Who may use the resolver](#who-may-use-the-resolver). **Check this when upgrading** if clients with public addresses use this server.
- The settings file is written readable by its owner only; it holds passwords and tokens.

#### New

- **Let's Encrypt with DNS validation** (needs freya-ns-api 2.4.0): wildcard names and no port 80, through a zone of this server, a CNAME at any DNS host, or Cloudflare. The Certificate page shows how the names are proven and the CNAME records to add.
- **Test button** on the Certificate page: a whole order against the Let's Encrypt staging authority with the real settings, step by step, nothing installed (freya-ns-api 2.5.0).
- **Certificate alerts**: the metrics `aesir.certificate.days_left` and `aesir.certificate.renewal_failing`, and a mail when a renewal fails or fewer than 14 days are left.
- The dashboard counts refused queries; the Heimdall metric `aesir.dns.queries` has the kind `refused`.

### 2.8.1

#### Changed

- **Athena UI 2.7.** Nothing of the pages changes: the library now keeps room for a chart legend, draws no gap under a chart and ships the page-header and field fixes
  that this application did not need a workaround for. The dependency is `^2.7.0`.

### 2.8.0

#### Changed

- **The user interface is built on Athena UI 2.6.** The workarounds that the manager had written around the missing parts of Athena UI are gone
  (about 40 lines of script and 80 of the stylesheet): the menu switches between the bar and the tabs by the option `breakpoint` (1000 pixels, as
  before) instead of its own listener and a rebuild, the tables of a phone are drawn by the option `stack` of Athena UI, and the label of the
  value field of a record no longer has to answer for the empty form.
- **Notices are at the bottom right** (above the tabs on a phone). At the top right they covered the buttons of a page, like Add zone, for
  six seconds after every save.
- **The graphs of the dashboard have no dots** on their lines, so a window that is half filled looks like a full one, the time in the table of values
  is short ("Nov 20, 11:17:57 AM") and the graphs can be read with the keyboard: the arrow keys move from value to value, Home and End go to the first
  and the last, Esc hides the value. A value that stands alone between two gaps has a tooltip of its own.

#### Upgrading from 2.7.0

- Update and restart; nothing has to be changed. Reload the page in the browser once (Ctrl+F5) so it does not keep the old stylesheet.

### 2.7.0

#### Changed

- **The user interface is built on Athena UI 2.4** (it was 1.x). What you see is the same, what is different is underneath: dialogs are native
  `<dialog>` elements (the browser traps the focus, closes them with Esc and draws the backdrop), the dropdown of the appearance menu is a native
  popover, nothing writes an inline style any more (the content security policy of the interface had to be worked around for Athena UI 1.x), and
  the plain controls come back as elements, which the manager wraps in jQuery as before. The plugin API is unchanged: `$page` is still a jQuery element
  and `ui` has the same functions.
- The stylesheet follows: the rules for the old dialog backdrop are gone, the dialog is styled as `dialog.dialog` with the padding of `.dialog-inner`.
- **The manager's own copies of what Athena UI has are gone** (about 400 lines of the interface and 160 of its stylesheet): the theme and mode
  (`createThemeManager`, the same saved choice), the menu (`generateMenu`: a bar in the header, tabs at the bottom of the screen below 1000 pixels), the forms
  (`generateForm` and `showFormDialog`: fields that depend on others, nested names, the messages of the API at their fields), the tables (`generateTable`) and the
  line charts (`generateChart`: a line breaks where nothing was measured, the axis is the whole range that was asked for, a table of the values below).
  The graphs show their values when a point is reached with Tab or the pointer; the arrow keys that moved the crosshair are gone.

#### Fixed

- **The form of a record had no label above the field for its value** (the address of an A record, the target of a CNAME ...): the label depends on the type, and was asked for before there was a type.

#### Upgrading from 2.6.1

- Update and restart; nothing has to be changed. Reload the page in the browser once (Ctrl+F5) so it does not keep the old stylesheet.

### 2.6.1

#### Fixed

- **A plugin could not start on an installation**: `EACCES: permission denied, mkdir '/opt/odin-ns-manager/plugins/heimdall/data'`. The data
  folder of a plugin (`api.dataFolder`) was made inside the plugin folder, which is part of the program and read-only for the service.
  It is now `plugin-data/<name>` next to `settings.json` (`/var/lib/odin-ns-manager/plugin-data/<name>` on an installation), readable by
  the service only. A plugin that already has a `data` folder of its own keeps using it.

#### Upgrading from 2.6.0

- Update and restart. The settings of the heimdall plugin were never saved on an installation (it could not start), so enter the address,
  the agent UID and the license key on its page once more.

### 2.6.0

#### Added

- **The plugin `heimdall`**: reports the server to a Heimdall Monitoring System
  as one of its agents. Metrics of the queries (by kind, as counters), the answer
  time, the memory, the zones, the blocking, the cache and the query log, and
  logs of changes and failures. It has a page of its own for the connection, and
  keeps the license key out of the interface and the log. The names and the
  clients of the queries are never sent. See
  [plugins/heimdall/README.md](plugins/heimdall/README.md).

#### Upgrading from 2.5.1

- There are no new dependencies. The plugin is off until `heimdall` is in
  *Plugins that run* (a restart is needed), and does nothing until it has an
  address, an agent UID and a license key.

### 2.5.1

#### Changed

- **New screenshots** of every page, made of the interface of 2.5: the light and
  the dark mode, the phone, and the Aesir theme.
- On a wide screen the tabs of the settings wrap into a second row instead of
  being scrolled sideways.

#### Upgrading from 2.5.0

- There are no new dependencies, and nothing has to be changed.

### 2.5.0

The user interface is reworked: a new icon, a new menu, themes, and more of
Athena UI in use.

#### Added

- **Themes.** The Default theme, which is the look of the earlier releases, and
  the new Aesir theme in navy, orange and grey. Both are made in a light and a
  dark mode, and the mode can follow the system. The choice is in the header
  and on the Account page, and is kept in the browser. See [Themes](#themes).
- **A new icon:** the rune Ansuz, the rune of the Aesir, as a flat icon.

#### Changed

- **A new menu.** A bar in the header with a dropdown for every group on a wide
  screen, and a bar of tabs at the bottom with sheets for the groups on a
  tablet and a phone, instead of the sidebar and its drawer.
- **More of Athena UI.** The buttons, badges, cards, figures of the dashboard,
  pagination, breadcrumbs, the fields of the forms and the dialogs of the forms
  are the ones of Athena UI, and the settings are in tabs. The pages are routed
  by its router. The stylesheet builds on its default theme.
- The page title shows the page that is open.

#### Not changed

- The tables with buttons and badges in their cells, and the graphs of the
  dashboard, are the manager's own: the table of Athena UI shows text only, and
  its graphs have no tooltip and no table of values.
- The API, the settings and the plugin API (`ui.card`, `ui.button`, ...) are
  the same.

#### Upgrading from 2.4.0

- There are no new dependencies, and nothing has to be changed.

### 2.4.0

Several servers can be kept in step, the server can send e-mails, and plugins
can extend it. Updates athena-ui-js to 1.0.0.

#### Added

- **Synchronization.** A secondary server copies the zones, records, blocking
  and, if wanted, the users of a primary on a schedule, through its export and
  import API. New Synchronization page. See [Synchronization](#synchronization).
- **E-mail.** SMTP settings with a test e-mail, notifications to the admins
  when the synchronization fails and when it works again, and lost password
  links on the sign in page. See [E-mail](#e-mail).
- **Plugins.** Folders in `plugins/` with their own API routes, pages in the
  menu, jobs and events, and a Plugins page. `plugins/example` is a plugin to
  start from. See [Plugins](#plugins) and [docs/plugins.md](docs/plugins.md).
- Secret settings, such as the SMTP password, can be changed on the Settings
  page; their values are never shown.

#### Changed

- athena-ui-js 0.4.1 → 1.0.0. The notices are its toasts, and the questions
  before a delete are its dialogs.
- New settings groups E-mail, Synchronization and Plugins; every setting has an
  `ODIN_*` variable.

#### Upgrading from 2.3.0

- Run `npm install`. Nothing has to be changed: the new features are off until
  they are set up.
- A plugin runs with the rights of the server. Enable only plugins you trust.

#### Not yet included

- The synchronization is one way and never deletes: what is deleted on the
  primary has to be deleted on the secondaries as well.
- The lost password links are kept in memory, so a restart makes them invalid.
- Zone transfers (AXFR) are refused, and responses have no authority section.

### 2.3.0

Updates freya-ns-api to 2.3.1 and bragi-ns-client to 2.1.0, and puts what they
brought to use.

#### Added

- **Monitoring.** The DNS server reports its queries to the monitoring of
  freya-ns-api. New Queries and Clients pages, and the most asked names, the
  most blocked names and the busiest clients on the dashboard. See
  [Monitoring](#monitoring).
- **Block rules.** Single domains blocked or allowed by hand, with or without
  the names below them, and a check that tells why a domain is blocked. The
  names of a block list can be looked through. See [Blocking](#blocking).
- **DNSSEC** for the forwarded addresses, with the validation of
  bragi-ns-client 2.1: `ODIN_NS_DNSSEC`. See [DNSSEC](#dnssec).
- **Backup page:** export and import of the zones, records, blocking and users.
- **HTTPS with Let's Encrypt**, certificates that are replaced without a
  restart, and a Certificate page. See [HTTPS](#https).
- **Swagger UI** of the API at `/api/docs`, linked from the menu.
- **New screenshots** of every page, in the light and the dark mode and on a phone.
- **Installers** for Debian, Ubuntu, Raspberry Pi OS, CentOS, Alpine and
  Windows, which also update and uninstall the service. See
  [Installing as a service](#installing-as-a-service).
- **A menu for every screen.** The menu is a sidebar, grouped by subject; on
  small screens it opens with a menu button, and the tables are readable on a
  phone without scrolling sideways.

#### Changed

- The standalone records and the blocking are the ones of freya-ns-api now,
  instead of our own: `/api/records` answers as before, `/api/blocklists` is
  replaced by `/api/blocking`.
- The switch of the blocking and the answer for a blocked name are kept in the
  database, and set on the Blocking page. `ODIN_NS_BLOCKING_ENABLED` and
  `ODIN_NS_BLOCK_MODE` are no longer settings.
- Block lists are changed by the roles in `ODIN_DNS_WRITE_ROLES`, not only by
  admins, and a new list is downloaded in the background.
- Every endpoint of the API needs a token, except the login, the docs and
  `/api/service/info`: `GET /api/` too.
- The certificate files of HTTPS are looked for in `sslcert/` of this project.
- The address of the Blocklists page is `#/blocking`; `#/blocklists` leads there.

#### Upgrading from 2.2.2

- Run `npm install`.
- The data is carried over at the first start, and the console says what was:
  the standalone records, the block lists (which are downloaded again), the
  allowed names (as rules that allow the name and what is below it), and what
  `ODIN_NS_BLOCKING_ENABLED` and `ODIN_NS_BLOCK_MODE` were set to. Remove those
  two variables afterwards.
- **A block list no longer blocks the names below its names.** A list that had
  this option needs a rule with "also for every name below the domain" for the
  domains that matter.
- A standalone record for a name inside a zone is no longer refused by the
  API; it is not served, as the zone answers the name.
- With HTTPS enabled: the key and the certificate in the folder of
  freya-ns-api are still found, but an update of the package removes them.
  Move them to `sslcert/server.key` and `sslcert/server.crt` of this project.
- A script that calls `/api/blocklists` has to move to `/api/blocking`, and a
  health check that calls `GET /api/` without a token to `/api/service/info`.
- The queries are recorded from now on, and kept for 30 days. Set
  `ODIN_NS_QUERY_LOG_ENABLED=false` if that is not wanted.

#### Not yet included

- Zone transfers (AXFR) are refused, and responses have no authority section.
- A name that is an alias (CNAME) of a blocked name is not blocked.
- DNSSEC is checked for A and AAAA only, and the own answers are not signed.

### 2.2.2

#### Added

- **Standalone records.** DNS records that belong to no zone: single names
  the server answers itself. Managed on the new Records page and through
  `/api/records`. See [Standalone records](#standalone-records).
- **Blocklists.** Lists of names that are not looked up, downloaded from
  their address: hosts files such as the one of StevenBlack, lists of names,
  and filter lists. With allowed names for the exceptions, a "Blocked" series
  on the dashboard, and the settings `ODIN_NS_BLOCKING_ENABLED`,
  `ODIN_NS_BLOCK_MODE` and `ODIN_NS_BLOCKLIST_REFRESH`. See
  [Blocklists](#blocklists).
- **Settings page.** Admins change the configuration of the server in the
  browser. The settings of the upstream, the cache and the refresh of the zones
  apply at once; the others after a restart. See [Settings](#settings).
- **Graphs on the dashboard.** The Status page is now the Dashboard, with the
  queries per minute, the average answer time, the memory and the cached
  answers of the last 15 minutes to 24 hours, kept up to date while it is open.
- **Build number** in the footer and on the dashboard. See
  [Build number](#build-number).
- **Account page** with the profile and the password as forms on the page.
  Admins can change their own username; the name at the top of the page leads
  to it.
- **Service endpoints:** `/api/service/metrics` and `/api/service/config`.

#### Changed

- The saved settings are read from `config/settings.json`, after the
  environment and before the defaults.
- A name with a standalone record is no longer forwarded.
- The database is also connected when only the blocking needs it.
- The address of the first page is `#/dashboard`; `#/status` leads there.

#### Upgrading from 2.2.0

- No data has to be migrated: the collections of the standalone records, the
  blocklists and the allowed names, and their indexes, are created on the
  first start.
- Nothing is blocked until a blocklist is added. Set
  `ODIN_NS_BLOCKING_ENABLED=false` to keep the blocking off altogether.
- `config/settings.json` is written when an admin saves a setting in the
  browser. The environment variables keep their precedence, so an installation
  that is configured by them behaves as before.
- The `status` screenshots and the `#/status` address are replaced by the
  dashboard.

#### Not yet included

- Zone transfers (AXFR) are refused, and responses have no authority section.
- A name that is an alias (CNAME) of a blocked name is not blocked.
- The server does not restart itself: the settings that need a restart wait
  for the next start of the service.

### 2.2.0

#### Added

- **Own zones.** The DNS server answers the names of the active zones and
  records in MongoDB itself, as authoritative answers: every record type of the
  API, the SOA record, CNAME chains, wildcard records, and "no such name" for
  the names that do not exist in a zone. Every other name is forwarded, as
  before. See [Own zones](#own-zones).
- **Zones kept in memory.** A query never waits for the database. A change made
  through the API is served when the request is done; other changes are picked
  up by the serial of the zone within `ODIN_NS_ZONE_REFRESH` seconds. When the
  database can not be read, the zones in memory are served on.
- **Management of zones and records** through the API (`/api/zones`), from
  freya-ns-api 2.2.0.
- **User interface** in the browser, built on athena-ui-js and jQuery: status,
  zones and records, lookup, users, logs and account. See
  [User interface](#user-interface).
- **Service endpoints** under `/api/service`: info, status, lookup, zone reload,
  cache clear and logs.
- **Settings:** `ODIN_NS_ZONES_ENABLED`, `ODIN_NS_ZONE_REFRESH`,
  `ODIN_DNS_WRITE_ROLES` and `ODIN_UI_ENABLED`.
- **Tests:** `npm test` checks the answers of the own zones over a real DNS
  server on a local port.

#### Changed

- freya-ns-api 2.0.0 → 2.2.0. New dependencies: athena-ui-js 0.4.1 and jQuery
  4.0.0. njord-ns-server is pinned to the npm registry with an `overrides`
  entry, as freya-ns-api asks for it from GitHub.
- The database is connected once at the start, for the zones and the API
  together. When it can not be reached, the DNS server runs as a forwarder only.
  The database is also used when `ODIN_API_ENABLED` is `false`, unless
  `ODIN_NS_ZONES_ENABLED` is `false` too.

#### Upgrading from 2.0.0

- No data has to be migrated: the `zones` and `records` collections and their
  indexes are created on the first start.
- The user interface is served on the port of the API by default. Set
  `ODIN_UI_ENABLED=false` to keep the API only.
- Names of an active zone are no longer forwarded. A zone that is created for a
  name that also exists elsewhere takes it over on this server; mark the zone
  inactive to forward its names again.

#### Not yet included

- Zone transfers (AXFR) are refused, and responses have no authority section.

### 2.0.0

- All packages updated; Node.js 22 or newer.
- freya-ns-api 2.0.0 as the management API: users, authentication, logging and
  the MongoDB connection.
- Unknown names forwarded to upstream DNS servers, with an in-memory cache of
  the answers, a negative cache, and one lookup per name and type.
- Every setting can be overridden with an `ODIN_*` environment variable.

## License

MIT
