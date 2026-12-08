// The pages of the user interface. Each one renders into the element it is given.

import { generateGrid, generateTabs, generateField } from '../vendor/athena-ui/athena-ui.js';
import { api, session, events, mustSetUpTwoFactor, isAdmin, canWriteDns, canEditZone, canMonitor } from './api.js';
import {
    el, control, button, select, table, pager, badge, activeBadge, notice, showError,
    formDialog, inlineForm, confirmDialog, fieldError, formatDate, formatDuration, formatBytes,
    PAGE_SIZE, link, banner, breadcrumbs, head, options, card, stat, searchBox, filter, activeFilter, append, fill, attr, on,
} from './ui.js';
import { THEMES, MODES, appearance, setTheme, setMode, onAppearanceChange } from './theme.js';
import { lineChart, formatNumber } from './charts.js';
import { topLists } from './monitoring.js';
import { tokensSection, userTokensDialog } from './tokens.js';
import { twoFactorSection, resetTwoFactorDialog } from './twofactor.js';

const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'PTR', 'SRV', 'TXT', 'CAA', 'TLSA', 'SSHFP', 'NAPTR', 'SVCB', 'HTTPS', 'DNAME'];
// a record of any other data type: its type as TYPE<n> or by its name, its data as hex (RFC 3597)
const OTHER_TYPE = 'OTHER';
const LOOKUP_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'PTR', 'SOA', 'SRV', 'TXT', 'CAA', 'DNAME', 'HTTPS', 'NAPTR', 'SSHFP', 'SVCB', 'TLSA'];

///--- Dashboard

const RANGES = [['15m', 'Last 15 minutes'], ['1h', 'Last hour'], ['6h', 'Last 6 hours'], ['24h', 'Last 24 hours']];
const REFRESH_SECONDS = 10;

const sum = (values) => values.reduce((total, value) => total + (value || 0), 0);

export function buildText(build) {
    if (!build?.number && !build?.commit) return null;
    return [build.number ? `build ${build.number}` : 'build', build.commit ? `(${build.commit})` : null].filter(Boolean).join(' ');
}

export function blockingBadge(blocking) {
    if (!blocking.enabled) return badge('Off');
    if (blocking.failing) return badge('Database not readable', 'danger');
    return blocking.names || blocking.rules ? badge('On', 'ok') : badge('Nothing to block', 'warn');
}

const DNSSEC_MODES = { off: 'Off', validate: 'Validated here', 'trust-ad': 'Trusting the upstream' };

export async function dashboard(pageEl) {
    const state = { range: '1h' };
    const tilesEl = generateGrid({ columns: 3, class: 'tiles' });
    const cardsEl = el('div', { class: 'cards state' });
    const topEl = el('div');

    const charts = {
        queries: lineChart({
            title: 'Queries',
            unit: 'per minute',
            // A series keeps its place, and so its color, when another one is added
            series: [{ key: 'own', name: 'Own zones and records' }, { key: 'forwarded', name: 'Forwarded' }, { key: 'failed', name: 'Failed' }, { key: 'blocked', name: 'Blocked' }],
        }),
        ms: lineChart({ title: 'Answer time', unit: 'milliseconds, average', series: [{ key: 'ms', name: 'Answer time (ms)' }] }),
        memory: lineChart({ title: 'Memory', unit: 'MB', series: [{ key: 'memory', name: 'Memory (MB)' }] }),
        cache: lineChart({ title: 'Cached answers', series: [{ key: 'cache', name: 'Cached answers' }], format: (value) => formatNumber(value, 0) }),
    };

    const showMetrics = (m) => {
        const perMinute = (counts) => counts.map((count) => (count * 60) / m.step);
        const own = m.zones.map((count, index) => count + m.records[index]);
        const frame = { from: m.from, to: m.to, t: m.t };
        charts.queries.update({
            ...frame,
            values: { own: perMinute(own), forwarded: perMinute(m.forwarded), failed: perMinute(m.failed), blocked: perMinute(m.blocked) },
        });
        charts.ms.update({ ...frame, values: { ms: m.ms } });
        charts.memory.update({ ...frame, values: { memory: m.memory.map((bytes) => (bytes === null ? null : bytes / 1024 / 1024)) } });
        charts.cache.update({ ...frame, values: { cache: m.cache } });

        const totals = { own: sum(own), forwarded: sum(m.forwarded), failed: sum(m.failed), blocked: sum(m.blocked), refused: sum(m.refused), limited: sum(m.limited) };
        const total = totals.own + totals.forwarded + totals.failed + totals.blocked + totals.refused + totals.limited;
        const share = (part) => (total ? `${formatNumber((part / total) * 100, 1)} % of the queries` : 'no queries yet');
        // The average of the answers, not of the samples
        const answered = m.ms.map((ms, index) => (ms === null ? 0 : own[index] + m.forwarded[index] + m.blocked[index]));
        const time = sum(answered) ? sum(m.ms.map((ms, index) => (ms || 0) * answered[index])) / sum(answered) : null;
        const period = RANGES.find(([value]) => value === m.range)[1].toLowerCase();

        fill(tilesEl, 
            stat('Queries', formatNumber(total, 0), period),
            stat('Own answers', formatNumber(totals.own, 0), share(totals.own)),
            stat('Forwarded', formatNumber(totals.forwarded, 0), share(totals.forwarded)),
            stat('Blocked', formatNumber(totals.blocked, 0), share(totals.blocked)),
            stat('Failed', formatNumber(totals.failed, 0), share(totals.failed)),
            stat('Refused', formatNumber(totals.refused, 0), share(totals.refused)),
            stat('Rate limited', formatNumber(totals.limited, 0), share(totals.limited)),
            stat('Average answer time', time === null ? '–' : `${formatNumber(time)} ms`, period)
        );
    };

    const showStatus = (s) => {
        const zones = s.zones;
        let zoneState = badge('Up to date', 'ok');
        if (!zones.enabled) zoneState = badge('Disabled');
        else if (zones.failing) zoneState = badge('Database not readable', 'danger');
        else if (!zones.watching) zoneState = badge('Not loaded', 'warn');

        fill(cardsEl, 
            card('Service', [
                ['Name', s.name],
                ['Version', s.version],
                ['Build', buildText(s.build)?.replace(/^build /, '') || '–'],
                ['Environment', s.type],
                ['Running for', formatDuration(s.uptime)],
                ['Started', formatDate(s.startedAt)],
                ['Node.js', s.node],
                ['Memory', formatBytes(s.memory)],
            ]),
            card('DNS server', [
                ['Listens on', el('span', { class: 'mono', text: `${s.dns.address}:${s.dns.port}` })],
                ['Transport', s.dns.tcp ? 'UDP and TCP' : 'UDP'],
                ['Queries since the start', s.dns.queries.total],
                ['From own zones', s.dns.queries.zones],
                ['From standalone records', s.dns.queries.records],
                ['Blocked', s.dns.queries.blocked],
                ['Forwarded', s.dns.queries.forwarded],
                ['Failed', s.dns.queries.failed],
                ['Refused (not allowed to use the resolver)', s.dns.queries.refused],
                ['Rate limited (dropped or cut short)', `${s.dns.queries.limited} (${s.dns.rateLimit.dropped} dropped, ${s.dns.rateLimit.slipped} "ask again over TCP", ${s.dns.rateLimit.truncated} too big for UDP)`],
                // the limits of DNS over TCP (AES-30)
                s.dns.tcp && s.dns.limits ? ['TCP connections', tcpLimitsText(s.dns.limits.tcp)] : null,
                s.dns.limits ? ['Wrong EDNS0 questions', `${s.dns.limits.edns.formerr} malformed (FORMERR), ${s.dns.limits.edns.badvers} of an unknown version (BADVERS)`] : null,
                // review AES-97 #3: a TSIG key set by half stops every transfer
                s.dns.transfers?.keyIncomplete ? ['Zone transfers', badge('Stopped: TSIG key set by half (settings)', 'danger')] : null,
                ['Resolver for', el('span', { class: 'mono break', text: s.dns.recursion.allowed.includes('0.0.0.0/0') || s.dns.recursion.allowed.includes('::/0') ? 'everybody (open resolver)' : `${s.dns.recursion.allowed.length} range(s): see the settings` })],
            ]),
            card(
                'Own zones and records',
                [
                    ['State', zoneState],
                    ['Zones served', zones.zones],
                    ['Records of the zones', zones.records],
                    ['Standalone records', zones.standalone],
                    ['Checked every', `${zones.refresh} s`],
                    ['Last check', formatDate(zones.checkedAt)],
                    ['Last change', formatDate(zones.changedAt)],
                ],
                isAdmin() && zones.enabled
                    ? button('Reload zones', async () => {
                        await api('POST', '/service/zones/reload');
                        notice('ok', 'The zones and records are reloaded from the database');
                        await load();
                    }, 'small')
                    : null
            ),
            ...(s.dns.secondary?.zones.length ? [secondaryCard(s.dns.secondary)] : []),
            card('Blocking', [
                ['State', blockingBadge(s.blocking)],
                ['Block lists in use', s.blocking.lists],
                ['Names of the lists', formatNumber(s.blocking.names, 0)],
                ['Rules set by hand', s.blocking.rules],
                ['Answer', s.blocking.mode === 'NXDOMAIN' ? 'No such name' : el('span', { class: 'mono', text: '0.0.0.0' })],
                ['Lists downloaded every', `${s.blocking.refresh} h`],
                ['Loaded', formatDate(s.blocking.loadedAt)],
            ], link('#/blocking', 'Blocking')),
            card('Monitoring', [
                ['Query log', !s.monitoring.enabled ? badge('Off') : s.monitoring.failing ? badge('Database not writable', 'danger') : s.monitoring.watching ? badge('On', 'ok') : badge('Not started', 'warn')],
                ['Queries recorded', formatNumber(s.monitoring.recorded, 0)],
                ['Waiting to be written', s.monitoring.waiting],
                ...(s.monitoring.dropped ? [['Lost', s.monitoring.dropped]] : []),
            ], canMonitor() ? link('#/queries', 'Query log') : null),
            card(
                'Forwarding',
                [
                    ['Upstream servers', el('span', { class: 'mono', text: s.upstream.join(', ') || 'of the system' })],
                    ['Cache', s.cache.enabled ? badge('On', 'ok') : badge('Off')],
                    ['Cached answers', `${s.cache.entries} of ${s.cache.max}`],
                    ['DNSSEC', s.dnssec.mode === 'off' ? badge('Off') : badge(DNSSEC_MODES[s.dnssec.mode] || s.dnssec.mode, 'ok')],
                    ...(s.dnssec.mode === 'off'
                        ? []
                        : [['Checked lookups', `${s.dnssec.secure} signed, ${s.dnssec.insecure} not signed, ${s.dnssec.bogus} refused`]]),
                ],
                isAdmin()
                    ? button('Clear cache', async () => {
                        const result = await api('POST', '/service/cache/clear');
                        notice('ok', `${result.cleared} cached answer(s) cleared`);
                        await load();
                    }, 'small')
                    : null
            )
        );
    };

    async function load() {
        const [s, m] = await Promise.all([api('GET', '/service/status'), api('GET', '/service/metrics', { query: { range: state.range } })]);
        showMetrics(m);
        showStatus(s);
        if (canMonitor()) topLists(topEl).catch(() => {});
    }

    const rangeEl = select(options(RANGES), state.range);
    on(attr(rangeEl, { 'aria-label': 'Period of the graphs' }), 'change', () => {
        state.range = rangeEl.value;
        load().catch(showError);
    });

    append(pageEl, 
        head('Dashboard', button('Refresh', load)),
        el('div', { class: 'toolbar' }, el('label', {}, 'Period', rangeEl)),
        tilesEl,
        el('div', { class: 'charts' }, Object.values(charts).map((chart) => chart.element)),
        topEl,
        cardsEl
    );
    await load();

    // Kept up to date for as long as the page is shown
    const timer = setInterval(() => {
        if (!pageEl.isConnected) clearInterval(timer);
        else if (!document.hidden) load().catch(() => {});
    }, REFRESH_SECONDS * 1000);
}

