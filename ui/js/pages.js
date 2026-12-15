// The pages of the user interface. Each one renders into the element it is given.

import { generateGrid, generateTabs, generateField, showDialog, generateSecretRow } from '../vendor/athena-ui/athena-ui.js';
import { api, authHeader, session, events, mustSetUpTwoFactor, isAdmin, canWriteDns, canEditZone, canMonitor, canReadGlobal } from './api.js';
import {
    el, control, button, select, table, pager, badge, typeTag, windowBox, facts, activeBadge, notice, showError,
    formDialog, inlineForm, confirmDialog, fieldError, errorText, formatDate, formatDuration, formatBytes,
    PAGE_SIZE, link, banner, breadcrumbs, head, options, card, stat, searchBox, filter, activeFilter, append, fill, attr, on, debounce,
} from './ui.js';
import { THEMES, MODES, appearance, setTheme, setMode, onAppearanceChange } from './theme.js';
import { lineChart, formatNumber } from './charts.js';
import { t, language } from './i18n.js';
import { topLists } from './monitoring.js';
import { tokensSection, userTokensDialog } from './tokens.js';
import { twoFactorSection, resetTwoFactorDialog } from './twofactor.js';
import { spfForm, buildSpf, spfOthersProblem, dmarcForm, buildDmarc, dkimKey, looksSecret } from './mailValues.js';

const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'PTR', 'SRV', 'TXT', 'CAA', 'TLSA', 'SSHFP', 'NAPTR', 'SVCB', 'HTTPS', 'DNAME'];
// a record of any other data type: its type as TYPE<n> or by its name, its data as hex (RFC 3597)
const OTHER_TYPE = 'OTHER';
const LOOKUP_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'NS', 'PTR', 'SOA', 'SRV', 'TXT', 'CAA', 'DNAME', 'HTTPS', 'NAPTR', 'SSHFP', 'SVCB', 'TLSA'];

///--- Dashboard

const ranges = () => [['15m', t('od.dash.r15')], ['1h', t('od.dash.r1')], ['6h', t('od.dash.r6')], ['24h', t('od.dash.r24')]];
const REFRESH_SECONDS = 10;

const sum = (values) => values.reduce((total, value) => total + (value || 0), 0);

export function buildText(build) {
    if (!build?.number && !build?.commit) return null;
    return [build.number ? t('od.dash.build-n', { number: build.number }) : t('od.dash.build-word'), build.commit ? `(${build.commit})` : null].filter(Boolean).join(' ');
}

export function blockingBadge(blocking) {
    if (!blocking.enabled) return badge(t('od.dash.off'));
    if (blocking.failing) return badge(t('od.dash.db-unreadable'), 'danger');
    return blocking.names || blocking.rules ? badge(t('od.dash.on'), 'ok') : badge(t('od.dash.nothing-block'), 'warn');
}

const dnssecModes = () => ({ off: t('od.dash.off'), validate: t('od.dash.validated'), 'trust-ad': t('od.dash.trusting') });