///--- Zones

export async function zones(pageEl, zoneId) {
    if (zoneId) return zoneRecords(pageEl, zoneId);

    const state = { page: 1, q: '', active: '' };
    const listEl = el('div');
    const write = canWriteDns();

    const load = async () => {
        const result = await api('GET', '/zones', {
            query: { page: state.page, limit: PAGE_SIZE, q: state.q, active: state.active, sort: 'name', checks: 'true' },
        });
        if (result.page > result.pages && result.pages > 0) {
            state.page = result.pages;
            return load();
        }
        fill(listEl, 
            table(
                [
                    {
                        title: 'Zone',
                        // the number of problems the checks of the zone find (AES-32): the zone's page says what they are
                        cell: (zone) => [
                            link(`#/zones/${zone.id}`, zone.name),
                            zone.problems ? [' ', badge(`${zone.problems} problem${zone.problems === 1 ? '' : 's'}`, 'warn')] : null,
                            // a copy of a zone of another name server (AES-28): read-only here
                            zone.secondary ? [' ', secondaryBadge(zone)] : null,
                        ],
                    },
                    { title: 'Primary name server', cell: (zone) => zone.soa.host },
                    { title: 'Serial', class: 'num', cell: (zone) => zone.soa.serial },
                    { title: 'TTL', class: 'num', cell: (zone) => zone.ttl },
                    { title: 'State', cell: (zone) => activeBadge(zone.active) },
                    { title: 'Changed', cell: (zone) => formatDate(zone.updatedAt) },
                    // editing a zone: also by a grant of it; deleting: with edit of every zone (AES-21)
                    ...(result.items.some((zone) => canEditZone(zone.id) && !zone.secondary)
                        ? [{
                            title: '',
                            class: 'actions',
                            cell: (zone) => zone.secondary ? [] : [
                                canEditZone(zone.id) ? button('Edit', () => zoneDialog(zone, load), 'small') : null,
                                write ? button('Delete', () => deleteZone(zone, load), 'small danger') : null,
                            ],
                        }]
                        : []),
                ],
                result.items,
                state.q || state.active ? 'No zone matches the filter.' : 'There are no zones yet.'
            ),
            pager(result, (page) => {
                state.page = page;
                return load();
            })
        );
    };

    const reload = () => {
        state.page = 1;
        load().catch(showError);
    };

    append(pageEl, 
        head('Zones', write ? button('Add zone', () => zoneDialog(null, load), 'primary') : null),
        el(
            'div',
            { class: 'toolbar' },
            searchBox('Search zones', (q) => {
                state.q = q;
                reload();
            }),
            activeFilter((active) => {
                state.active = active;
                reload();
            })
        ),
        listEl
    );
    await load();
}

// Odin as a DNS secondary (AES-28): the primary, and how each copy is doing
function secondaryCard(secondary) {
    const failing = secondary.zones.filter((zone) => zone.error);
    return card('Secondary zones', [
        ['Primary', el('span', { class: 'mono', text: secondary.primary || '-' })],
        ['Transfers signed', secondary.signed ? badge('TSIG', 'ok') : badge('Not signed', 'warn')],
        ['Zones copied', `${secondary.zones.length - failing.length} of ${secondary.zones.length} up to date`],
        ...failing.map((zone) => [zone.name, el('span', { class: 'break', text: zone.error })]),
        ...secondary.zones.filter((zone) => zone.skipped?.length).map((zone) => [`${zone.name}: not copied`, el('span', { class: 'break', text: `${zone.skipped.length} record(s) of a type not held here (${zone.skipped.slice(0, 3).join(', ')})` })]),
    ], isAdmin() ? link('#/settings', 'Settings') : null);
}

// A copy of the zone of another name server: where from, and whether its last check failed
function secondaryBadge(zone) {
    const { primary, error } = zone.secondary;
    const title = `A copy of the zone of the name server ${primary}, kept up to date by zone transfers. Change it there.`;
    return el('span', { title: error ? `${title} Last check failed: ${error}` : title }, [badge(`Copy of ${primary}`, error ? 'warn' : 'info')]);
}

function zoneDialog(zone, done) {
    const soa = zone?.soa || {};
    formDialog({
        title: zone ? `Edit zone ${zone.name}` : 'Add zone',
        intro: zone ? null : 'The SOA record of the zone is made with it, and its serial is raised on every change.',
        fields: [
            {
                name: 'name', label: 'Zone name', value: zone?.name, required: !zone, disabled: Boolean(zone),
                placeholder: 'example.com', hint: zone ? 'A zone cannot be renamed.' : null,
            },
            { name: 'soa.host', label: 'Primary name server', value: soa.host, required: true, placeholder: 'ns1.example.com' },
            {
                name: 'soa.admin', label: 'Administrator mailbox', value: soa.admin, placeholder: 'hostmaster.<zone name>',
                hint: 'Written as a domain name; an e-mail address is converted.',
            },
            { name: 'ttl', label: 'Default TTL of the records (seconds)', type: 'number', value: zone?.ttl ?? 3600, min: 0 },
            { name: 'soa.refresh', label: 'SOA refresh (seconds)', type: 'number', value: soa.refresh ?? 3600, min: 0 },
            { name: 'soa.retry', label: 'SOA retry (seconds)', type: 'number', value: soa.retry ?? 600, min: 0 },
            { name: 'soa.expire', label: 'SOA expire (seconds)', type: 'number', value: soa.expire ?? 604800, min: 0 },
            { name: 'soa.ttl', label: 'SOA TTL, for negative answers (seconds)', type: 'number', value: soa.ttl ?? 3600, min: 0 },
            ...(zone
                ? [{
                    name: 'soa.serial', label: 'Serial', type: 'number', min: 0, placeholder: String(soa.serial),
                    hint: `Now ${soa.serial}. Leave it empty to have it raised automatically.`,
                }]
                : []),
            { name: 'active', label: 'Active: answered by the DNS server', type: 'checkbox', value: zone ? zone.active : true },
        ],
        onSubmit: async (values) => {
            if (zone) {
                await api('PATCH', `/zones/${zone.id}`, { body: values });
                notice('ok', `Zone ${zone.name} is saved`);
            } else {
                const created = await api('POST', '/zones', { body: values });
                notice('ok', `Zone ${created.name} is created`);
            }
            await done();
        },
    });
}

function deleteZone(zone, done) {
    confirmDialog({
        title: `Delete zone ${zone.name}?`,
        message: 'The zone and all of its records are deleted, and its names are no longer answered by this server. This cannot be undone.',
        onConfirm: async () => {
            await api('DELETE', `/zones/${zone.id}`);
            notice('ok', `Zone ${zone.name} is deleted`);
            await done();
        },
    });
}

///--- Records of a zone

// "@" for the zone itself, the name relative to the zone otherwise
function relativeName(name, zoneName) {
    if (name === zoneName) return '@';
    return name.endsWith(`.${zoneName}`) ? name.slice(0, -(zoneName.length + 1)) : name;
}

// The value of a record as in a zone file (names without the final dot)
const quote = (text) => `"${String(text).replace(/["\\]/g, '\\$&')}"`;
function svcParamText(name, value) {
    if (value === true) return name;
    if (name === 'alpn' || name === 'dohpath') return `${name}=${quote([].concat(value).join(','))}`;
    return `${name}=${[].concat(value).join(',')}`;
}
function recordValue(record) {
    const data = record.data;
    switch (record.type) {
        case 'MX': return `${data.priority} ${data.exchange}`;
        case 'SRV': return `${data.priority} ${data.weight} ${data.port} ${data.target}`;
        case 'TXT': return `"${data.target}"`;
        case 'CAA': return `${data.flags} ${data.tag} ${quote(data.value)}`;
        case 'TLSA': return `${data.usage} ${data.selector} ${data.matchingType} ${data.certificate}`;
        case 'SSHFP': return `${data.algorithm} ${data.fingerprintType} ${data.fingerprint}`;
        case 'NAPTR': return `${data.order} ${data.preference} ${quote(data.flags)} ${quote(data.service)} ${quote(data.regexp)} ${data.replacement}`;
        case 'SVCB':
        case 'HTTPS': return [data.priority, data.target, ...Object.entries(data.params || {}).map(([name, value]) => svcParamText(name, value))].join(' ');
        default:
            if (data.rdata !== undefined) return `\\# ${data.rdata.length / 2}${data.rdata ? ` ${data.rdata}` : ''}`;
            return data.target;
    }
}

async function zoneRecords(pageEl, zoneId) {
    let zone = await api('GET', `/zones/${encodeURIComponent(zoneId)}`);
    const state = { page: 1, q: '', type: '', active: '' };
    // a copy of the zone of another name server is changed only there (AES-28)
    const write = canEditZone(zone.id) && !zone.secondary;
    const summaryEl = el('div', { class: 'summary' });
    const checksEl = el('div', { class: 'zone-checks-holder' });
    const listEl = el('div');
    const fact = (term, value) => el('span', {}, el('span', { text: `${term}: ` }), String(value));

    const load = async () => {
        const [current, result, checks] = await Promise.all([
            api('GET', `/zones/${zone.id}`),
            api('GET', `/zones/${zone.id}/records`, {
                query: { page: state.page, limit: PAGE_SIZE, q: state.q, type: state.type, active: state.active, sort: 'name' },
            }),
            api('GET', `/zones/${zone.id}/checks`, { quiet: true }).catch(() => ({ items: [] })),
        ]);
        zone = current;
        fill(checksEl, zoneChecks(zone, checks.items, write, load));
        if (result.page > result.pages && result.pages > 0) {
            state.page = result.pages;
            return load();
        }

        fill(summaryEl, 
            fact('Primary name server', zone.soa.host),
            fact('Mailbox', zone.soa.admin),
            fact('Serial', zone.soa.serial),
            fact('Default TTL', `${zone.ttl} s`),
            ...(zone.secondary
                ? [
                    fact('Copied from', zone.secondary.primary),
                    fact('Last transfer', formatDate(zone.secondary.transferredAt)),
                    fact('Last check', formatDate(zone.secondary.checkedAt)),
                    ...(zone.secondary.error ? [fact('Last error', zone.secondary.error)] : []),
                ]
                : []),
            activeBadge(zone.active),
            zone.secondary ? secondaryBadge(zone) : null
        );
        fill(listEl, 
            table(
                [
                    { title: 'Name', cell: (record) => el('span', { class: 'mono', title: record.name, text: relativeName(record.name, zone.name) }) },
                    { title: 'Type', cell: (record) => badge(record.type) },
                    { title: 'Value', class: 'value', cell: (record) => recordValue(record) },
                    {
                        title: 'TTL',
                        class: 'num',
                        cell: (record) => (record.ttl ?? el('span', { class: 'muted', title: 'The TTL of the zone', text: `${zone.ttl}*` })),
                    },
                    { title: 'State', cell: (record) => activeBadge(record.active) },
                    ...(write
                        ? [{
                            title: '',
                            class: 'actions',
                            cell: (record) => [
                                button('Edit', () => recordDialog(zone, record, load), 'small'),
                                button('Delete', () => deleteRecord(zone, record, load), 'small danger'),
                            ],
                        }]
                        : []),
                ],
                result.items,
                state.q || state.type || state.active ? 'No record matches the filter.' : 'This zone has no records yet.'
            ),
            pager(result, (page) => {
                state.page = page;
                return load();
            })
        );
    };

    const reload = () => {
        state.page = 1;
        load().catch(showError);
    };

    append(pageEl, 
        breadcrumbs({ label: 'Zones', href: '#/zones' }, { label: zone.name }),
        head(
            zone.name,
            write ? button('Edit zone', () => zoneDialog(zone, load)) : null,
            write ? button('Add record', () => recordDialog(zone, null, load), 'primary') : null
        ),
        summaryEl,
        checksEl,
        el(
            'div',
            { class: 'toolbar' },
            searchBox('Search names and values', (q) => {
                state.q = q;
                reload();
            }),
            filter('Type', options([['', 'All'], ...RECORD_TYPES.map((type) => [type, type])]), (type) => {
                state.type = type;
                reload();
            }),
            activeFilter((active) => {
                state.active = active;
                reload();
            })
        ),
        listEl,
        el('p', { class: 'muted', text: '* The TTL of the zone, for the records that do not have their own.' })
    );
    await load();
}