export async function dashboard(pageEl) {
    const state = { range: '1h' };
    const tilesEl = generateGrid({ columns: 3, class: 'tiles' });
    const cardsEl = el('div', { class: 'cards state' });
    const topEl = el('div');

    const charts = {
        queries: lineChart({
            title: t('od.dash.queries'),
            unit: t('od.dash.per-minute'),
            // A series keeps its place, and so its color, when another one is added
            series: [{ key: 'own', name: t('od.dash.own') }, { key: 'forwarded', name: t('od.dash.forwarded') }, { key: 'failed', name: t('od.dash.failed') }, { key: 'blocked', name: t('od.dash.blocked') }],
        }),
        ms: lineChart({ title: t('od.dash.answer-time'), unit: t('od.dash.ms-average'), series: [{ key: 'ms', name: t('od.dash.answer-time-ms') }] }),
        memory: lineChart({ title: t('od.dash.memory'), unit: 'MB', series: [{ key: 'memory', name: t('od.dash.memory-mb') }] }),
        cache: lineChart({ title: t('od.dash.cached'), series: [{ key: 'cache', name: t('od.dash.cached') }], format: (value) => formatNumber(value, 0) }),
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
        const share = (part) => (total ? t('od.dash.share', { percent: formatNumber((part / total) * 100, 1) }) : t('od.dash.no-queries'));
        // The average of the answers, not of the samples
        const answered = m.ms.map((ms, index) => (ms === null ? 0 : own[index] + m.forwarded[index] + m.blocked[index]));
        const time = sum(answered) ? sum(m.ms.map((ms, index) => (ms || 0) * answered[index])) / sum(answered) : null;
        const period = ranges().find(([value]) => value === m.range)[1].toLocaleLowerCase(language());

        fill(tilesEl, 
            stat(t('od.dash.queries'), formatNumber(total, 0), period),
            stat(t('od.dash.own-answers'), formatNumber(totals.own, 0), share(totals.own)),
            stat(t('od.dash.forwarded'), formatNumber(totals.forwarded, 0), share(totals.forwarded)),
            stat(t('od.dash.blocked'), formatNumber(totals.blocked, 0), share(totals.blocked)),
            stat(t('od.dash.failed'), formatNumber(totals.failed, 0), share(totals.failed)),
            stat(t('od.dash.refused'), formatNumber(totals.refused, 0), share(totals.refused)),
            stat(t('od.dash.rate-limited'), formatNumber(totals.limited, 0), share(totals.limited)),
            stat(t('od.dash.average-time'), time === null ? '–' : `${formatNumber(time)} ms`, period)
        );
    };

    const showStatus = (s) => {
        const zones = s.zones;
        let zoneState = badge(t('od.dash.up-to-date'), 'ok');
        if (!zones.enabled) zoneState = badge(t('od.dash.disabled'));
        else if (zones.failing) zoneState = badge(t('od.dash.db-unreadable'), 'danger');
        else if (!zones.watching) zoneState = badge(t('od.dash.not-loaded'), 'warn');

        fill(cardsEl, 
            card(t('od.dash.service'), [
                [t('od.dash.name'), s.name],
                [t('od.dash.version'), s.version],
                [t('od.dash.build'), [s.build?.number, s.build?.commit ? `(${s.build.commit})` : null].filter(Boolean).join(' ') || '–'],
                [t('od.dash.environment'), s.type],
                [t('od.dash.running'), formatDuration(s.uptime)],
                [t('od.dash.started'), formatDate(s.startedAt)],
                ['Node.js', s.node],
                [t('od.dash.memory'), formatBytes(s.memory)],
            ]),
            card(t('od.dash.dns-server'), [
                [t('od.dash.listens'), el('span', { class: 'mono', text: `${s.dns.address}:${s.dns.port}` })],
                [t('od.dash.transport'), s.dns.tcp ? t('od.dash.udp-tcp') : 'UDP'],
                [t('od.dash.since-start'), s.dns.queries.total],
                [t('od.dash.from-zones'), s.dns.queries.zones],
                [t('od.dash.from-records'), s.dns.queries.records],
                [t('od.dash.blocked'), s.dns.queries.blocked],
                [t('od.dash.forwarded'), s.dns.queries.forwarded],
                [t('od.dash.failed'), s.dns.queries.failed],
                [t('od.dash.refused-resolver'), s.dns.queries.refused],
                [t('od.dash.rate-limited-more'), t('od.dash.limited', { limited: s.dns.queries.limited, dropped: s.dns.rateLimit.dropped, slipped: s.dns.rateLimit.slipped, truncated: s.dns.rateLimit.truncated })],
                // the limits of DNS over TCP (AES-30)
                s.dns.tcp && s.dns.limits ? [t('od.dash.tcp-connections'), tcpLimitsText(s.dns.limits.tcp)] : null,
                s.dns.limits ? [t('od.dash.wrong-edns'), t('od.dash.edns', { formerr: s.dns.limits.edns.formerr, badvers: s.dns.limits.edns.badvers })] : null,
                // review AES-97 #3: a TSIG key set by half stops every transfer
                s.dns.transfers?.keyIncomplete ? [t('od.dash.transfers'), badge(t('od.dash.tsig-half'), 'danger')] : null,
                [t('od.dash.resolver-for'), el('span', { class: 'mono break', text: s.dns.recursion.allowed.includes('0.0.0.0/0') || s.dns.recursion.allowed.includes('::/0') ? t('od.dash.everybody') : t('od.dash.ranges', { count: s.dns.recursion.allowed.length }) })],
            ]),
            card(
                t('od.dash.own'),
                [
                    [t('od.dash.state'), zoneState],
                    [t('od.dash.zones-served'), zones.zones],
                    [t('od.dash.zone-records'), zones.records],
                    [t('od.dash.standalone'), zones.standalone],
                    [t('od.dash.checked-every'), `${zones.refresh} s`],
                    [t('od.dash.last-check'), formatDate(zones.checkedAt)],
                    [t('od.dash.last-change'), formatDate(zones.changedAt)],
                ],
                isAdmin() && zones.enabled
                    ? button(t('od.dash.reload'), async () => {
                        await api('POST', '/service/zones/reload');
                        notice('ok', t('od.dash.reloaded'));
                        await load();
                    }, 'small')
                    : null
            ),
            ...(s.dns.secondary?.zones.length ? [secondaryCard(s.dns.secondary)] : []),
            card(t('od.dash.blocking'), [
                [t('od.dash.state'), blockingBadge(s.blocking)],
                [t('od.dash.lists'), s.blocking.lists],
                [t('od.dash.list-names'), formatNumber(s.blocking.names, 0)],
                [t('od.dash.rules'), s.blocking.rules],
                [t('od.dash.answer'), s.blocking.mode === 'NXDOMAIN' ? t('od.dash.no-name') : el('span', { class: 'mono', text: '0.0.0.0' })],
                [t('od.dash.download-every'), `${s.blocking.refresh} h`],
                [t('od.dash.loaded'), formatDate(s.blocking.loadedAt)],
            ], link('#/blocking', t('od.dash.blocking'))),
            card(t('od.dash.monitoring'), [
                [t('od.dash.query-log'), !s.monitoring.enabled ? badge(t('od.dash.off')) : s.monitoring.failing ? badge(t('od.dash.db-unwritable'), 'danger') : s.monitoring.watching ? badge(t('od.dash.on'), 'ok') : badge(t('od.dash.not-started'), 'warn')],
                [t('od.dash.recorded'), formatNumber(s.monitoring.recorded, 0)],
                [t('od.dash.waiting'), s.monitoring.waiting],
                ...(s.monitoring.dropped ? [[t('od.dash.lost'), s.monitoring.dropped]] : []),
            ], canMonitor() ? link('#/queries', t('od.dash.query-log')) : null),
            card(
                t('od.dash.forwarding'),
                [
                    [t('od.dash.upstream'), el('span', { class: 'mono', text: s.upstream.join(', ') || t('od.dash.of-system') })],
                    [t('od.dash.cache'), s.cache.enabled ? badge(t('od.dash.on'), 'ok') : badge(t('od.dash.off'))],
                    [t('od.dash.cached'), t('od.dash.cached-of', { entries: s.cache.entries, max: s.cache.max })],
                    ['DNSSEC', s.dnssec.mode === 'off' ? badge(t('od.dash.off')) : badge(dnssecModes()[s.dnssec.mode] || s.dnssec.mode, 'ok')],
                    ...(s.dnssec.mode === 'off'
                        ? []
                        : [[t('od.dash.checked-lookups'), t('od.dash.checked', { secure: s.dnssec.secure, insecure: s.dnssec.insecure, bogus: s.dnssec.bogus })]]),
                ],
                isAdmin()
                    ? button(t('od.dash.clear-cache'), async () => {
                        const result = await api('POST', '/service/cache/clear');
                        notice('ok', t('od.dash.cleared', { count: result.cleared }));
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

    const rangeEl = select(options(ranges()), state.range);
    on(attr(rangeEl, { 'aria-label': t('od.dash.period') }), 'change', () => {
        state.range = rangeEl.value;
        load().catch(showError);
    });

    append(pageEl, 
        head(t('od.dash.title'), button(t('od.dash.refresh'), load)),
        el('div', { class: 'toolbar' }, el('label', {}, t('od.dash.period-short'), rangeEl)),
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
    let knownHost = '';

    const load = async () => {
        const result = await api('GET', '/zones', {
            query: { page: state.page, limit: PAGE_SIZE, q: state.q, active: state.active, sort: 'name', checks: 'true' },
        });
        if (result.page > result.pages && result.pages > 0) {
            state.page = result.pages;
            return load();
        }
        // the primary name server of a zone listed here is the likely one of a new reverse zone (AES-39)
        knownHost = result.items.find((zone) => !zone.secondary && !/\.arpa$/.test(zone.name))?.soa.host || knownHost;
        fill(listEl, 
            table(
                [
                    {
                        title: t('od.zone.zone'),
                        class: 'wrap-any',
                        // the number of problems the checks of the zone find (AES-32): the zone's page says what they are
                        cell: (zone) => [
                            link(`#/zones/${zone.id}`, zone.name),
                            zone.problems ? [' ', badge(t('od.zone.problems', { count: zone.problems }), 'warn')] : null,
                            // a copy of a zone of another name server (AES-28): read-only here
                            zone.secondary ? [' ', secondaryBadge(zone)] : null,
                        ],
                    },
                    { title: t('od.zone.primary-ns'), class: 'wrap-any', cell: (zone) => zone.soa.host },
                    { title: t('od.zone.serial'), class: 'num', cell: (zone) => zone.soa.serial },
                    { title: 'TTL', class: 'num', cell: (zone) => zone.ttl },
                    { title: t('od.dash.state'), cell: (zone) => activeBadge(zone.active) },
                    { title: t('od.zone.changed'), cell: (zone) => formatDate(zone.updatedAt) },
                    // editing a zone: also by a grant of it; deleting: with edit of every zone (AES-21)
                    ...(result.items.some((zone) => canEditZone(zone.id) && !zone.secondary)
                        ? [{
                            title: '',
                            class: 'actions',
                            cell: (zone) => zone.secondary ? [] : [
                                canEditZone(zone.id) ? button(t('od.zone.edit'), () => zoneDialog(zone, load), 'small') : null,
                                write ? button(t('od.ui.delete'), () => deleteZone(zone, load), 'small danger') : null,
                            ],
                        }]
                        : []),
                ],
                result.items,
                // A user who was given no zone sees none, although the server has some: not "no zones yet" (AES-118)
                state.q || state.active ? t('od.zone.no-match') : !canReadGlobal() && !session.user?.zones?.length ? t('od.zone.none-shared') : t('od.zone.empty'),
                // seven columns do not fit a tablet in portrait (768 px): stacked as cards up to 860 px, the buttons stay in reach (AES-113)
                { stackAt: 860 }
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
        head(
            t('od.zone.title'),
            write ? button(t('od.zf.import'), () => importZoneFileDialog(load)) : null,
            write ? button(t('od.rz.add'), () => reverseZoneDialog(load, knownHost)) : null,
            write ? button(t('od.zone.add'), () => zoneDialog(null, load), 'primary') : null
        ),
        el(
            'div',
            { class: 'toolbar' },
            searchBox(t('od.zone.search'), (q) => {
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
    return card(t('od.zone.secondary'), [
        [t('od.zone.primary'), el('span', { class: 'mono', text: secondary.primary || '-' })],
        [t('od.zone.signed'), secondary.signed ? badge('TSIG', 'ok') : badge(t('od.zone.not-signed'), 'warn')],
        [t('od.zone.copied'), t('od.sec.up', { up: secondary.zones.length - failing.length, total: secondary.zones.length })],
        ...failing.map((zone) => [zone.name, el('span', { class: 'break', text: zone.error })]),
        ...secondary.zones.filter((zone) => zone.skipped?.length).map((zone) => [t('od.sec.not-copied', { name: zone.name }), el('span', { class: 'break', text: t('od.sec.skipped', { count: zone.skipped.length, types: zone.skipped.slice(0, 3).join(', ') }) })]),
    ], isAdmin() ? link('#/settings', t('od.zone.settings')) : null);
}

// A copy of the zone of another name server: where from, and whether its last check failed
function secondaryBadge(zone) {
    const { primary, error } = zone.secondary;
    const title = t('od.sec.about', { primary });
    return el('span', { title: error ? t('od.sec.failed', { about: title, error }) : title }, [badge(t('od.sec.copy-of', { primary }), error ? 'warn' : 'info')]);
}

function zoneDialog(zone, done) {
    const soa = zone?.soa || {};
    formDialog({
        title: zone ? t('od.zone.edit-title', { name: zone.name }) : t('od.zone.add'),
        intro: zone ? null : t('od.zone.soa-intro'),
        fields: [
            {
                name: 'name', label: t('od.zone.name'), value: zone?.name, required: !zone, disabled: Boolean(zone),
                placeholder: 'example.com', hint: zone ? t('od.zone.no-rename') : null,
            },
            { name: 'soa.host', label: t('od.zone.primary-ns'), value: soa.host, required: true, placeholder: 'ns1.example.com' },
            {
                name: 'soa.admin', label: t('od.zone.mailbox-admin'), value: soa.admin, placeholder: t('od.zone.hostmaster'),
                hint: t('od.zone.mailbox-hint'),
            },
            { name: 'ttl', label: t('od.zone.ttl'), type: 'number', value: zone?.ttl ?? 3600, min: 0 },
            { name: 'soa.refresh', label: t('od.zone.refresh'), type: 'number', value: soa.refresh ?? 3600, min: 0 },
            { name: 'soa.retry', label: t('od.zone.retry'), type: 'number', value: soa.retry ?? 600, min: 0 },
            { name: 'soa.expire', label: t('od.zone.expire'), type: 'number', value: soa.expire ?? 604800, min: 0 },
            { name: 'soa.ttl', label: t('od.zone.soa-ttl'), type: 'number', value: soa.ttl ?? 3600, min: 0 },
            ...(zone
                ? [{
                    name: 'soa.serial', label: t('od.zone.serial'), type: 'number', min: 0, placeholder: String(soa.serial),
                    hint: t('od.zone.serial-now', { serial: soa.serial }),
                }]
                : []),
            { name: 'active', label: t('od.zone.active-dns'), type: 'checkbox', value: zone ? zone.active : true },
        ],
        onSubmit: async (values) => {
            if (zone) {
                await api('PATCH', `/zones/${zone.id}`, { body: values });
                notice('ok', t('od.zone.saved', { name: zone.name }));
            } else {
                const created = await api('POST', '/zones', { body: values });
                notice('ok', t('od.zone.created', { name: created.name }));
            }
            await done();
        },
    });
}

// A reverse zone from a network (AES-39): the name (1.168.192.in-addr.arpa) is made by the API from the CIDR
function reverseZoneDialog(done, host) {
    formDialog({
        title: t('od.rz.add'),
        intro: t('od.rz.intro'),
        fields: [
            { name: 'cidr', label: t('od.rz.cidr'), value: '', required: true, placeholder: '192.168.1.0/24', hint: t('od.rz.cidr-hint') },
            { name: 'soa.host', label: t('od.zone.primary-ns'), value: host || '', required: true, placeholder: 'ns1.example.com' },
            { name: 'ttl', label: t('od.zone.ttl'), type: 'number', value: 3600, min: 0 },
            { name: 'active', label: t('od.zone.active-dns'), type: 'checkbox', value: true },
        ],
        onSubmit: async (values) => {
            const created = await api('POST', '/zones/reverse', { body: values });
            notice('ok', t('od.zone.created', { name: created.name }));
            await done();
        },
    });
}

function deleteZone(zone, done) {
    confirmDialog({
        title: t('od.zone.delete-title', { name: zone.name }),
        message: t('od.zone.delete-about'),
        onConfirm: async () => {
            await api('DELETE', `/zones/${zone.id}`);
            notice('ok', t('od.zone.deleted', { name: zone.name }));
            await done();
        },
    });
}

///--- Zone files (AES-37)

// The zone as a file of RFC 1035, saved by the browser
async function downloadZoneFile(zone) {
    const response = await fetch(`/api/zones/${encodeURIComponent(zone.id)}/export`, { headers: authHeader(), cache: 'no-store' });
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || t('od.svc.export-failed', { status: response.status }));
    const name = `${zone.name}.zone`;
    const href = URL.createObjectURL(await response.blob());
    // not el(): it refuses "blob:" addresses, and this one is made here, from the answer of the server
    const anchor = Object.assign(document.createElement('a'), { href, download: name });
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(href), 10000);
    notice('ok', t('od.zf.saved', { name }));
}

// What the import of a zone file found: the counts, and the lines that were not taken (with their number).
// csv: the report of the CSV import of records (AES-40): rows instead of records read, and no zones
function zoneFileReport(result, preview, { csv = false } = {}) {
    const counted = (key) => {
        const { created = 0, updated = 0, skipped = 0, failed = 0 } = result[key] ?? {};
        return t(failed ? 'od.svc.counted-failed' : 'od.svc.counted', { created, updated, skipped, failed });
    };
    const problems = result.problems ?? [];
    const refused = result.errors ?? [];
    return el(
        'div',
        { class: 'result', 'aria-live': 'polite' },
        // a fault of the whole file (no SOA record, a SOA that is not at the top of the zone): nothing is written
        el('p', { text: t(problems.some((problem) => problem.fatal) ? 'od.zf.refused' : preview ? 'od.zf.preview-of' : csv ? 'od.csv.done' : 'od.zf.done', { zone: result.zone ?? '-' }) }),
        el('dl', {}, [
            csv ? [t('od.csv.read'), String(result.readRows ?? 0)] : [t('od.zf.read'), String(result.readRecords ?? 0)],
            csv ? null : [t('od.zone.title'), counted('zones')],
            [t('od.rec.title'), counted('records')],
        ].filter(Boolean).map(([term, value]) => [el('dt', { text: term }), el('dd', { text: value })])),
        problems.length || refused.length
            ? [
                el('p', { class: 'field-error', text: t('od.zf.problems', { count: problems.length + refused.length }) }),
                el('ul', { class: 'small' }, [
                    ...problems.map((problem) => el('li', { text: `${problem.line ? t('od.zf.line', { line: problem.line }) : t('od.zf.file')}: ${problem.message}${problem.skipped ? ` (${t('od.zf.left-out')})` : ''}` })),
                    ...refused.map((error) => el('li', { text: `${error.item}: ${errorText({ message: error.error, details: error.details })}` })),
                ]),
            ]
            : null
    );
}

// A zone file as a zone: Preview shows what an import would do and writes nothing; Import does it
function importZoneFileDialog(done) {
    const fileEl = el('input', { type: 'file', id: 'zonefile_file', class: 'input', accept: '.zone,.db,.txt,text/plain' });
    const originEl = control({ inputType: 'text', id: 'zonefile_origin', placeholder: 'example.com' });
    const existingEl = select(options([['skip', t('od.svc.skip')], ['overwrite', t('od.svc.overwrite')]]), 'skip', { id: 'zonefile_existing' });
    const resultEl = el('div');

    const run = async (dryRun) => {
        const file = fileEl.files[0];
        if (!file) throw new Error(t('od.zf.choose-file'));
        const text = await file.text();
        const result = await api('POST', '/zones/import', {
            query: { origin: originEl.value.trim(), existing: existingEl.value, dryRun: dryRun ? 'true' : 'false' },
            body: new Blob([text], { type: 'text/plain' }),
        });
        fill(resultEl, zoneFileReport(result, dryRun));
        if (!dryRun && !result.problems?.some((problem) => problem.fatal)) await done();
    };

    showDialog({
        title: t('od.zf.title'),
        content: [
            el('p', { class: 'muted', text: t('od.zf.about') }),
            el(
                'div',
                { class: 'form' },
                el('div', { class: 'field' }, el('label', { for: 'zonefile_file', text: t('od.zf.file') }), fileEl),
                el('div', { class: 'field' }, el('label', { for: 'zonefile_origin', text: t('od.zf.origin') }), originEl),
                el('div', { class: 'field' }, el('label', { for: 'zonefile_existing', text: t('od.svc.existing') }), existingEl)
            ),
            resultEl,
        ],
        buttons: [
            { text: t('od.zf.close'), value: 'close', variant: 'secondary' },
            { text: t('od.zf.preview'), value: 'preview' },
            { text: t('od.zf.do-import'), value: 'import', variant: 'primary' },
        ],
        // Preview and Import work in the dialog: it stays open with the result (or the failure) in it
        beforeClose: async (value) => {
            if (value !== 'preview' && value !== 'import') return true;
            try {
                await run(value === 'preview');
            } catch (err) {
                if (err?.status === 401) return true;
                fill(resultEl, el('p', { class: 'form-error', role: 'alert', text: errorText(err) }));
            }
            return false;
        },
    });
}

// Records from a CSV file into a zone (AES-40), as the zone file import: Preview writes nothing, Import does it
const CSV_EXAMPLE = 'name,type,value,ttl\nwww,A,192.0.2.10,3600\n@,MX,10 mail.example.com,\n_dmarc,TXT,v=DMARC1; p=none,';
function importCsvDialog(zone, done) {
    const fileEl = el('input', { type: 'file', id: 'csv_file', class: 'input', accept: '.csv,text/csv,text/plain' });
    const existingEl = select(options([['skip', t('od.svc.skip')], ['overwrite', t('od.svc.overwrite')]]), 'skip', { id: 'csv_existing' });
    const resultEl = el('div');

    const run = async (dryRun) => {
        const file = fileEl.files[0];
        if (!file) throw new Error(t('od.csv.choose-file'));
        const result = await api('POST', `/zones/${zone.id}/records/import`, {
            query: { existing: existingEl.value, dryRun: dryRun ? 'true' : 'false' },
            body: new Blob([await file.text()], { type: 'text/csv' }),
        });
        fill(resultEl, zoneFileReport(result, dryRun, { csv: true }));
        if (!dryRun) await done();
    };

    showDialog({
        title: t('od.csv.title', { zone: zone.name }),
        content: [
            el('p', { class: 'muted', text: t('od.csv.about') }),
            el('pre', { class: 'mono small csv-example', text: CSV_EXAMPLE }),
            el(
                'div',
                { class: 'form' },
                el('div', { class: 'field' }, el('label', { for: 'csv_file', text: t('od.csv.file') }), fileEl),
                el('div', { class: 'field' }, el('label', { for: 'csv_existing', text: t('od.svc.existing') }), existingEl)
            ),
            resultEl,
        ],
        buttons: [
            { text: t('od.zf.close'), value: 'close', variant: 'secondary' },
            { text: t('od.zf.preview'), value: 'preview' },
            { text: t('od.zf.do-import'), value: 'import', variant: 'primary' },
        ],
        beforeClose: async (value) => {
            if (value !== 'preview' && value !== 'import') return true;
            try {
                await run(value === 'preview');
            } catch (err) {
                if (err?.status === 401) return true;
                fill(resultEl, el('p', { class: 'form-error', role: 'alert', text: errorText(err) }));
            }
            return false;
        },
    });
}

// The records of a web or mail setup (AES-40): the form, then what would be added (the preview), then Add
function templateDialog(zone, done) {
    const isWeb = (raw) => raw.template === 'web';
    const isMail = (raw) => raw.template === 'mail';
    formDialog({
        title: t('od.tpl.title', { zone: zone.name }),
        intro: t('od.tpl.about'),
        submitLabel: t('od.zf.preview'),
        fields: [
            {
                name: 'template', label: t('od.tpl.template'), type: 'select', value: 'web',
                options: [{ value: 'web', text: t('od.tpl.web') }, { value: 'mail', text: t('od.tpl.mail') }],
            },
            { name: 'values.ipv4', label: (raw) => t(isMail(raw) ? 'od.tpl.mail-ipv4' : 'od.tpl.web-ipv4'), placeholder: '192.0.2.10' },
            { name: 'values.ipv6', label: (raw) => t(isMail(raw) ? 'od.tpl.mail-ipv6' : 'od.tpl.web-ipv6'), placeholder: '2001:db8::10' },
            { name: 'values.www', label: t('od.tpl.www', { zone: zone.name }), type: 'checkbox', value: true, show: isWeb },
            { name: 'values.host', label: t('od.tpl.host'), placeholder: `mail.${zone.name}`, hint: t('od.tpl.host-hint'), show: isMail },
            { name: 'values.spf', label: 'SPF', placeholder: 'v=spf1 mx -all', hint: t('od.tpl.spf-hint'), show: isMail },
            {
                name: 'values.policy', label: t('od.tpl.policy'), type: 'select', value: 'none', hint: t('od.tpl.policy-hint'), show: isMail,
                options: ['none', 'quarantine', 'reject'].map((policy) => ({ value: policy, text: t(`od.tpl.policy-${policy}`) })),
            },
            { name: 'values.report', label: t('od.tpl.report'), placeholder: `dmarc@${zone.name}`, show: isMail },
            { name: 'values.dkimSelector', label: t('od.tpl.dkim-selector'), placeholder: 'mail2026', show: isMail },
            { name: 'values.dkimKey', label: t('od.tpl.dkim-key'), type: 'textarea', hint: t('od.tpl.dkim-hint'), show: isMail },
        ],
        onSubmit: async (values) => {
            const body = { template: values.template, values: values.values ?? {} };
            // a private key (or anything but an RSA public key) never leaves the browser, as in the record editor (AES-41)
            if (body.values.dkimKey) {
                const parsed = dkimKey(body.values.dkimKey, 'rsa');
                if (parsed.error) throw fieldError('values.dkimKey', t(`od.mail.key-${parsed.error}`));
                body.values.dkimKey = parsed.p;
            }
            const preview = await api('POST', `/zones/${zone.id}/records/template`, { query: { dryRun: 'true' }, body });
            templatePreview(zone, body, preview, done);
        },
    });
}

function templatePreview(zone, body, preview, done) {
    const { created = 0, updated = 0, skipped = 0, failed = 0 } = preview.records ?? {};
    const error = attr(el('p', { class: 'form-error', role: 'alert' }), { hidden: true });
    const notes = [
        ...(preview.problems ?? []).map((problem) => problem.message),
        ...(preview.errors ?? []).map((item) => `${item.item}: ${errorText({ message: item.error, details: item.details })}`),
    ];
    showDialog({
        title: t('od.tpl.preview-title', { zone: zone.name }),
        content: [
            el('p', { text: t(failed ? 'od.svc.counted-failed' : 'od.svc.counted', { created, updated, skipped, failed }) }),
            el('ul', { class: 'template-list' }, preview.list.map((record) => el('li', {},
                typeTag(record.type), ' ', el('span', { class: 'mono', text: relativeName(record.name, zone.name) }), ' ',
                el('span', { class: 'break' }, recordValue(record))))),
            notes.length ? [el('p', { class: 'field-error', text: t('od.zf.problems', { count: notes.length }) }), el('ul', { class: 'small' }, notes.map((note) => el('li', { text: note })))] : null,
            error,
        ],
        // nothing new to add (everything is there already): only Close
        buttons: created
            ? [{ text: t('od.ui.cancel'), value: false, variant: 'secondary', autofocus: true }, { text: t('od.tpl.add'), value: true, variant: 'primary' }]
            : [{ text: t('od.zf.close'), value: false, variant: 'secondary', autofocus: true }],
        beforeClose: async (value) => {
            if (value !== true) return true;
            error.hidden = true;
            try {
                const result = await api('POST', `/zones/${zone.id}/records/template`, { body });
                notice('ok', t('od.tpl.added', { count: result.records?.created ?? 0 }));
                await done();
                return true;
            } catch (err) {
                if (err?.status === 401) return true;
                error.textContent = errorText(err);
                error.hidden = false;
                return false;
            }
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
    const dnssecEl = el('div', { class: 'zone-dnssec-holder' });
    const dynDnsEl = el('div', { class: 'zone-dyndns-holder' });
    const listEl = el('div');
    const fact = (term, value) => el('span', {}, el('span', { text: `${term}: ` }), String(value));
    let bulk = null;

    const load = async () => {
        const [current, result, checks, dnssec, dynDns] = await Promise.all([
            api('GET', `/zones/${zone.id}`),
            api('GET', `/zones/${zone.id}/records`, {
                query: { page: state.page, limit: PAGE_SIZE, q: state.q, type: state.type, active: state.active, sort: 'name' },
            }),
            api('GET', `/zones/${zone.id}/checks`, { quiet: true }).catch(() => ({ items: [] })),
            zone.secondary ? null : api('GET', `/zones/${zone.id}/dnssec`, { quiet: true }).catch(() => null),
            // dynamic DNS (AES-38): admins only; 404 (no card) while it is off
            isAdmin() && !zone.secondary ? dynDnsOf(zone).catch(() => null) : null,
        ]);
        zone = current;
        fill(checksEl, zoneChecks(zone, checks.items, write, load));
        fill(dynDnsEl, dynDns ? zoneDynDns(zone, dynDns, load) : null);
        // the DS record at the parent is asked after the page is there: it is a lookup of the upstream
        fill(dnssecEl, dnssec ? zoneDnssec(zone, dnssec, write, load) : null);
        if (dnssec?.enabled) {
            api('GET', '/service/dnssec-parent', { query: { zoneId: zone.id }, quiet: true })
                .then((parent) => fill(dnssecEl, zoneDnssec(zone, dnssec, write, load, parent)))
                .catch(() => {});
        }
        if (result.page > result.pages && result.pages > 0) {
            state.page = result.pages;
            return load();
        }

        bulk?.choose([]);
        fill(summaryEl, 
            fact(t('od.zone.primary-ns'), zone.soa.host),
            fact(t('od.zone.mailbox'), zone.soa.admin),
            fact(t('od.zone.serial'), zone.soa.serial),
            fact(t('od.zone.default-ttl'), `${zone.ttl} s`),
            ...(zone.secondary
                ? [
                    fact(t('od.zone.copied-from'), zone.secondary.primary),
                    fact(t('od.zone.last-transfer'), formatDate(zone.secondary.transferredAt)),
                    fact(t('od.dash.last-check'), formatDate(zone.secondary.checkedAt)),
                    ...(zone.secondary.error ? [fact(t('od.zone.last-error'), zone.secondary.error)] : []),
                ]
                : []),
            activeBadge(zone.active),
            zone.secondary ? secondaryBadge(zone) : null
        );
        fill(listEl, 
            table(
                [
                    { title: t('od.dash.name'), cell: (record) => el('span', { class: 'mono', title: record.name, text: relativeName(record.name, zone.name) }) },
                    { title: t('od.rec.type'), cell: (record) => typeTag(record.type) },
                    { title: t('od.rec.value'), class: 'value', cell: (record) => recordValue(record) },
                    {
                        title: 'TTL',
                        class: 'num',
                        cell: (record) => (record.ttl ?? el('span', { class: 'muted', title: t('od.rec.zone-ttl'), text: `${zone.ttl}*` })),
                    },
                    { title: t('od.dash.state'), cell: (record) => recordState(record) },
                    ...(write
                        ? [{
                            title: '',
                            class: 'actions',
                            cell: (record) => [
                                button(t('od.zone.edit'), () => recordDialog(zone, record, load), 'small'),
                                button(t('od.ui.delete'), () => deleteRecord(zone, record, load), 'small danger'),
                            ],
                        }]
                        : []),
                ],
                result.items,
                state.q || state.type || state.active ? t('od.rec.no-match') : t('od.rec.zone-empty'),
                write ? { onSelect: bulk.choose } : {}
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
        breadcrumbs({ label: t('od.zone.title'), href: '#/zones' }, { label: zone.name }),
        head(
            zone.name,
            button(t('od.zf.export'), () => downloadZoneFile(zone)),
            write ? button(t('od.csv.import'), () => importCsvDialog(zone, load)) : null,
            write ? button(t('od.tpl.button'), () => templateDialog(zone, load)) : null,
            write ? button(t('od.rec.edit-zone'), () => zoneDialog(zone, load)) : null,
            write ? button(t('od.rec.add'), () => recordDialog(zone, null, load), 'primary') : null
        ),
        summaryEl,
        dnssecEl,
        dynDnsEl,
        checksEl,
        el(
            'div',
            { class: 'toolbar' },
            searchBox(t('od.rec.search'), (q) => {
                state.q = q;
                reload();
            }),
            filter(t('od.rec.type'), options([['', t('od.ui.all')], ...RECORD_TYPES.map((type) => [type, type])]), (type) => {
                state.type = type;
                reload();
            }),
            activeFilter((active) => {
                state.active = active;
                reload();
            })
        ),
        write ? (bulk = bulkBar(zone, load)).bar : null,
        listEl,
        el('p', { class: 'muted', text: t('od.rec.ttl-note') })
    );
    await load();
}

const targetLabels = () => ({
    A: t('od.rec.ipv4'),
    AAAA: t('od.rec.ipv6'),
    CNAME: t('od.rec.canonical'),
    NS: t('od.rec.ns'),
    PTR: t('od.rec.host'),
    SRV: t('od.rec.srv-target'),
    TXT: t('od.rec.text'),
    DNAME: t('od.rec.dname'),
    SVCB: t('od.rec.svcb'),
    HTTPS: t('od.rec.svcb'),
});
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
// DNSSEC of a zone (AES-34, AES-36): off until it is switched on; then the keys, the DS record for the parent, the key change
function zoneDnssec(zone, status, write, reload, parent = null) {
    const act = (method, path, message) => async () => {
        await api(method, `/zones/${zone.id}/dnssec${path}`);
        notice('ok', message);
        await reload();
    };
    const ask = (label, title, message, then, variant) => button(label, () => confirmDialog({ title, message, confirmLabel: label, onConfirm: then }), variant);
    if (!status.enabled) {
        return el('section', { class: 'card zone-dnssec' },
            el('h3', {}, 'DNSSEC ', badge(t('od.zone.not-signed'))),
            el('p', { class: 'muted', text: status.available ? t('od.dnssec.off') : t('od.dnssec.unavailable') }),
            write && status.available
                ? el('p', {}, ask(t('od.dnssec.on-button'), t('od.dnssec.on-title', { name: zone.name }), t('od.dnssec.on-about'),
                    act('POST', '', t('od.dnssec.on-done', { name: zone.name })), 'small primary'))
                : null);
    }
    const keys = [...status.keys].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
    return el('section', { class: 'card zone-dnssec' },
        el('h3', {}, 'DNSSEC ', badge(t('od.dnssec.signed'), 'ok')),
        el('h4', { text: t('od.dnssec.ds') }),
        el('p', { class: 'muted', text: t('od.dnssec.ds-about') }),
        ...keys.map((key) => el('p', {}, el('code', { class: 'break', text: key.ds }))),
        // what the parent publishes (asked of the upstream, validated): nobody checks the signatures until it has the DS record
        parent ? el('p', {}, t('od.dnssec.parent'), ' ', badge(t(`od.dnssec.parent-${parent.state}`), { ok: 'ok', missing: 'warn', partial: 'warn', other: 'danger', unknown: undefined }[parent.state])) : null,
        el('h4', { text: t('od.dnssec.keys') }),
        ...keys.map((key) => el('p', {},
            t('od.dnssec.key', { tag: key.keyTag, date: formatDate(key.createdAt) }), ' ',
            write && keys.length > 1
                ? ask(t('od.dnssec.remove-key'), t('od.dnssec.remove-title', { tag: key.keyTag }), t('od.dnssec.remove-about'),
                    act('DELETE', `/keys/${key.id}`, t('od.dnssec.removed', { tag: key.keyTag })), 'small danger')
                : null)),
        write
            ? el('p', {},
                keys.length < 2
                    ? ask(t('od.dnssec.new-key'), t('od.dnssec.new-key-title', { name: zone.name }), t('od.dnssec.new-key-about'), act('POST', '', t('od.dnssec.new-key-done')), 'small')
                    : null,
                ' ',
                ask(t('od.dnssec.off-button'), t('od.dnssec.off-title', { name: zone.name }), [t('od.dnssec.off-about'), parent && ['ok', 'partial', 'other'].includes(parent.state) ? t('od.dnssec.off-parent') : ''].filter(Boolean).join(' '), act('DELETE', '', t('od.dnssec.off-done', { name: zone.name })), 'small danger'))
            : null);
}

// Dynamic DNS of a zone (AES-38): the names whose addresses routers and ddclient set (dyndns2), for admins
// null while it is off: no card (an API before 2.18.0 answers 404, caught by the caller)
async function dynDnsOf(zone) {
    const status = await api('GET', '/dyndns/status', { quiet: true });
    if (status.enabled === false) return null;
    const credentials = status.ready ? (await api('GET', '/dyndns/credentials', { query: { zone: zone.id }, quiet: true })).items : [];
    return { status, credentials };
}

const DYN_TYPES = { A: ['A'], AAAA: ['AAAA'], both: ['A', 'AAAA'] };

function zoneDynDns(zone, { status, credentials }, reload) {
    if (!status.ready) {
        return el('section', { class: 'card zone-dyndns' },
            el('h3', {}, t('od.dyn.title'), ' ', badge(t('od.dyn.not-ready'), 'warn')),
            el('p', { class: 'muted', text: t('od.dyn.not-ready-about', { reason: status.reason }) }));
    }
    const revoke = (credential) => button(t('od.dyn.revoke'), () => confirmDialog({
        title: t('od.dyn.revoke-title', { name: credential.name }),
        message: t('od.dyn.revoke-about'),
        confirmLabel: t('od.dyn.revoke'),
        onConfirm: async () => {
            await api('DELETE', `/dyndns/credentials/${credential.id}`);
            notice('ok', t('od.dyn.revoked', { name: credential.name }));
            await reload();
        },
    }), 'small danger');
    return el('section', { class: 'card zone-dyndns' },
        el('h3', { text: t('od.dyn.title') }),
        el('p', { class: 'muted', text: t('od.dyn.about') }),
        credentials.length
            ? el('ul', { class: 'dyndns-list' }, credentials.map((credential) => el('li', {},
                el('span', { class: 'mono', text: relativeName(credential.name, zone.name) }), ' ',
                ...credential.types.map((type) => badge(type)), ' ',
                credential.label ? el('span', { text: credential.label }) : null, ' ',
                el('span', { class: 'muted small', text: credential.lastChangeAt ? t('od.dyn.changed', { date: formatDate(credential.lastChangeAt) }) : t('od.dyn.never') }), ' ',
                revoke(credential))))
            : el('p', { text: t('od.dyn.none') }),
        el('p', {}, button(t('od.dyn.add'), () => enrollDialog(zone, reload), 'small primary')));
}

function enrollDialog(zone, done) {
    formDialog({
        title: t('od.dyn.add-title', { zone: zone.name }),
        intro: t('od.dyn.add-about'),
        submitLabel: t('od.dyn.add'),
        fields: [
            { name: 'name', label: t('od.dyn.name'), placeholder: 'home', required: true, hint: t('od.dyn.name-hint', { zone: zone.name }) },
            {
                name: 'types', label: t('od.dyn.types'), type: 'select', value: 'A',
                options: [{ value: 'A', text: t('od.dyn.types-a') }, { value: 'AAAA', text: t('od.dyn.types-aaaa') }, { value: 'both', text: t('od.dyn.types-both') }],
            },
            { name: 'label', label: t('od.dyn.label'), placeholder: t('od.dyn.label-example') },
            { name: 'allowfrom', label: t('od.dyn.allowfrom'), placeholder: '203.0.113.0/24', hint: t('od.dyn.allowfrom-hint') },
        ],
        onSubmit: async (values) => {
            const allowfrom = String(values.allowfrom ?? '').split(',').map((entry) => entry.trim()).filter(Boolean);
            const made = await api('POST', '/dyndns/credentials', {
                body: { zone: zone.id, name: values.name, types: DYN_TYPES[values.types] ?? ['A'], label: values.label ?? '', allowfrom },
            });
            showKey(made);
            await done();
        },
    });
}

// The key of a new credential, this once, with the lines for ddclient and for a test with curl
function showKey(made) {
    const host = location.host;
    const ddclient = ['protocol=dyndns2', 'ssl=yes', `server=${host}`, `login=${made.username}`, `password='${made.key}'`, made.name].join('\n');
    const curl = `curl -u '${made.username}:${made.key}' 'https://${host}/nic/update?hostname=${made.name}'`;
    const secrets = el('div');
    generateSecretRow({ parent: secrets, label: t('od.dyn.username'), value: made.username });
    generateSecretRow({ parent: secrets, label: t('od.dyn.key'), value: made.key });
    showDialog({
        title: t('od.dyn.key-title', { name: made.name }),
        content: [
            el('p', { text: t('od.dyn.key-once') }),
            secrets,
            el('h4', { text: 'ddclient' }),
            el('pre', { class: 'csv-example', text: ddclient }),
            el('h4', { text: t('od.dyn.test') }),
            el('pre', { class: 'csv-example', text: curl }),
        ],
        buttons: [{ text: t('od.zf.close'), value: true, variant: 'primary', autofocus: true }],
    });
}

function zoneChecks(zone, problems, write, reload) {
    if (!problems.length) return null;
    const repair = (problem) => {
        if (!write || !problem.repair) return null;
        if (problem.repair.record) {
            const { record } = problem.repair;
            return button(t('od.check.add', { type: record.type, target: record.data.target }), async () => {
                try {
                    await api('POST', `/zones/${zone.id}/records`, { body: record });
                    notice('ok', t('od.check.added', { type: record.type }));
                    await reload();
                } catch (err) {
                    showError(err);
                }
            }, 'small primary');
        }
        return button(t('od.check.add-record', { type: problem.repair.form.type }), () => recordDialog(zone, null, reload, problem.repair.form), 'small');
    };
    return el('section', { class: 'card zone-checks' },
        el('h3', { text: t('od.check.title', { count: problems.length }) }),
        el('ul', { class: 'check-list' }, problems.map((problem) => el('li', {},
            badge(problem.severity === 'error' ? t('od.rec.error') : t('od.rec.warning'), problem.severity === 'error' ? 'danger' : 'warn'),
            ' ', el('span', { text: problem.message }), ' ', repair(problem)))));
}

// preset: { name, type } of a new record (the repair of a check)
function recordDialog(zone, record, done, preset = null) {
    const data = record?.data || {};
    // a record of a type without a form of its own (HINFO, TYPE65280) is edited as hex
    const generic = (type) => type === OTHER_TYPE || (type && !RECORD_TYPES.includes(type));
    const of = (...types) => (raw) => types.includes(raw.type) || (types.includes(OTHER_TYPE) && generic(raw.type));
    const path = zone ? `/zones/${zone.id}/records` : '/records';
    const typeOptions = [...RECORD_TYPES.map((type) => [type, type]), [OTHER_TYPE, t('od.rec.other-type')]];
    if (record && generic(record.type)) typeOptions.push([record.type, record.type]);
    const number = (name, label, value, min, max, types, hint) => ({ name, label, type: 'number', value: value ?? '', min, max, show: of(...types), hint });

    formDialog({
        title: record ? t('od.rec.edit-title', { type: record.type }) : zone ? t('od.rec.add-to', { zone: zone.name }) : t('od.rec.add'),
        intro: zone || record ? null : t('od.rec.own-intro'),
        fields: [
            zone
                ? {
                    name: 'name', label: t('od.dash.name'), value: record ? relativeName(record.name, zone.name) : preset ? relativeName(preset.name, zone.name) : '', required: true, placeholder: 'www',
                    hint: t('od.rec.name-hint', { zone: zone.name }),
                }
                : {
                    name: 'name', label: t('od.rec.name'), value: record?.name, required: true, placeholder: 'nas.home.example',
                    hint: t('od.rec.name-full-hint'),
                },
            {
                name: 'type', label: t('od.rec.type'), type: 'select', options: options(typeOptions),
                value: record?.type || preset?.type || 'A', disabled: Boolean(record), hint: record ? t('od.rec.no-type-change') : null,
            },
            {
                name: 'otherType', label: t('od.rec.data-type'), value: '', required: true, send: false, show: (raw) => raw.type === OTHER_TYPE,
                placeholder: 'TYPE65280', hint: t('od.rec.data-type-hint'),
            },
            {
                // required by the API for every type but SVCB and HTTPS; it says so at the field
                name: 'data.target', label: (raw) => targetLabels()[raw.type], value: data.target,
                show: of('A', 'AAAA', 'CNAME', 'NS', 'PTR', 'SRV', 'TXT', 'DNAME', 'SVCB', 'HTTPS'),
                placeholder: TARGET_PLACEHOLDERS[record?.type || 'A'],
            },
            { name: 'data.exchange', label: t('od.rec.mx'), value: data.exchange, required: true, show: of('MX'), placeholder: 'mail.example.com' },
            {
                name: 'data.priority', type: 'number', value: data.priority ?? '', min: 0, max: 65535, show: of('MX', 'SRV', 'SVCB', 'HTTPS'),
                label: (raw) => (['SVCB', 'HTTPS'].includes(raw.type) ? t('od.rec.priority-svcb') : t('od.rec.priority')),
            },
            number('data.weight', t('od.rec.weight'), data.weight, 0, 65535, ['SRV']),
            { name: 'data.port', label: t('od.rec.port'), type: 'number', value: data.port, required: true, min: 1, max: 65535, show: of('SRV') },
            {
                name: 'data.params', label: t('od.rec.params'), value: data.params && Object.keys(data.params).length ? JSON.stringify(data.params) : '',
                show: of('SVCB', 'HTTPS'), placeholder: '{"alpn": ["h2", "h3"], "port": 8443}',
                hint: t('od.rec.params-hint'),
            },
            // CAA (RFC 8659)
            number('data.flags', t('od.rec.flags-caa'), data.flags, 0, 255, ['CAA']),
            {
                name: 'data.tag', label: t('od.rec.tag'), type: 'select', value: data.tag ?? 'issue', show: of('CAA'),
                options: options([['issue', t('od.rec.issue')], ['issuewild', t('od.rec.issuewild')], ['iodef', t('od.rec.iodef')]]),
            },
            { name: 'data.value', label: t('od.rec.value'), value: data.value, required: true, show: of('CAA'), placeholder: 'letsencrypt.org', hint: t('od.rec.caa-hint') },
            // TLSA (RFC 6698)
            number('data.usage', t('od.rec.usage'), data.usage, 0, 3, ['TLSA'], t('od.rec.usage-hint')),
            number('data.selector', t('od.rec.selector'), data.selector, 0, 1, ['TLSA'], t('od.rec.selector-hint')),
            number('data.matchingType', t('od.rec.matching'), data.matchingType, 0, 2, ['TLSA'], t('od.rec.matching-hint')),
            { name: 'data.certificate', label: t('od.rec.certificate'), value: data.certificate, required: true, show: of('TLSA'), hint: t('od.rec.certificate-hint') },
            // SSHFP (RFC 4255)
            number('data.algorithm', t('od.rec.algorithm'), data.algorithm, 1, 255, ['SSHFP'], t('od.rec.algorithm-hint')),
            number('data.fingerprintType', t('od.rec.fp-type'), data.fingerprintType, 1, 2, ['SSHFP'], t('od.rec.fp-type-hint')),
            { name: 'data.fingerprint', label: t('od.rec.fp'), value: data.fingerprint, required: true, show: of('SSHFP'), hint: t('od.rec.fp-hint') },
            // NAPTR (RFC 3403); its flags are text, the flags of CAA a number: sent as data.flags (onSubmit)
            number('data.order', t('od.rec.order'), data.order, 0, 65535, ['NAPTR']),
            number('data.preference', t('od.rec.preference'), data.preference, 0, 65535, ['NAPTR']),
            { name: 'naptrFlags', label: t('od.rec.flags'), value: record?.type === 'NAPTR' ? data.flags : '', send: false, show: of('NAPTR'), placeholder: 'S', hint: t('od.rec.flags-hint') },
            { name: 'data.service', label: t('od.dash.service'), value: data.service, show: of('NAPTR'), placeholder: 'SIP+D2U' },
            { name: 'data.regexp', label: t('od.rec.regexp'), value: data.regexp, show: of('NAPTR'), placeholder: '!^.*$!sip:info@example.com!' },
            { name: 'data.replacement', label: t('od.rec.replacement'), value: data.replacement, show: of('NAPTR'), placeholder: '_sip._udp.example.com' },
            // any other data type
            { name: 'data.rdata', label: t('od.rec.rdata'), value: data.rdata, show: of(OTHER_TYPE), hint: t('od.rec.rdata-hint'), blank: 'empty' },
            zone
                ? {
                    name: 'ttl', label: t('od.rec.ttl'), type: 'number', value: record?.ttl ?? '', min: 0, blank: 'null',
                    placeholder: `${zone.ttl}`, hint: t('od.rec.ttl-zone-hint'),
                }
                : {
                    name: 'ttl', label: t('od.rec.ttl'), type: 'number', value: record?.ttl ?? '', min: 0, blank: 'null',
                    placeholder: '3600', hint: t('od.rec.ttl-server-hint'),
                },
            // AES-39: the PTR record of an address, made together with it (the API answers what became of it)
            {
                name: 'ptr', label: t('od.ptr.also'), type: 'checkbox', value: false, hint: t('od.ptr.hint'),
                show: (raw) => !record && ['A', 'AAAA'].includes(raw.type),
            },
            { name: 'active', label: t('od.zone.active-dns'), type: 'checkbox', value: record ? record.active : true },
            // AES-42: switched on and off by the server at these times (local time here, sent with its offset)
            { name: 'activeFrom', label: t('od.rec.active-from'), type: 'datetime-local', value: localTime(record?.activeFrom), send: false, hint: t('od.rec.active-from-hint') },
            { name: 'activeUntil', label: t('od.rec.active-until'), type: 'datetime-local', value: localTime(record?.activeUntil), send: false, hint: t('od.rec.active-until-hint') },
        ],
        onSubmit: async (values, raw) => {
            if (!record && values.type === OTHER_TYPE) values.type = String(raw.otherType || '').trim();
            Object.assign(values, plannedTimes(record, raw));
            // a private key (or a PEM file) in a TXT record would be published to everybody (AES-41)
            if ((values.type || record?.type) === 'TXT' && looksSecret(values.data?.target)) throw fieldError('data.target', t('od.mail.secret'));
            if (values.data && (values.type || record?.type) === 'NAPTR' && raw.naptrFlags) values.data.flags = String(raw.naptrFlags).trim();
            if (typeof values.data?.params === 'string') {
                try {
                    values.data.params = JSON.parse(values.data.params);
                } catch {
                    throw fieldError('data.params', t('od.rec.json'));
                }
            }
            // what the API says of the type or the NAPTR flags is shown at their own fields
            const save = async (method, url) => {
                try {
                    return await api(method, url, { body: values });
                } catch (err) {
                    const details = err?.details;
                    if (details?.type && values.type !== OTHER_TYPE && raw.type === OTHER_TYPE) details.otherType = details.type;
                    if (details?.['data.flags'] && (values.type || record?.type) === 'NAPTR') details.naptrFlags = details['data.flags'];
                    throw err;
                }
            };
            if (record) {
                await save('PATCH', `${path}/${record.id}`);
                notice('ok', t('od.rec.saved'));
            } else {
                const created = await save('POST', path);
                if (created?.ptr) notice(created.ptr.created ? 'ok' : 'info', ptrMessage(created.ptr));
                else notice('ok', t('od.rec.added'));
            }
            await done();
        },
        onReady: (form) => {
            ttlPresets(form);
            // SPF, DMARC and DKIM values: checked while they are typed, and built in a form of their own (AES-41)
            if (zone) mailHelp(zone, record, form);
        },
    });
}

///--- The state of a record and its schedule, TTL presets (AES-42)

// The state of a record in the lists, with what is planned
const recordState = (record) => el('span', { class: 'record-state' }, activeBadge(record.active),
    ...[['activeFrom', 'od.rec.on-at'], ['activeUntil', 'od.rec.off-at']].filter(([field]) => record[field])
        .map(([field, key]) => el('span', { class: 'muted planned', text: t(key, { date: formatDate(record[field]) }) })));

// An ISO time as the value of a datetime-local field (local time, to the minute), and back
function localTime(iso) {
    if (!iso) return '';
    const at = new Date(iso);
    const two = (number) => String(number).padStart(2, '0');
    return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:${two(at.getMinutes())}`;
}

// The times of the form for the API: a time that is new must be in the future, until after from (said at the field)
function plannedTimes(record, raw) {
    const times = {};
    for (const field of ['activeFrom', 'activeUntil']) {
        const text = String(raw[field] ?? '').trim();
        if (!text) {
            times[field] = null;
            continue;
        }
        const at = new Date(text);
        if (Number.isNaN(at.getTime())) throw fieldError(field, t('od.rec.time-bad'));
        // sent back unchanged (to the minute): the time as it was, which the API keeps
        if (record?.[field] && localTime(record[field]) === text) times[field] = record[field];
        else if (at.getTime() <= Date.now()) throw fieldError(field, t('od.rec.time-past'));
        else times[field] = at.toISOString();
    }
    if (times.activeFrom && times.activeUntil && new Date(times.activeUntil) <= new Date(times.activeFrom)) {
        throw fieldError('activeUntil', t('od.rec.until-after'));
    }
    return times;
}

// Buttons under the TTL that fill in a usual value; "default" empties it (the TTL of the zone, or of the server)
function ttlPresets(form) {
    const ttl = form.fields.ttl;
    if (!ttl) return;
    const set = (value) => () => form.setValues({ ttl: value });
    ttl.element.after(el('div', { class: 'toolbar ttl-presets' },
        el('span', { class: 'muted', text: t('od.rec.ttl-presets') }),
        button(t('od.rec.ttl-5m'), set(300), 'small'),
        button(t('od.rec.ttl-1h'), set(3600), 'small'),
        button(t('od.rec.ttl-1d'), set(86400), 'small'),
        button(t('od.rec.ttl-default'), set(''), 'small')));
}

///--- The TXT records of mail (AES-41): SPF, DMARC, DKIM

// Under the value of a TXT record of a zone: the Build buttons and what the API finds in the value (as it is typed).
// The value goes in the body of a POST (never in a URL); a private key or a PEM file is not sent at all.
function mailHelp(zone, record, form) {
    const target = form.fields['data.target'];
    if (!target) return;
    const result = el('div', { class: 'mail-check', 'aria-live': 'polite' });
    const panel = el('div', { class: 'mail-help' },
        el('div', { class: 'toolbar' },
            el('span', { class: 'muted', text: t('od.mail.build') }),
            button(t('od.mail.spf'), () => spfBuilder(form, check), 'small'),
            button(t('od.mail.dmarc'), () => dmarcBuilder(zone, form, check), 'small'),
            button(t('od.mail.dkim'), () => dkimBuilder(form, check), 'small')),
        result);
    target.element.after(panel);
    const problemList = (problems) => el('ul', { class: 'check-list' }, problems.map((item) => el('li', {},
        badge(item.severity === 'error' ? t('od.rec.error') : t('od.rec.warning'), item.severity === 'error' ? 'danger' : 'warn'), ' ',
        el('span', { text: item.message }))));
    let asked = 0;
    const check = async () => {
        const raw = form.getRawValues();
        const isTxt = (record?.type || raw.type) === 'TXT';
        panel.hidden = !isTxt;
        const value = String(raw['data.target'] ?? '').trim();
        const mine = ++asked;
        if (!isTxt || !value) return fill(result);
        if (looksSecret(value)) return fill(result, problemList([{ severity: 'error', message: t('od.mail.secret') }]));
        let answer;
        try {
            answer = await api('POST', `/zones/${zone.id}/records/mail-check`, {
                body: { name: String(raw.name ?? '').trim() || '@', value, ...(record ? { id: record.id } : {}) },
            });
        } catch {
            answer = null; // a name that is not valid yet: its own field says so when it is saved
        }
        if (mine !== asked) return; // a newer value is being checked
        if (!answer?.kind) return fill(result);
        const kind = t(`od.mail.${answer.kind}`);
        if (!answer.problems.length) {
            return fill(result, el('p', { class: 'mail-ok' }, badge(t('od.mail.ok'), 'ok'), ' ',
                answer.lookups ? t('od.mail.ok-spf', { kind, count: answer.lookups.lookups, more: answer.lookups.exact ? '' : '+' }) : t('od.mail.ok-other', { kind })));
        }
        fill(result, problemList(answer.problems));
    };
    const later = debounce(check, 400);
    on(form.element, 'input', later);
    on(form.element, 'change', later);
    check();
}

// The name of the record, relative to the zone; '@' when it is the zone itself
const nameIn = (form) => String(form.getRawValues().name ?? '').trim() || '@';
const valueIn = (form) => String(form.getRawValues()['data.target'] ?? '').trim();

function spfBuilder(form, done) {
    const current = spfForm(valueIn(form));
    formDialog({
        title: t('od.mail.spf-title'),
        intro: current.replace ? t('od.mail.spf-replace-intro') : t('od.mail.spf-intro'),
        submitLabel: t('od.mail.use'),
        fields: [
            // A value the form can not show without changing what it allows is replaced only when that is asked for
            ...(current.replace ? [{ name: 'replace', label: t('od.mail.spf-replace'), type: 'checkbox', value: false }] : []),
            { name: 'mx', label: t('od.mail.spf-mx'), type: 'checkbox', value: current.mx },
            { name: 'a', label: t('od.mail.spf-a'), type: 'checkbox', value: current.a },
            { name: 'ips', label: t('od.mail.spf-ips'), value: current.ips.join(' '), placeholder: '192.0.2.10 198.51.100.0/24 2001:db8::/48', hint: t('od.mail.spf-ips-hint') },
            { name: 'includes', label: t('od.mail.spf-includes'), value: current.includes.join(' '), placeholder: '_spf.google.com spf.protection.outlook.com', hint: t('od.mail.spf-includes-hint') },
            {
                name: 'all', label: t('od.mail.spf-all'), type: 'select', value: current.all,
                options: options([['-all', t('od.mail.spf-fail')], ['~all', t('od.mail.spf-softfail')], ['?all', t('od.mail.spf-neutral')]]),
            },
            { name: 'others', label: t('od.mail.others'), value: current.others.join(' '), hint: t('od.mail.others-hint') },
        ],
        onSubmit: async (values) => {
            if (current.replace && !values.replace) throw fieldError('replace', t('od.mail.spf-replace-needed'));
            const placed = spfOthersProblem(values.others);
            if (placed) throw fieldError('others', t('od.mail.others-placed', { term: placed }));
            form.setValues({ name: nameIn(form), 'data.target': buildSpf(values) });
            await done();
        },
    });
}

function dmarcBuilder(zone, form, done) {
    const current = dmarcForm(valueIn(form));
    const policies = [['none', t('od.mail.p-none')], ['quarantine', t('od.mail.p-quarantine')], ['reject', t('od.mail.p-reject')]];
    const name = nameIn(form);
    formDialog({
        title: t('od.mail.dmarc-title'),
        intro: t('od.mail.dmarc-intro'),
        submitLabel: t('od.mail.use'),
        fields: [
            { name: 'p', label: t('od.mail.p'), type: 'select', value: current.p, options: options(policies) },
            { name: 'sp', label: t('od.mail.sp'), type: 'select', value: current.sp, options: options([['', t('od.mail.sp-same')], ...policies]) },
            { name: 'pct', label: t('od.mail.pct'), type: 'number', value: current.pct, min: 0, max: 100 },
            { name: 'rua', label: t('od.mail.rua'), value: current.rua.join(' '), placeholder: `dmarc@${zone.name}`, hint: t('od.mail.rua-hint') },
            { name: 'adkim', label: t('od.mail.adkim'), type: 'checkbox', value: current.adkim },
            { name: 'aspf', label: t('od.mail.aspf'), type: 'checkbox', value: current.aspf },
            { name: 'others', label: t('od.mail.dmarc-others'), value: current.others, hint: t('od.mail.dmarc-others-hint') },
        ],
        onSubmit: async (values) => {
            // DMARC is read at _dmarc.<domain> only
            const at = /^_dmarc(\.|$)/i.test(name) ? name : name === '@' ? '_dmarc' : `_dmarc.${name}`;
            form.setValues({ name: at, 'data.target': buildDmarc(values) });
            await done();
        },
    });
}

function dkimBuilder(form, done) {
    const value = valueIn(form);
    const name = nameIn(form);
    const selector = /^([^.]+)\._domainkey(\.|$)/i.exec(name)?.[1] ?? '';
    const kind = /(^|;)\s*k=ed25519/i.test(value) ? 'ed25519' : 'rsa';
    const key = looksSecret(value) ? '' : /(?:^|;)\s*p=([^;]*)/i.exec(value)?.[1]?.replace(/\s+/g, '') ?? '';
    formDialog({
        title: t('od.mail.dkim-title'),
        intro: t('od.mail.dkim-intro'),
        submitLabel: t('od.mail.use'),
        fields: [
            { name: 'selector', label: t('od.tpl.dkim-selector'), value: selector, required: true, placeholder: 'mail2026', hint: t('od.mail.selector-hint') },
            { name: 'k', label: t('od.mail.key-type'), type: 'select', value: kind, options: options([['rsa', 'RSA'], ['ed25519', 'Ed25519']]) },
            { name: 'key', label: t('od.tpl.dkim-key'), type: 'textarea', value: key, required: true, hint: t('od.mail.key-hint') },
        ],
        onSubmit: async (values) => {
            if (!/^[A-Za-z0-9_-]+$/.test(values.selector)) throw fieldError('selector', t('od.mail.selector-bad'));
            // checked here, in the browser: a private key never leaves it
            const parsed = dkimKey(values.key, values.k);
            if (parsed.error) throw fieldError('key', t(`od.mail.key-${parsed.error}`));
            const sub = /\._domainkey\.(.+)$/i.exec(name)?.[1];
            form.setValues({ name: `${values.selector}._domainkey${sub ? `.${sub}` : ''}`, 'data.target': `v=DKIM1; k=${values.k}; p=${parsed.p}` });
            await done();
        },
    });
}

// What became of the PTR record that was asked for with an A or AAAA record (AES-39)
function ptrMessage(ptr) {
    switch (ptr.reason) {
        case undefined: return t('od.ptr.created', { name: ptr.record?.name ?? '' });
        case 'no-reverse-zone': return t('od.ptr.no-zone', { zone: ptr.zone });
        case 'exists': return t('od.ptr.exists');
        case 'other-ptr': return t('od.ptr.other', { target: ptr.target });
        case 'read-only': return t('od.ptr.read-only', { zone: ptr.zone });
        default: return t('od.ptr.failed', { message: ptr.message ?? '' });
    }
}

// Bulk work on the records chosen on a page (AES-40): TTL, on, off, move to another zone, delete.
// zone: the zone of the page, or null for the standalone records. The API checks everything before it changes
// anything, so a refusal leaves every record as it was. Returns { bar, choose(rows) } for the table's onSelect.
function bulkBar(zone, reload) {
    let chosen = [];
    const path = zone ? `/zones/${zone.id}/records/bulk` : '/records/bulk';
    const countEl = el('span', { class: 'bulk-count', 'aria-live': 'polite' });
    const send = async (body, message) => {
        const result = await api('POST', path, { body: { ids: chosen.map((record) => record.id), ...body } });
        notice('ok', message(result));
        await reload();
    };
    const names = () => chosen.slice(0, 5).map((record) => `${record.name} ${record.type}`).join(', ') + (chosen.length > 5 ? ', …' : '');
    const ttl = () => formDialog({
        title: t('od.bulk.ttl-title', { count: chosen.length }),
        fields: [{ name: 'ttl', label: 'TTL', type: 'number', min: 0, max: 2147483647, blank: 'null', hint: t('od.bulk.ttl-hint') }],
        onSubmit: (values) => send({ action: 'ttl', ttl: values.ttl ?? null }, (result) => t('od.bulk.changed', { count: result.count })),
    });
    const move = async () => {
        const zones = (await api('GET', '/zones', { query: { limit: 100, sort: 'name' } })).items;
        // only the zones that can hold every chosen name (the API refuses the others)
        const inside = (name, zoneName) => name === zoneName || name.endsWith(`.${zoneName}`);
        const targets = zones.filter((other) => other.id !== zone?.id && !other.secondary && canEditZone(other.id)
            && chosen.every((record) => inside(record.name, other.name)));
        if (!targets.length) return notice('info', t('od.bulk.move-none'));
        formDialog({
            title: t('od.bulk.move-title', { count: chosen.length }),
            intro: t('od.bulk.move-hint'),
            submitLabel: t('od.bulk.move'),
            fields: [{ name: 'zone', label: t('od.bulk.move-zone'), type: 'select', value: targets[0].id, options: targets.map((other) => ({ value: other.id, text: other.name })) }],
            onSubmit: (values) => send({ action: 'move', zone: values.zone }, (result) => t('od.bulk.moved', { count: result.count, zone: result.zone })),
        });
    };
    const remove = () => confirmDialog({
        title: t('od.bulk.delete-title', { count: chosen.length }),
        message: t('od.bulk.delete-about', { names: names() }),
        onConfirm: () => send({ action: 'delete' }, (result) => t('od.bulk.deleted', { count: result.count })),
    });
    const bar = attr(el('div', { class: 'toolbar bulk-bar', role: 'group', 'aria-label': t('od.bulk.label') },
        countEl,
        button(t('od.bulk.ttl'), ttl, 'small'),
        button(t('od.bulk.enable'), () => send({ action: 'enable' }, (result) => t('od.bulk.changed', { count: result.count })), 'small'),
        button(t('od.bulk.disable'), () => send({ action: 'disable' }, (result) => t('od.bulk.changed', { count: result.count })), 'small'),
        button(t('od.bulk.move'), move, 'small'),
        button(t('od.ui.delete'), remove, 'small danger')), { hidden: true });
    const choose = (rows) => {
        chosen = rows;
        bar.hidden = !rows.length;
        countEl.textContent = t('od.bulk.selected', { count: rows.length });
    };
    return { bar, choose };
}

function deleteRecord(zone, record, done) {
    confirmDialog({
        title: t('od.rec.delete-title', { type: record.type }),
        message: t(zone ? 'od.rec.delete-from' : 'od.rec.delete-own', { record: `${record.name} ${record.type} ${recordValue(record)}`, zone: zone?.name }),
        onConfirm: async () => {
            await api('DELETE', zone ? `/zones/${zone.id}/records/${record.id}` : `/records/${record.id}`);
            notice('ok', t('od.rec.deleted'));
            await done();
        },
    });
}

///--- Standalone records

export async function records(pageEl) {
    const state = { page: 1, q: '', type: '', active: '' };
    const write = canWriteDns();
    const listEl = el('div');
    const bulk = write ? bulkBar(null, () => load()) : null;

    const load = async () => {
        bulk?.choose([]);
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
                    { title: t('od.dash.name'), cell: (record) => el('span', { class: 'mono', text: record.name }) },
                    { title: t('od.rec.type'), cell: (record) => typeTag(record.type) },
                    { title: t('od.rec.value'), class: 'value', cell: (record) => recordValue(record) },
                    { title: 'TTL', class: 'num', cell: (record) => record.ttl ?? el('span', { class: 'muted', title: t('od.rec.server-ttl'), text: '3600*' }) },
                    { title: t('od.dash.state'), cell: (record) => recordState(record) },
                    { title: t('od.zone.changed'), cell: (record) => formatDate(record.updatedAt) },
                    ...(write
                        ? [{
                            title: '',
                            class: 'actions',
                            cell: (record) => [
                                button(t('od.zone.edit'), () => recordDialog(null, record, load), 'small'),
                                button(t('od.ui.delete'), () => deleteRecord(null, record, load), 'small danger'),
                            ],
                        }]
                        : []),
                ],
                result.items,
                state.q || state.type || state.active ? t('od.rec.no-match') : t('od.rec.standalone-empty'),
                write ? { onSelect: bulk.choose } : {}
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
        head(t('od.rec.title'), write ? button(t('od.rec.add'), () => recordDialog(null, null, load), 'primary') : null),
        el('p', {
            class: 'muted',
            text: t('od.rec.about'),
        }),
        el(
            'div',
            { class: 'toolbar' },
            searchBox(t('od.rec.search'), (q) => {
                state.q = q;
                reload();
            }),
            filter(t('od.rec.type'), options([['', t('od.ui.all')], ...RECORD_TYPES.map((type) => [type, type])]), (type) => {
                state.type = type;
                reload();
            }),
            activeFilter((active) => {
                state.active = active;
                reload();
            })
        ),
        bulk?.bar ?? null,
        listEl
    );
    await load();
}

///--- Lookup

const lookupErrors = () => ({
    ENOTFOUND: t('od.dash.no-name'),
    ENODATA: t('od.look.no-data'),
    ESERVFAIL: t('od.look.servfail'),
    EDNSSEC_BOGUS: t('od.look.dnssec'),
    EREFUSED: t('od.dash.refused'),
    ETIMEOUT: t('od.look.timeout'),
    ENOTIMP: t('od.look.notimp'),
});

export function lookup(pageEl) {
    const nameEl = attr(control({ inputType: 'text', id: 'lookup_name', class: 'input' }), {
        placeholder: 'www.example.com', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none', required: true,
    });
    const typeEl = select(LOOKUP_TYPES.map((type) => ({ value: type, text: type })), 'A', { id: 'lookup_type' });
    const submitEl = control({ inputType: 'submit', value: t('od.look.submit'), class: 'button primary' });
    const resultEl = el('div', { class: 'result', 'aria-live': 'polite' });

    const formEl = on(el(
        'form',
        { class: 'toolbar' },
        el('label', { for: 'lookup_name', class: 'grow' }, t('od.dash.name'), nameEl),
        el('label', { for: 'lookup_type' }, t('od.rec.type'), typeEl),
        submitEl
    ), 'submit', async (event) => {
        event.preventDefault();
        submitEl.disabled = true;
        try {
            const r = await api('GET', '/service/lookup', { query: { name: nameEl.value.trim(), type: typeEl.value } });
            const outcome = r.error
                ? badge(lookupErrors()[r.error] || r.error, r.error === 'ENOTFOUND' || r.error === 'ENODATA' ? 'warn' : 'danger')
                : badge(t('od.look.count', { count: r.answers.length }), 'ok');
            fill(resultEl,
                windowBox(`${r.type} ${r.name}`, [
                    facts([
                        [t('od.look.from'), {
                            zone: t('od.look.zone', { zone: r.zone }), records: t('od.look.records'),
                            blocklist: t('od.look.blocklist'), blockrule: t('od.look.blockrule'),
                        }[r.source] || t('od.look.upstream')],
                        [t('od.look.result'), outcome],
                        ...(r.dnssec ? [['DNSSEC', { secure: badge(t('od.look.valid'), 'ok'), insecure: badge(t('od.zone.not-signed')), bogus: badge(t('od.look.bogus'), 'danger') }[r.dnssec]]] : []),
                    ]),
                    r.answers.length ? el('ul', { class: 'mono' }, r.answers.map((answer) => el('li', { text: answer }))) : null,
                ], { className: 'lookup-window', note: `${r.ms} ms` })
            );
        } catch (err) {
            showError(err);
        } finally {
            submitEl.disabled = false;
        }
    });

    append(pageEl, 
        head(t('od.look.title')),
        el('p', {
            class: 'muted',
            text: t('od.look.about'),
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
                        title: t('od.user.username'),
                        class: 'wrap-any',
                        cell: (user) => [user.username, user.id === session.user.id ? el('span', { class: 'muted', text: t('od.user.you') }) : null],
                    },
                    { title: t('od.dash.name'), class: 'wrap-any', cell: (user) => user.displayName || '–' },
                    { title: t('od.user.email'), class: 'wrap-any', cell: (user) => user.email },
                    {
                        title: t('od.user.role'),
                        cell: (user) => [
                            badge(user.role, user.role === 'admin' ? 'ok' : ''),
                            // an admin change cut short (AES-21): acts as a reader until saved again
                            user.adminPending ? attr(badge(t('od.user.pending'), 'warn'), { title: t('od.user.pending-about') }) : null,
                        ],
                    },
                    { title: t('od.zone.title'), cell: (user) => zoneAccessText(user) },
                    { title: t('od.dash.state'), cell: (user) => [activeBadge(user.active), user.twoFactor ? [' ', badge('2FA', 'ok')] : null] },
                    { title: t('od.user.last-signin'), cell: (user) => formatDate(user.lastLoginAt) },
                    {
                        title: '',
                        class: 'actions',
                        cell: (user) =>
                            user.id === session.user.id
                                ? [button(t('od.zone.edit'), () => userDialog(user, load), 'small'), link('#/account', t('od.user.account'))]
                                : [
                                    button(t('od.zone.edit'), () => userDialog(user, load), 'small'),
                                    button(t('od.user.password'), () => passwordDialog(user), 'small'),
                                    button(t('od.user.tokens'), () => userTokensDialog(user).catch(showError), 'small'),
                                    user.twoFactor ? button(t('od.user.reset-2fa'), () => resetTwoFactorDialog(user, load).catch(showError), 'small') : null,
                                    button(t('od.ui.delete'), () => deleteUser(user, load), 'small danger'),
                                ],
                    },
                ],
                result.items,
                t('od.user.no-match'),
                // eight columns and up to five buttons a row: stacked as cards up to 900 px (AES-114)
                { stackAt: 900 }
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
        head(t('od.user.title'), button(t('od.user.add'), () => userDialog(null, load), 'primary')),
        el(
            'div',
            { class: 'toolbar' },
            searchBox(t('od.user.search'), (q) => {
                state.q = q;
                reload();
            }),
            filter(t('od.user.role'), options([['', t('od.ui.all')], ...roleOptions()]), (role) => {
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
            text: t('od.user.access-help', { write: (session.info?.dnsWriteRoles || ['admin', 'editor']).join(', '), monitor: (session.info?.monitoringRoles || ['admin']).join(', ') }),
        })
    );
    await load();
}

const passwordHint = () => t('od.reset.hint');
const roleOptions = () => [['reader', t('od.user.reader')], ['editor', t('od.user.editor')], ['admin', t('od.user.admin')]];
const zoneRights = () => [['none', t('od.user.none-right')], ['read', t('od.user.read')], ['edit', t('od.zone.edit')]];

function zoneAccessText(user) {
    if (user.role === 'admin') return t('od.user.all-admin');
    const all = { read: t('od.user.all-read'), edit: t('od.user.all-edit') }[user.allZones];
    const single = user.zones?.length ? t('od.user.zones', { count: user.zones.length }) : '';
    return [all, single].filter(Boolean).join(', ') || t('od.user.none');
}

async function userDialog(user, done) {
    // the zones to grant (AES-21): the first 100 by name, enough for a home network
    const zones = (await api('GET', '/zones', { query: { limit: 100, sort: 'name' } })).items;
    const granted = new Map((user?.zones || []).map((grant) => [String(grant.zone), grant.rights]));
    const own = user?.id === session.user.id;
    formDialog({
        title: user ? t('od.user.edit-title', { name: user.username }) : t('od.user.add'),
        fields: [
            {
                name: 'username', label: t('od.user.username'), value: user?.username, required: true, maxlength: 32,
                hint: t('od.user.name-hint'),
            },
            { name: 'email', label: t('od.user.email'), type: 'email', value: user?.email, required: true },
            { name: 'displayName', label: t('od.user.display'), value: user?.displayName, blank: 'empty', maxlength: 100 },
            ...(user ? [] : [{ name: 'password', label: t('od.user.password'), type: 'password', required: true, hint: passwordHint(), autocomplete: 'new-password' }]),
            {
                name: 'role', label: t('od.user.role'), type: 'select', options: options(roleOptions()), value: user?.role || 'reader',
                // nobody changes their own role (the server refuses it)
                disabled: own,
                hint: own ? t('od.user.own-role') : t('od.user.role-hint'),
            },
            {
                name: 'allZones', label: t('od.user.every-zone'), type: 'select', options: options(zoneRights()), value: user?.allZones || 'none',
                show: (raw) => (raw.role ?? user?.role) !== 'admin',
                hint: t('od.user.every-hint'),
            },
            ...zones.map((zone) => ({
                name: `grant_${zone.id}`, label: t('od.user.zone-label', { name: zone.name }), type: 'select', options: options(zoneRights()), value: granted.get(zone.id) || 'none', send: false,
                show: (raw) => (raw.role ?? user?.role) !== 'admin' && raw.allZones !== 'edit',
            })),
            { name: 'active', label: t('od.user.active'), type: 'checkbox', value: user ? user.active : true },
        ],
        onSubmit: async (values, raw) => {
            if (values.role !== 'admin' && (raw.role ?? user?.role) !== 'admin') {
                values.zones = zones
                    .filter((zone) => ['read', 'edit'].includes(raw[`grant_${zone.id}`]))
                    .map((zone) => ({ zone: zone.id, rights: raw[`grant_${zone.id}`] }));
            }
            if (user) {
                const saved = await api('PATCH', `/users/${user.id}`, { body: values });
                notice('ok', t('od.user.saved', { name: saved.username }));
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
                notice('ok', t('od.user.created', { name: created.username }));
            }
            await done();
        },
    });
}

function passwordDialog(user) {
    formDialog({
        title: t('od.user.new-password', { name: user.username }),
        intro: t('od.user.pw-intro'),
        fields: [
            { name: 'newPassword', label: t('od.reset.new'), type: 'password', required: true, hint: passwordHint(), autocomplete: 'new-password' },
            { name: 'confirm', label: t('od.reset.again'), type: 'password', required: true, send: false, autocomplete: 'new-password' },
        ],
        submitLabel: t('od.user.set-password'),
        onSubmit: async (values, raw) => {
            if (raw.newPassword !== raw.confirm) throw fieldError('confirm', t('od.user.pw-differ'));
            await api('PUT', `/users/${user.id}/password`, { body: values });
            notice('ok', t('od.user.password-changed', { name: user.username }));
        },
    });
}

function deleteUser(user, done) {
    confirmDialog({
        title: t('od.user.delete-title', { name: user.username }),
        message: t('od.user.delete-about'),
        onConfirm: async () => {
            await api('DELETE', `/users/${user.id}`);
            notice('ok', t('od.user.deleted', { name: user.username }));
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
    const targetEl = select(options([['log', t('od.log.general')], ['error', t('od.log.errors')], ['security', t('od.log.security')]]), 'log', { id: 'log_target' });
    const dateEl = control({ inputType: 'date', id: 'log_date', class: 'input', value: today(), max: today() });
    const linesEl = select(options([['100', '100'], ['200', '200'], ['500', '500'], ['1000', '1000']]), '200', { id: 'log_lines' });
    const outputEl = el('div');

    const load = async () => {
        const result = await api('GET', '/service/logs', { query: { target: targetEl.value, date: dateEl.value, lines: linesEl.value } });
        outputEl.replaceChildren();
        if (!result.lines.length) {
            append(outputEl, el('p', { class: 'empty', text: t('od.log.empty') }));
            return;
        }
        const logEl = el('pre', { class: 'log', tabindex: 0, text: result.lines.join('\n') });
        append(outputEl, windowBox(`${targetEl.selectedOptions[0]?.text ?? ''} ${dateEl.value}`.trim(), [
            result.truncated ? el('p', { class: 'muted', text: t('od.log.last', { count: result.lines.length }) }) : null,
            logEl,
        ], { className: 'log-window', note: `${t('od.log.entries')}: ${result.lines.length}` }));
        logEl.scrollTop = logEl.scrollHeight;
    };

    const reload = () => load().catch(showError);
    on(targetEl, 'change', reload);
    on(dateEl, 'change', reload);
    on(linesEl, 'change', reload);

    append(pageEl, 
        head(t('od.log.title'), button(t('od.dash.refresh'), load)),
        el(
            'div',
            { class: 'toolbar' },
            el('label', { for: 'log_target' }, t('od.log.log'), targetEl),
            el('label', { for: 'log_date' }, t('od.log.day'), dateEl),
            el('label', { for: 'log_lines' }, t('od.log.entries'), linesEl)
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
        label: t('od.shell.theme'),
        value: now.theme,
        options: THEMES.map((theme) => ({ value: theme.id, text: `${t(`od.theme.${theme.id}`)}: ${t(`od.theme.${theme.id}-about`)}` })),
        onChange: (value) => setTheme(value),
    });
    const modes = generateField({
        name: 'mode',
        type: 'radio',
        label: t('od.shell.mode'),
        value: now.mode,
        options: MODES.map((mode) => ({ value: mode.id, text: t(`od.mode.${mode.id}`) })),
        help: t('od.acct.mode-help'),
        onChange: (value) => setMode(value),
    });
    const cardEl = el('section', { class: 'card' }, el('h3', { text: t('od.acct.appearance') }), el('div', { class: 'athena-form form' }, themes.element, modes.element));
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
        append(pageEl, head(t('od.user.account')), twoFactorSection({ onSessionChange: () => events.setupDone().then(() => events.userChanged()).catch(showError) }));
        return;
    }
    const profileEl = el('section', { class: 'card' });
    const factsEl = el('div');

    const load = async () => {
        const me = await api('GET', `/users/${session.user.id}`);
        session.user = me;
        events.userChanged();

        fill(factsEl, 
            card(t('od.acct.yours'), [
                [t('od.user.role'), badge(me.role, me.role === 'admin' ? 'ok' : '')],
                [t('od.user.last-signin'), formatDate(me.lastLoginAt)],
                [t('od.acct.member'), formatDate(me.createdAt)],
                [t('od.dash.last-change'), formatDate(me.updatedAt)],
            ])
        );
        fill(profileEl, 
            el('h3', { text: t('od.acct.profile') }),
            inlineForm({
                fields: [
                    // The API lets only admins change a username, also their own
                    {
                        name: 'username', label: t('od.user.username'), value: me.username, required: true, maxlength: 32, disabled: !isAdmin(),
                        hint: isAdmin() ? t('od.acct.name-hint') : t('od.acct.name-admin'),
                    },
                    { name: 'displayName', label: t('od.user.display'), value: me.displayName, blank: 'empty', maxlength: 100, hint: t('od.acct.display-hint') },
                    { name: 'email', label: t('od.user.email'), type: 'email', value: me.email, required: true, hint: t('od.acct.email-hint') },
                ],
                submitLabel: t('od.acct.save'),
                onSubmit: async (values) => {
                    await api('PATCH', `/users/${me.id}`, { body: values });
                    notice('ok', t('od.acct.saved'));
                    await load();
                },
            })
        );
    };

    const passwordEl = el(
        'section',
        { class: 'card' },
        el('h3', { text: t('od.user.password') }),
        inlineForm({
            intro: t('od.acct.pw-intro'),
            fields: [
                { name: 'currentPassword', label: t('od.acct.current'), type: 'password', required: true, autocomplete: 'current-password' },
                { name: 'newPassword', label: t('od.reset.new'), type: 'password', required: true, hint: passwordHint(), autocomplete: 'new-password' },
                { name: 'confirm', label: t('od.reset.again'), type: 'password', required: true, send: false, autocomplete: 'new-password' },
            ],
            submitLabel: t('od.acct.change'),
            clear: true,
            onSubmit: async (values, raw) => {
                if (raw.newPassword !== raw.confirm) throw fieldError('confirm', t('od.user.pw-differ'));
                try {
                    await api('PUT', `/users/${session.user.id}/password`, { body: values });
                } catch (err) {
                    // The API names the field in its message, not in the details
                    if (err.status === 400 && /currentPassword/.test(err.message)) throw fieldError('currentPassword', t('od.acct.current-wrong'));
                    throw err;
                }
                setTimeout(() => events.signedOut(t('od.acct.changed')));
            },
        })
    );

    const tokensEl = tokensSection({ onSignOutEverywhere: () => setTimeout(() => events.signedOut(t('od.acct.revoked'))) });
    const twoFactorEl = twoFactorSection();
    append(pageEl, head(t('od.user.account')), el('div', { class: 'cards wide' }, profileEl, passwordEl, appearanceCard()), twoFactorEl, tokensEl, factsEl);
    await load();
}

///--- Settings

const sources = () => ({ environment: t('od.dash.environment'), saved: t('od.set.saved-here'), default: t('od.set.default-source') });

function settingText(setting, value) {
    if (setting.secret) return el('span', { class: 'muted', text: setting.isSet ? t('od.set.secret-set') : t('od.set.secret-not') });
    if (value === undefined) return el('span', { class: 'muted', text: t('od.set.not-shown') });
    if (setting.type === 'bool') return value ? t('od.set.yes') : t('od.set.no');
    if (setting.options) return setting.options.find((option) => option.value === value)?.text ?? String(value);
    if (setting.type === 'list') return value.length ? value.join(', ') : el('span', { class: 'muted', text: 'none' });
    return value === '' ? el('span', { class: 'muted', text: t('od.set.empty') }) : String(value);
}

const settingDefault = (setting) => setting.options?.find((option) => option.value === setting.fallback)?.text ?? setting.fallback;

// Restart now (AES-61): the server stops in order and its service manager starts it again. The page waits until the
// server answers again (GET /health), then shows the settings again
function restartNow(show) {
    confirmDialog({
        title: t('od.set.restart-title'),
        message: t('od.set.restart-about'),
        confirmLabel: t('od.set.restart'),
        onConfirm: async () => {
            await api('POST', '/service/restart');
            notice('info', t('od.set.restarting'));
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
            notice('ok', t('od.set.running-again'));
            show(await api('GET', '/service/config'));
            return;
        }
        await wait(1000);
    }
    notice('error', t('od.set.no-answer'));
}

// The connections of DNS over TCP now, and what the limits did since the start (AES-30)
function tcpLimitsText(tcp) {
    const closed = tcp.idleClosed + tcp.messageTimeouts + tcp.lifetimeClosed + tcp.queryLimitClosed + tcp.bufferClosed;
    return t('od.set.tcp', { open: tcp.open, refused: tcp.refused, closed, idle: tcp.idleClosed, slow: tcp.messageTimeouts, life: tcp.lifetimeClosed, most: tcp.queryLimitClosed, buffer: tcp.bufferClosed });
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
                    ? t('od.set.wait')
                    : t('od.set.wait-manual')),
                // only where a service manager starts the server again (AES-61)
                result.restart?.available ? el('div', { class: 'actions' }, button(t('od.set.restart'), () => restartNow(show), 'primary')) : null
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
                    group.title === `E-mail` ? button(t('od.set.test'), () => testMailDialog(), 'small') : null,
                    editable.length ? button(t('od.zone.edit'), () => settingsDialog(group, show), 'small') : null
                ),
                table(
                    [
                        { title: t('od.set.setting'), cell: (setting) => setting.label },
                        {
                            title: t('od.rec.value'),
                            class: 'value',
                            cell: (setting) => [
                                settingText(setting, setting.value),
                                'pending' in setting
                                    ? el('div', {}, badge(t('od.set.after-badge'), 'warn'), ' ', settingText(setting, setting.pending))
                                    : null,
                            ],
                        },
                        {
                            title: t('od.set.from'),
                            cell: (setting) => badge(sources()[setting.source], setting.source === 'default' ? '' : 'ok'),
                        },
                        {
                            title: t('od.set.changes'),
                            cell: (setting) => {
                                if (setting.source === 'environment') return el('span', { class: 'muted', text: t('od.set.fixed-by', { env: setting.env }) });
                                if (!setting.editable) return el('span', { class: 'muted', text: t('od.set.only-with', { env: setting.env }) });
                                return setting.live ? t('od.set.at-once') : t('od.set.after');
                            },
                        },
                    ],
                    group.settings,
                    null,
                    // Cards under 860 px of table: below that the columns next to the origin badge get too narrow (AES-117)
                    { stackAt: 860, fit: false }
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
        head(t('od.zone.settings'), button(t('od.dash.refresh'), async () => show(await api('GET', '/service/config')))),
        el('p', {
            class: 'muted',
            text: t('od.set.about'),
        }),
        noticeEl,
        groupsEl
    );
    show(await api('GET', '/service/config'));
}

// A mail to an address, to see that the settings work
function testMailDialog() {
    formDialog({
        title: t('od.set.test'),
        intro: t('od.set.test-intro'),
        submitLabel: t('od.set.send'),
        fields: [{ name: 'to', label: t('od.set.to'), type: 'email', required: true, value: session.user?.email, autocomplete: 'email' }],
        onSubmit: async (values) => {
            await api('POST', '/service/mail/test', { body: values });
            notice('ok', t('od.set.test-sent', { to: values.to }));
        },
    });
}

function settingsDialog(group, done) {
    const editable = group.settings.filter((setting) => setting.editable);
    // What is saved wins over what the server still runs with
    const current = (setting) => ('pending' in setting ? setting.pending : setting.value);
    const shown = (setting) => (setting.secret ? '' : setting.type === 'list' ? current(setting).join(', ') : current(setting));

    formDialog({
        title: t('od.set.group-title', { group: group.title }),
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
                setting.secret ? t('od.set.keep') : null,
                setting.type === 'bool' || setting.secret ? null : t('od.set.default', { value: setting.type === 'list' ? setting.fallback.join(', ') || t('od.user.none') : settingDefault(setting) }),
                setting.live ? null : t('od.set.takes'),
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
            notice('ok', waits ? t('od.set.saved-restart') : t('od.set.saved-applied'));
            // The name of the server and the roles are also what the page itself shows
            session.info = await api('GET', '/service/info', { quiet: true }).catch(() => session.info);
            events.userChanged();
            done(result);
        },
    });
}