const TARGET_LABELS = {
    A: 'IPv4 address',
    AAAA: 'IPv6 address',
    CNAME: 'Canonical name (fully qualified)',
    NS: 'Name server (fully qualified)',
    PTR: 'Host name (fully qualified)',
    SRV: 'Target host (fully qualified)',
    TXT: 'Text',
    DNAME: 'Target domain (fully qualified): every name below this one is answered as under it',
    SVCB: 'Target (fully qualified); empty or "." for this name itself',
    HTTPS: 'Target (fully qualified); empty or "." for this name itself',
};
const TARGET_PLACEHOLDERS = {
    A: '192.0.2.1',
    AAAA: '2001:db8::1',
    CNAME: 'www.example.com',
    NS: 'ns2.example.com',
    PTR: 'host.example.com',
    SRV: 'sip.example.com',
    TXT: 'v=spf1 -all',
    DNAME: 'example.net',
    SVCB: '.',
    HTTPS: '.',
};

// zone: the zone of the record; null for a standalone record
// The problems the checks of the zone found (AES-32), each with its repair: the record to add as it is (an NS record), or
// the record dialog filled in with the name and the type, when an address has to be typed
function zoneChecks(zone, problems, write, reload) {
    if (!problems.length) return null;
    const repair = (problem) => {
        if (!write || !problem.repair) return null;
        if (problem.repair.record) {
            const { record } = problem.repair;
            return button(`Add ${record.type} ${record.data.target}`, async () => {
                try {
                    await api('POST', `/zones/${zone.id}/records`, { body: record });
                    notice('ok', `${record.type} record added`);
                    await reload();
                } catch (err) {
                    showError(err);
                }
            }, 'small primary');
        }
        return button(`Add ${problem.repair.form.type} record`, () => recordDialog(zone, null, reload, problem.repair.form), 'small');
    };
    return el('section', { class: 'card zone-checks' },
        el('h3', { text: `Checks: ${problems.length} problem${problems.length === 1 ? '' : 's'}` }),
        el('ul', { class: 'check-list' }, problems.map((problem) => el('li', {},
            badge(problem.severity === 'error' ? 'Error' : 'Warning', problem.severity === 'error' ? 'danger' : 'warn'),
            ' ', el('span', { text: problem.message }), ' ', repair(problem)))));
}

// preset: { name, type } of a new record (the repair of a check)
function recordDialog(zone, record, done, preset = null) {
    const data = record?.data || {};
    // a record of a type without a form of its own (HINFO, TYPE65280) is edited as hex
    const generic = (type) => type === OTHER_TYPE || (type && !RECORD_TYPES.includes(type));
    const of = (...types) => (raw) => types.includes(raw.type) || (types.includes(OTHER_TYPE) && generic(raw.type));
    const path = zone ? `/zones/${zone.id}/records` : '/records';
    const typeOptions = [...RECORD_TYPES.map((type) => [type, type]), [OTHER_TYPE, 'Other: any data type, as hex']];
    if (record && generic(record.type)) typeOptions.push([record.type, record.type]);
    const number = (name, label, value, min, max, types, hint) => ({ name, label, type: 'number', value: value ?? '', min, max, show: of(...types), hint });

    formDialog({
        title: record ? `Edit ${record.type} record` : `Add record${zone ? ` to ${zone.name}` : ''}`,
        intro: zone || record ? null : 'A record of its own, for a name that is in none of the zones. The server answers this name itself, and no longer forwards it.',
        fields: [
            zone
                ? {
                    name: 'name', label: 'Name', value: record ? relativeName(record.name, zone.name) : preset ? relativeName(preset.name, zone.name) : '', required: true, placeholder: 'www',
                    hint: `"@" for ${zone.name} itself, a name relative to the zone, or a fully qualified name. "*" may be the first label.`,
                }
                : {
                    name: 'name', label: 'Name (fully qualified)', value: record?.name, required: true, placeholder: 'nas.home.example',
                    hint: 'The whole name, e.g. nas.home.example. "*" may be the first label: *.dev.example stands for every name below dev.example.',
                },
            {
                name: 'type', label: 'Type', type: 'select', options: options(typeOptions),
                value: record?.type || preset?.type || 'A', disabled: Boolean(record), hint: record ? 'The type of a record cannot be changed.' : null,
            },
            {
                name: 'otherType', label: 'Data type', value: '', required: true, send: false, show: (raw) => raw.type === OTHER_TYPE,
                placeholder: 'TYPE65280', hint: 'TYPE and its number, or the name of a type without a form here (HINFO, LOC, URI...).',
            },
            {
                // required by the API for every type but SVCB and HTTPS; it says so at the field
                name: 'data.target', label: (raw) => TARGET_LABELS[raw.type], value: data.target,
                show: of('A', 'AAAA', 'CNAME', 'NS', 'PTR', 'SRV', 'TXT', 'DNAME', 'SVCB', 'HTTPS'),
                placeholder: TARGET_PLACEHOLDERS[record?.type || 'A'],
            },
            { name: 'data.exchange', label: 'Mail server (fully qualified)', value: data.exchange, required: true, show: of('MX'), placeholder: 'mail.example.com' },
            {
                name: 'data.priority', type: 'number', value: data.priority ?? '', min: 0, max: 65535, show: of('MX', 'SRV', 'SVCB', 'HTTPS'),
                label: (raw) => (['SVCB', 'HTTPS'].includes(raw.type) ? 'Priority (empty: 1; 0 makes it an alias of the target, without parameters)' : 'Priority (empty: 0)'),
            },
            number('data.weight', 'Weight (empty: 10)', data.weight, 0, 65535, ['SRV']),
            { name: 'data.port', label: 'Port', type: 'number', value: data.port, required: true, min: 1, max: 65535, show: of('SRV') },
            {
                name: 'data.params', label: 'Parameters (JSON)', value: data.params && Object.keys(data.params).length ? JSON.stringify(data.params) : '',
                show: of('SVCB', 'HTTPS'), placeholder: '{"alpn": ["h2", "h3"], "port": 8443}',
                hint: 'RFC 9460: mandatory, alpn, no-default-alpn (true), port, ipv4hint, ech (base64), ipv6hint, dohpath, key<n> (hex). Lists as arrays.',
            },
            // CAA (RFC 8659)
            number('data.flags', 'Flags (empty: 0; 128: critical)', data.flags, 0, 255, ['CAA']),
            {
                name: 'data.tag', label: 'Tag', type: 'select', value: data.tag ?? 'issue', show: of('CAA'),
                options: options([['issue', 'issue: may issue certificates'], ['issuewild', 'issuewild: may issue wildcard certificates'], ['iodef', 'iodef: where to report']]),
            },
            { name: 'data.value', label: 'Value', value: data.value, required: true, show: of('CAA'), placeholder: 'letsencrypt.org', hint: 'A certificate authority (letsencrypt.org; ";" for none), or for iodef a mailto: or https: address.' },
            // TLSA (RFC 6698)
            number('data.usage', 'Usage (empty: 3, the certificate of the service itself)', data.usage, 0, 3, ['TLSA'], '0 CA constraint, 1 service certificate constraint, 2 trust anchor, 3 domain-issued certificate.'),
            number('data.selector', 'Selector (empty: 1, the public key)', data.selector, 0, 1, ['TLSA'], '0 the whole certificate, 1 its public key.'),
            number('data.matchingType', 'Matching type (empty: 1, SHA-256)', data.matchingType, 0, 2, ['TLSA'], '0 the data itself, 1 SHA-256, 2 SHA-512.'),
            { name: 'data.certificate', label: 'Certificate data (hex)', value: data.certificate, required: true, show: of('TLSA'), hint: '64 hex digits for SHA-256, 128 for SHA-512. Spaces and colons are taken away.' },
            // SSHFP (RFC 4255)
            number('data.algorithm', 'Algorithm (empty: 4, Ed25519)', data.algorithm, 1, 255, ['SSHFP'], '1 RSA, 2 DSA, 3 ECDSA, 4 Ed25519, 6 Ed448.'),
            number('data.fingerprintType', 'Fingerprint type (empty: 2, SHA-256)', data.fingerprintType, 1, 2, ['SSHFP'], '1 SHA-1, 2 SHA-256.'),
            { name: 'data.fingerprint', label: 'Fingerprint (hex)', value: data.fingerprint, required: true, show: of('SSHFP'), hint: 'ssh-keygen -r <host> prints the records of a host.' },
            // NAPTR (RFC 3403); its flags are text, the flags of CAA a number: sent as data.flags (onSubmit)
            number('data.order', 'Order (empty: 100)', data.order, 0, 65535, ['NAPTR']),
            number('data.preference', 'Preference (empty: 10)', data.preference, 0, 65535, ['NAPTR']),
            { name: 'naptrFlags', label: 'Flags', value: record?.type === 'NAPTR' ? data.flags : '', send: false, show: of('NAPTR'), placeholder: 'S', hint: 'S, A, U or P; may be empty.' },
            { name: 'data.service', label: 'Service', value: data.service, show: of('NAPTR'), placeholder: 'SIP+D2U' },
            { name: 'data.regexp', label: 'Regular expression', value: data.regexp, show: of('NAPTR'), placeholder: '!^.*$!sip:info@example.com!' },
            { name: 'data.replacement', label: 'Replacement (empty: ".")', value: data.replacement, show: of('NAPTR'), placeholder: '_sip._udp.example.com' },
            // any other data type
            { name: 'data.rdata', label: 'Data (hex)', value: data.rdata, show: of(OTHER_TYPE), hint: 'The data of the record as hex (RFC 3597), may be empty.', blank: 'empty' },
            zone
                ? {
                    name: 'ttl', label: 'TTL (seconds)', type: 'number', value: record?.ttl ?? '', min: 0, blank: 'null',
                    placeholder: `${zone.ttl}`, hint: 'Leave it empty for the TTL of the zone.',
                }
                : {
                    name: 'ttl', label: 'TTL (seconds)', type: 'number', value: record?.ttl ?? '', min: 0, blank: 'null',
                    placeholder: '3600', hint: 'Leave it empty for the default of the server, 3600.',
                },
            { name: 'active', label: 'Active: answered by the DNS server', type: 'checkbox', value: record ? record.active : true },
        ],
        onSubmit: async (values, raw) => {
            if (!record && values.type === OTHER_TYPE) values.type = String(raw.otherType || '').trim();
            if (values.data && (values.type || record?.type) === 'NAPTR' && raw.naptrFlags) values.data.flags = String(raw.naptrFlags).trim();
            if (typeof values.data?.params === 'string') {
                try {
                    values.data.params = JSON.parse(values.data.params);
                } catch {
                    throw fieldError('data.params', 'The parameters must be JSON, e.g. {"alpn": ["h2"]}');
                }
            }
            // what the API says of the type or the NAPTR flags is shown at their own fields
            const save = async (method, url) => {
                try {
                    await api(method, url, { body: values });
                } catch (err) {
                    const details = err?.details;
                    if (details?.type && values.type !== OTHER_TYPE && raw.type === OTHER_TYPE) details.otherType = details.type;
                    if (details?.['data.flags'] && (values.type || record?.type) === 'NAPTR') details.naptrFlags = details['data.flags'];
                    throw err;
                }
            };
            if (record) {
                await save('PATCH', `${path}/${record.id}`);
                notice('ok', 'The record is saved');
            } else {
                await save('POST', path);
                notice('ok', 'The record is added');
            }
            await done();
        },
    });
}

function deleteRecord(zone, record, done) {
    confirmDialog({
        title: `Delete ${record.type} record?`,
        message: `${record.name} ${record.type} ${recordValue(record)} is deleted${zone ? ` from ${zone.name}` : ''}. This cannot be undone.`,
        onConfirm: async () => {
            await api('DELETE', zone ? `/zones/${zone.id}/records/${record.id}` : `/records/${record.id}`);
            notice('ok', 'The record is deleted');
            await done();
        },
    });
}

///--- Standalone records

export async function records(pageEl) {
    const state = { page: 1, q: '', type: '', active: '' };
    const write = canWriteDns();
    const listEl = el('div');

    const load = async () => {
        const result = await api('GET', '/records', {
            query: { page: state.page, limit: PAGE_SIZE, q: state.q, type: state.type, active: state.active, sort: 'name' },
        });
        if (result.page > result.pages && result.pages > 0) {
            state.page = result.pages;
            return load();
        }
        fill(listEl, 
            table(
                [
                    { title: 'Name', cell: (record) => el('span', { class: 'mono', text: record.name }) },
                    { title: 'Type', cell: (record) => badge(record.type) },
                    { title: 'Value', class: 'value', cell: (record) => recordValue(record) },
                    { title: 'TTL', class: 'num', cell: (record) => record.ttl ?? el('span', { class: 'muted', title: 'The default of the server', text: '3600*' }) },
                    { title: 'State', cell: (record) => activeBadge(record.active) },
                    { title: 'Changed', cell: (record) => formatDate(record.updatedAt) },
                    ...(write
                        ? [{
                            title: '',
                            class: 'actions',
                            cell: (record) => [
                                button('Edit', () => recordDialog(null, record, load), 'small'),
                                button('Delete', () => deleteRecord(null, record, load), 'small danger'),
                            ],
                        }]
                        : []),
                ],
                result.items,
                state.q || state.type || state.active ? 'No record matches the filter.' : 'There are no standalone records yet.'
            ),
            pager(result, (page) => {
                state.page = page;
                return load();
            })
        );
    };

    const reload = () => {
        state.page = 1;
        load().catch(showError);
    };

    append(pageEl, 
        head('Records', write ? button('Add record', () => recordDialog(null, null, load), 'primary') : null),
        el('p', {
            class: 'muted',
            text: 'Standalone records: single names the server answers itself, without a zone around them. The other record types of such a name are not forwarded. A name inside one of the zones is answered by its zone: add its records there.',
        }),
        el(
            'div',
            { class: 'toolbar' },
            searchBox('Search names and values', (q) => {
                state.q = q;
                reload();
            }),
            filter('Type', options([['', 'All'], ...RECORD_TYPES.map((type) => [type, type])]), (type) => {
                state.type = type;
                reload();
            }),
            activeFilter((active) => {
                state.active = active;
                reload();
            })
        ),
        listEl
    );
    await load();
}

///--- Lookup

const LOOKUP_ERRORS = {
    ENOTFOUND: 'No such name',
    ENODATA: 'The name has no records of this type',
    ESERVFAIL: 'Server failure',
    EDNSSEC_BOGUS: 'Refused by DNSSEC',
    EREFUSED: 'Refused',
    ETIMEOUT: 'No answer in time',
    ENOTIMP: 'Not implemented',
};

export function lookup(pageEl) {
    const nameEl = attr(control({ inputType: 'text', id: 'lookup_name', class: 'input' }), {
        placeholder: 'www.example.com', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none', required: true,
    });
    const typeEl = select(LOOKUP_TYPES.map((type) => ({ value: type, text: type })), 'A', { id: 'lookup_type' });
    const submitEl = control({ inputType: 'submit', value: 'Look up', class: 'button primary' });
    const resultEl = el('div', { class: 'result', 'aria-live': 'polite' });

    const formEl = on(el(
        'form',
        { class: 'toolbar' },
        el('label', { for: 'lookup_name', class: 'grow' }, 'Name', nameEl),
        el('label', { for: 'lookup_type' }, 'Type', typeEl),
        submitEl
    ), 'submit', async (event) => {
        event.preventDefault();
        submitEl.disabled = true;
        try {
            const r = await api('GET', '/service/lookup', { query: { name: nameEl.value.trim(), type: typeEl.value } });
            const outcome = r.error
                ? badge(LOOKUP_ERRORS[r.error] || r.error, r.error === 'ENOTFOUND' || r.error === 'ENODATA' ? 'warn' : 'danger')
                : badge(`${r.answers.length} record(s)`, 'ok');
            fill(resultEl, 
                card(`${r.type} ${r.name}`, [
                    ['Answered from', {
                        zone: `the zone ${r.zone}`, records: 'the standalone records',
                        blocklist: 'the block lists: the name is blocked', blockrule: 'a block rule: the name is blocked',
                    }[r.source] || 'the upstream DNS servers'],
                    ['Result', outcome],
                    ...(r.dnssec ? [['DNSSEC', { secure: badge('Signed and valid', 'ok'), insecure: badge('Not signed'), bogus: badge('Refused: the signatures are not valid', 'danger') }[r.dnssec]]] : []),
                    ['Time', `${r.ms} ms`],
                ]).append(r.answers.length ? el('ul', { class: 'mono' }, r.answers.map((answer) => el('li', { text: answer }))) : null)
            );
        } catch (err) {
            showError(err);
        } finally {
            submitEl.disabled = false;
        }
    });

    append(pageEl, 
        head('Lookup'),
        el('p', {
            class: 'muted',
            text: 'Asks the DNS server of this manager, the way any of its clients does. The names of the own zones and the standalone records are answered from them; all others by the upstream DNS servers.',
        }),
        formEl,
        resultEl
    );
    nameEl.focus();
}

///--- Users

export async function users(pageEl) {
    const state = { page: 1, q: '', role: '', active: '' };
    const listEl = el('div');

    const load = async () => {
        const result = await api('GET', '/users', {
            query: { page: state.page, limit: PAGE_SIZE, q: state.q, role: state.role, active: state.active, sort: 'username' },
        });
        if (result.page > result.pages && result.pages > 0) {
            state.page = result.pages;
            return load();
        }
        fill(listEl, 
            table(
                [
                    {
                        title: 'Username',
                        cell: (user) => [user.username, user.id === session.user.id ? el('span', { class: 'muted', text: ' (you)' }) : null],
                    },
                    { title: 'Name', cell: (user) => user.displayName || '–' },
                    { title: 'E-mail', cell: (user) => user.email },
                    {
                        title: 'Role',
                        cell: (user) => [
                            badge(user.role, user.role === 'admin' ? 'ok' : ''),
                            // an admin change cut short (AES-21): acts as a reader until saved again
                            user.adminPending ? attr(badge('admin change not finished', 'warn'), { title: 'Acts as a reader. Edit and save the user to finish it: as admin, or with another role.' }) : null,
                        ],
                    },
                    { title: 'Zones', cell: (user) => zoneAccessText(user) },
                    { title: 'State', cell: (user) => [activeBadge(user.active), user.twoFactor ? [' ', badge('2FA', 'ok')] : null] },
                    { title: 'Last sign-in', cell: (user) => formatDate(user.lastLoginAt) },
                    {
                        title: '',
                        class: 'actions',
                        cell: (user) =>
                            user.id === session.user.id
                                ? [button('Edit', () => userDialog(user, load), 'small'), link('#/account', 'Account')]
                                : [
                                    button('Edit', () => userDialog(user, load), 'small'),
                                    button('Password', () => passwordDialog(user), 'small'),
                                    button('Tokens', () => userTokensDialog(user).catch(showError), 'small'),
                                    user.twoFactor ? button('Reset 2FA', () => resetTwoFactorDialog(user, load).catch(showError), 'small') : null,
                                    button('Delete', () => deleteUser(user, load), 'small danger'),
                                ],
                    },
                ],
                result.items,
                'No user matches the filter.'
            ),
            pager(result, (page) => {
                state.page = page;
                return load();
            })
        );
    };

    const reload = () => {
        state.page = 1;
        load().catch(showError);
    };

    append(pageEl, 
        head('Users', button('Add user', () => userDialog(null, load), 'primary')),
        el(
            'div',
            { class: 'toolbar' },
            searchBox('Search users', (q) => {
                state.q = q;
                reload();
            }),
            filter('Role', options([['', 'All'], ...ROLE_OPTIONS]), (role) => {
                state.role = role;
                reload();
            }),
            activeFilter((active) => {
                state.active = active;
                reload();
            })
        ),
        listEl,
        el('p', {
            class: 'muted',
            text: `Admins manage the users and the service, and may do everything. The others see the zones they are given, under Zones: in every zone, or in single zones; a new user sees none. Changing needs one of the roles ${(session.info?.dnsWriteRoles || ['admin', 'editor']).join(', ')} besides "edit". The standalone records and the blocking need access to every zone. The query log and the clients may be read by: ${(session.info?.monitoringRoles || ['admin']).join(', ')}.`,
        })
    );
    await load();
}

const PASSWORD_HINT = '8 to 128 characters.';
const ROLE_OPTIONS = [['reader', 'Reader'], ['editor', 'Editor'], ['admin', 'Admin']];
const ZONE_RIGHTS = [['none', 'None'], ['read', 'Read'], ['edit', 'Edit']];

function zoneAccessText(user) {
    if (user.role === 'admin') return 'all (admin)';
    const all = { read: 'all: read', edit: 'all: edit' }[user.allZones];
    const single = user.zones?.length ? `${user.zones.length} zone${user.zones.length === 1 ? '' : 's'}` : '';
    return [all, single].filter(Boolean).join(', ') || 'none';
}

async function userDialog(user, done) {
    // the zones to grant (AES-21): the first 100 by name, enough for a home network
    const zones = (await api('GET', '/zones', { query: { limit: 100, sort: 'name' } })).items;
    const granted = new Map((user?.zones || []).map((grant) => [String(grant.zone), grant.rights]));
    const own = user?.id === session.user.id;
    formDialog({
        title: user ? `Edit user ${user.username}` : 'Add user',
        fields: [
            {
                name: 'username', label: 'Username', value: user?.username, required: true, maxlength: 32,
                hint: '3 to 32 characters: letters, digits, ".", "_" and "-".',
            },
            { name: 'email', label: 'E-mail', type: 'email', value: user?.email, required: true },
            { name: 'displayName', label: 'Display name', value: user?.displayName, blank: 'empty', maxlength: 100 },
            ...(user ? [] : [{ name: 'password', label: 'Password', type: 'password', required: true, hint: PASSWORD_HINT, autocomplete: 'new-password' }]),
            {
                name: 'role', label: 'Role', type: 'select', options: options(ROLE_OPTIONS), value: user?.role || 'reader',
                // nobody changes their own role (the server refuses it)
                disabled: own,
                hint: own ? 'Your own role can only be changed by another admin.' : 'Admin: everything. Editor: may change the zones it is given. Reader: may read them.',
            },
            {
                name: 'allZones', label: 'Every zone', type: 'select', options: options(ZONE_RIGHTS), value: user?.allZones || 'none',
                show: (raw) => (raw.role ?? user?.role) !== 'admin',
                hint: 'What the user may do in every zone. Also needed for the standalone records and the blocking.',
            },
            ...zones.map((zone) => ({
                name: `grant_${zone.id}`, label: `Zone ${zone.name}`, type: 'select', options: options(ZONE_RIGHTS), value: granted.get(zone.id) || 'none', send: false,
                show: (raw) => (raw.role ?? user?.role) !== 'admin' && raw.allZones !== 'edit',
            })),
            { name: 'active', label: 'Active: may sign in', type: 'checkbox', value: user ? user.active : true },
        ],
        onSubmit: async (values, raw) => {
            if (values.role !== 'admin' && (raw.role ?? user?.role) !== 'admin') {
                values.zones = zones
                    .filter((zone) => ['read', 'edit'].includes(raw[`grant_${zone.id}`]))
                    .map((zone) => ({ zone: zone.id, rights: raw[`grant_${zone.id}`] }));
            }
            if (user) {
                const saved = await api('PATCH', `/users/${user.id}`, { body: values });
                notice('ok', `User ${saved.username} is saved`);
                if (saved.id === session.user.id) {
                    session.user = saved;
                    events.userChanged();
                    if (saved.role !== 'admin') {
                        location.hash = '#/dashboard';
                        return;
                    }
                }
            } else {
                const created = await api('POST', '/users', { body: values });
                notice('ok', `User ${created.username} is created`);
            }
            await done();
        },
    });
}

function passwordDialog(user) {
    formDialog({
        title: `New password for ${user.username}`,
        intro: 'The user is signed out everywhere, and signs in with the new password.',
        fields: [
            { name: 'newPassword', label: 'New password', type: 'password', required: true, hint: PASSWORD_HINT, autocomplete: 'new-password' },
            { name: 'confirm', label: 'New password again', type: 'password', required: true, send: false, autocomplete: 'new-password' },
        ],
        submitLabel: 'Set password',
        onSubmit: async (values, raw) => {
            if (raw.newPassword !== raw.confirm) throw fieldError('confirm', 'The two passwords differ');
            await api('PUT', `/users/${user.id}/password`, { body: values });
            notice('ok', `The password of ${user.username} is changed`);
        },
    });
}

function deleteUser(user, done) {
    confirmDialog({
        title: `Delete user ${user.username}?`,
        message: 'The user can no longer sign in. This cannot be undone.',
        onConfirm: async () => {
            await api('DELETE', `/users/${user.id}`);
            notice('ok', `User ${user.username} is deleted`);
            await done();
        },
    });
}

///--- Logs

const today = () => {
    const now = new Date();
    const pad = (value) => String(value).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

export async function logs(pageEl) {
    const targetEl = select(options([['log', 'General'], ['error', 'Errors'], ['security', 'Security']]), 'log', { id: 'log_target' });
    const dateEl = control({ inputType: 'date', id: 'log_date', class: 'input', value: today(), max: today() });
    const linesEl = select(options([['100', '100'], ['200', '200'], ['500', '500'], ['1000', '1000']]), '200', { id: 'log_lines' });
    const outputEl = el('div');

    const load = async () => {
        const result = await api('GET', '/service/logs', { query: { target: targetEl.value, date: dateEl.value, lines: linesEl.value } });
        outputEl.replaceChildren();
        if (!result.lines.length) {
            append(outputEl, el('p', { class: 'empty', text: 'There are no entries for this day.' }));
            return;
        }
        const logEl = el('pre', { class: 'log', tabindex: 0, text: result.lines.join('\n') });
        append(outputEl, 
            result.truncated ? el('p', { class: 'muted', text: `The last ${result.lines.length} entries; the newest is at the bottom.` }) : null,
            logEl
        );
        logEl.scrollTop = logEl.scrollHeight;
    };

    const reload = () => load().catch(showError);
    on(targetEl, 'change', reload);
    on(dateEl, 'change', reload);
    on(linesEl, 'change', reload);

    append(pageEl, 
        head('Logs', button('Refresh', load)),
        el(
            'div',
            { class: 'toolbar' },
            el('label', { for: 'log_target' }, 'Log', targetEl),
            el('label', { for: 'log_date' }, 'Day', dateEl),
            el('label', { for: 'log_lines' }, 'Entries', linesEl)
        ),
        outputEl
    );
    await load();
}

///--- Account

// The theme and the mode of the interface, kept in this browser. The same
// choice is in the menu at the right of the header.
function appearanceCard() {
    const now = appearance();
    const themes = generateField({
        name: 'theme',
        type: 'radio',
        label: 'Theme',
        value: now.theme,
        options: THEMES.map((theme) => ({ value: theme.id, text: `${theme.name}: ${theme.description}` })),
        onChange: (value) => setTheme(value),
    });
    const modes = generateField({
        name: 'mode',
        type: 'radio',
        label: 'Mode',
        value: now.mode,
        options: MODES.map((mode) => ({ value: mode.id, text: mode.name })),
        help: 'Light and dark are both made for every theme.',
        onChange: (value) => setMode(value),
    });
    const cardEl = el('section', { class: 'card' }, el('h3', { text: 'Appearance' }), el('div', { class: 'athena-form form' }, themes.element, modes.element));
    // Chosen in the menu of the header: show it here as well
    onAppearanceChange(({ theme, mode }) => {
        if (!cardEl.isConnected) return;
        themes.setValue(theme);
        modes.setValue(mode);
    });
    return cardEl;
}

// The signed-in user changes their own account here
export async function account(pageEl) {
    // a limited session (an admin who must set up two-factor sign-in, AES-19): only that, until it is done
    if (mustSetUpTwoFactor()) {
        append(pageEl, head('Account'), twoFactorSection({ onSessionChange: () => events.setupDone().then(() => events.userChanged()).catch(showError) }));
        return;
    }
    const profileEl = el('section', { class: 'card' });
    const factsEl = el('div');

    const load = async () => {
        const me = await api('GET', `/users/${session.user.id}`);
        session.user = me;
        events.userChanged();

        fill(factsEl, 
            card('Your account', [
                ['Role', badge(me.role, me.role === 'admin' ? 'ok' : '')],
                ['Last sign-in', formatDate(me.lastLoginAt)],
                ['Member since', formatDate(me.createdAt)],
                ['Last change', formatDate(me.updatedAt)],
            ])
        );
        fill(profileEl, 
            el('h3', { text: 'Profile' }),
            inlineForm({
                fields: [
                    // The API lets only admins change a username, also their own
                    {
                        name: 'username', label: 'Username', value: me.username, required: true, maxlength: 32, disabled: !isAdmin(),
                        hint: isAdmin() ? '3 to 32 characters: letters, digits, ".", "_" and "-". You sign in with it.' : 'Your username can be changed by an admin.',
                    },
                    { name: 'displayName', label: 'Display name', value: me.displayName, blank: 'empty', maxlength: 100, hint: 'Shown at the top of the page.' },
                    { name: 'email', label: 'E-mail', type: 'email', value: me.email, required: true, hint: 'You can sign in with it as well.' },
                ],
                submitLabel: 'Save profile',
                onSubmit: async (values) => {
                    await api('PATCH', `/users/${me.id}`, { body: values });
                    notice('ok', 'Your profile is saved');
                    await load();
                },
            })
        );
    };

    const passwordEl = el(
        'section',
        { class: 'card' },
        el('h3', { text: 'Password' }),
        inlineForm({
            intro: 'You are signed out everywhere, also here, and sign in again with the new password.',
            fields: [
                { name: 'currentPassword', label: 'Current password', type: 'password', required: true, autocomplete: 'current-password' },
                { name: 'newPassword', label: 'New password', type: 'password', required: true, hint: PASSWORD_HINT, autocomplete: 'new-password' },
                { name: 'confirm', label: 'New password again', type: 'password', required: true, send: false, autocomplete: 'new-password' },
            ],
            submitLabel: 'Change password',
            clear: true,
            onSubmit: async (values, raw) => {
                if (raw.newPassword !== raw.confirm) throw fieldError('confirm', 'The two passwords differ');
                try {
                    await api('PUT', `/users/${session.user.id}/password`, { body: values });
                } catch (err) {
                    // The API names the field in its message, not in the details
                    if (err.status === 400 && /currentPassword/.test(err.message)) throw fieldError('currentPassword', 'The current password is wrong');
                    throw err;
                }
                setTimeout(() => events.signedOut('Your password is changed. Sign in with the new one.'));
            },
        })
    );

    const tokensEl = tokensSection({ onSignOutEverywhere: () => setTimeout(() => events.signedOut('You are signed out everywhere, and your API tokens are revoked.')) });
    const twoFactorEl = twoFactorSection();
    append(pageEl, head('Account'), el('div', { class: 'cards wide' }, profileEl, passwordEl, appearanceCard()), twoFactorEl, tokensEl, factsEl);
    await load();
}

///--- Settings

const SOURCES = { environment: 'Environment', saved: 'Saved here', default: 'Default' };

function settingText(setting, value) {
    if (setting.secret) return el('span', { class: 'muted', text: setting.isSet ? 'set, not shown' : 'not set' });
    if (value === undefined) return el('span', { class: 'muted', text: 'not shown' });
    if (setting.type === 'bool') return value ? 'Yes' : 'No';
    if (setting.options) return setting.options.find((option) => option.value === value)?.text ?? String(value);
    if (setting.type === 'list') return value.length ? value.join(', ') : el('span', { class: 'muted', text: 'none' });
    return value === '' ? el('span', { class: 'muted', text: 'empty' }) : String(value);
}

const settingDefault = (setting) => setting.options?.find((option) => option.value === setting.fallback)?.text ?? setting.fallback;

// Restart now (AES-61): the server stops in order and its service manager starts it again. The page waits until the
// server answers again (GET /health), then shows the settings again
function restartNow(show) {
    confirmDialog({
        title: 'Restart the server now?',
        message: 'The settings that wait for a restart take effect. For a few seconds the DNS server does not answer and this page can not reach the server.',
        confirmLabel: 'Restart now',
        onConfirm: async () => {
            await api('POST', '/service/restart');
            notice('info', 'The server is restarting …');
            waitForRestart(show).catch(showError); // the dialog closes now
        },
    });
}

async function waitForRestart(show) {
    const up = async () => {
        try {
            return (await fetch('/health', { cache: 'no-store' })).ok;
        } catch {
            return false;
        }
    };
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // first down (or 15 s: a restart that was quicker than the first look), then up again (at most 2 minutes)
    for (let i = 0; i < 15 && (await up()); i++) await wait(1000);
    for (let i = 0; i < 120; i++) {
        if (await up()) {
            notice('ok', 'The server is running again with the saved settings');
            show(await api('GET', '/service/config'));
            return;
        }
        await wait(1000);
    }
    notice('error', 'The server does not answer after 2 minutes: look at the service on the machine');
}

// The connections of DNS over TCP now, and what the limits did since the start (AES-30)
function tcpLimitsText(tcp) {
    const closed = tcp.idleClosed + tcp.messageTimeouts + tcp.lifetimeClosed + tcp.queryLimitClosed + tcp.bufferClosed;
    return `${tcp.open} open; ${tcp.refused} refused over a limit; ${closed} closed by a limit ` +
        `(${tcp.idleClosed} idle, ${tcp.messageTimeouts} too slow to send a question, ${tcp.lifetimeClosed} at the end of their life, ` +
        `${tcp.queryLimitClosed} after the most questions, ${tcp.bufferClosed} not reading their answers)`;
}

// The server configuration, for the admins
export async function settings(pageEl) {
    const noticeEl = el('div');
    const groupsEl = el('div');
    let activeGroup = 0; // the tab stays where it is when the settings are shown again

    const show = (result) => {
        noticeEl.replaceChildren();
        if (result.restartNeeded) {
            append(noticeEl, 
                banner('warn', result.restart?.available
                    ? 'Some of the saved settings wait for a restart: the server still runs with the values it was started with.'
                    : 'Some of the saved settings wait for a restart: the server still runs with the values it was started with. Restart the service to apply them.'),
                // only where a service manager starts the server again (AES-61)
                result.restart?.available ? el('div', { class: 'actions' }, button('Restart now', () => restartNow(show), 'primary')) : null
            );
        }

        const panel = (group) => {
            const editable = group.settings.filter((setting) => setting.editable);
            return el(
                'section',
                { class: 'settings-group' },
                el(
                    'div',
                    { class: 'toolbar page-head' },
                    el('span', { class: 'spacer' }),
                    group.title === 'E-mail' ? button('Send a test e-mail', () => testMailDialog(), 'small') : null,
                    editable.length ? button('Edit', () => settingsDialog(group, show), 'small') : null
                ),
                table(
                    [
                        { title: 'Setting', cell: (setting) => setting.label },
                        {
                            title: 'Value',
                            class: 'value',
                            cell: (setting) => [
                                settingText(setting, setting.value),
                                'pending' in setting
                                    ? el('div', {}, badge('After restart', 'warn'), ' ', settingText(setting, setting.pending))
                                    : null,
                            ],
                        },
                        {
                            title: 'From',
                            cell: (setting) => badge(SOURCES[setting.source], setting.source === 'default' ? '' : 'ok'),
                        },
                        {
                            title: 'Changes',
                            cell: (setting) => {
                                if (setting.source === 'environment') return el('span', { class: 'muted', text: `fixed by ${setting.env}` });
                                if (!setting.editable) return el('span', { class: 'muted', text: `only with ${setting.env}` });
                                return setting.live ? 'at once' : 'after a restart';
                            },
                        },
                    ],
                    group.settings,
                    'Nothing to show.',
                    { stackAt: 720 }
                )
            );
        };

        groupsEl.replaceChildren();
        generateTabs({
            parent: groupsEl,
            active: activeGroup < result.groups.length ? `group-${activeGroup}` : undefined,
            onChange: (id) => (activeGroup = Number(id.slice(6))),
            tabs: result.groups.map((group, index) => ({ id: `group-${index}`, label: group.title, content: () => panel(group) })),
        });
    };

    append(pageEl, 
        head('Settings', button('Refresh', async () => show(await api('GET', '/service/config')))),
        el('p', {
            class: 'muted',
            text: 'The configuration of the server. What is saved here is kept in its settings file, and comes after the environment variables: a setting that is fixed by its variable can not be changed here.',
        }),
        noticeEl,
        groupsEl
    );
    show(await api('GET', '/service/config'));
}

// A mail to an address, to see that the settings work
function testMailDialog() {
    formDialog({
        title: 'Send a test e-mail',
        intro: 'Uses the saved settings of the e-mail group.',
        submitLabel: 'Send',
        fields: [{ name: 'to', label: 'To', type: 'email', required: true, value: session.user?.email, autocomplete: 'email' }],
        onSubmit: async (values) => {
            await api('POST', '/service/mail/test', { body: values });
            notice('ok', `A test e-mail is sent to ${values.to}`);
        },
    });
}

function settingsDialog(group, done) {
    const editable = group.settings.filter((setting) => setting.editable);
    // What is saved wins over what the server still runs with
    const current = (setting) => ('pending' in setting ? setting.pending : setting.value);
    const shown = (setting) => (setting.secret ? '' : setting.type === 'list' ? current(setting).join(', ') : current(setting));

    formDialog({
        title: `${group.title} settings`,
        fields: editable.map((setting) => ({
            name: setting.key,
            label: setting.label,
            type: setting.secret ? 'password' : setting.options ? 'select' : { bool: 'checkbox', int: 'number' }[setting.type] || 'text',
            options: setting.options,
            value: shown(setting),
            min: setting.min,
            max: setting.type === 'int' ? setting.max : undefined,
            maxlength: setting.type === 'string' ? setting.max : undefined,
            required: setting.type !== 'bool' && setting.type !== 'list' && !setting.secret && !setting.empty,
            blank: 'empty',
            autocomplete: setting.secret ? 'new-password' : undefined,
            hint: [
                setting.hint,
                setting.secret ? 'Leave it empty to keep the current one.' : null,
                setting.type === 'bool' || setting.secret ? null : `Default: ${setting.type === 'list' ? setting.fallback.join(', ') || 'none' : settingDefault(setting)}.`,
                setting.live ? null : 'Takes effect after a restart.',
            ].filter(Boolean).join(' '),
        })),
        onSubmit: async (values) => {
            // Only what was changed is sent, so the rest stays at its default
            const changes = {};
            for (const setting of editable) {
                if (setting.secret) {
                    if (values[setting.key]) changes[setting.key] = values[setting.key];
                    continue;
                }
                const value = setting.type === 'list' ? String(values[setting.key] ?? '').split(',').map((item) => item.trim()).filter(Boolean) : values[setting.key];
                if (JSON.stringify(value) !== JSON.stringify(current(setting))) changes[setting.key] = value;
            }
            if (!Object.keys(changes).length) return;

            const result = await api('PATCH', '/service/config', { body: changes });
            const waits = result.changed.some((key) => editable.find((setting) => setting.key === key && !setting.live));
            notice('ok', waits ? 'The settings are saved. Restart the service to apply them.' : 'The settings are saved and applied');
            // The name of the server and the roles are also what the page itself shows
            session.info = await api('GET', '/service/info', { quiet: true }).catch(() => session.info);
            events.userChanged();
            done(result);
        },
    });
}
