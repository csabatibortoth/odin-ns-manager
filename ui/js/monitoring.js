// The monitoring: the queries the DNS server answered, its clients, and the
// most asked names. For the roles that may read it.

import { api, canWriteDns } from './api.js';
import {
    el, control, button, table, badge, notice, showError, debounce, formDialog, confirmDialog, formatDate,
    PAGE_SIZE, link, head, options, searchBox, filter, listLoader, append, fill, attr, on,
} from './ui.js';
import { formatNumber } from './charts.js';
import { ruleDialog } from './blocking.js';
import { t, language } from './i18n.js';

const QUERY_TYPES = ['A', 'AAAA', 'CNAME', 'HTTPS', 'MX', 'NS', 'PTR', 'SOA', 'SRV', 'TXT'];
const statuses = () => [['NOERROR', t('od.mon.answered')], ['NXDOMAIN', t('od.dash.no-name')], ['SERVFAIL', t('od.look.servfail')], ['REFUSED', t('od.dash.refused')], ['NOTIMP', t('od.look.notimp')]];
const STATUS_KINDS = { NOERROR: 'ok', NXDOMAIN: 'warn' };

const queriesOf = (address) => `#/queries/${encodeURIComponent(address)}`;
const time = (value) => {
    const date = new Date(value);
    return el('span', { title: date.toLocaleString(language()), text: date.toLocaleTimeString(language()) });
};

///--- Query log

// client: the address of a client, to show its queries only
export async function queries(pageEl, client) {
    const state = { page: 1, q: '', client: client || '', type: '', status: '', blocked: '' };
    const write = canWriteDns();
    const listEl = el('div');

    const load = listLoader(
        listEl,
        state,
        () => api('GET', '/monitoring/queries', {
            query: { page: state.page, limit: PAGE_SIZE, q: state.q, client: state.client, type: state.type, status: state.status, blocked: state.blocked },
        }),
        [
            { title: t('od.look.time'), cell: (query) => time(query.time) },
            { title: t('od.mon.client'), cell: (query) => el('a', { class: 'mono', href: queriesOf(query.client), text: query.client }) },
            { title: t('od.dash.name'), class: 'value', cell: (query) => query.name },
            { title: t('od.rec.type'), cell: (query) => badge(query.type) },
            {
                title: t('od.dash.answer'),
                cell: (query) => (query.blocked ? badge(t('od.dash.blocked'), 'danger') : badge(statuses().find(([code]) => code === query.status)?.[1] || query.status, STATUS_KINDS[query.status] || 'danger')),
            },
            { title: t('od.mon.time-ms'), class: 'num', cell: (query) => formatNumber(query.durationMs) },
            ...(write
                ? [{
                    title: '',
                    class: 'actions',
                    cell: (query) =>
                        (query.blocked
                            ? button(t('od.mon.allow'), () => ruleDialog(null, null, { domain: query.name, action: 'allow' }), 'small')
                            : button(t('od.block.block'), () => ruleDialog(null, null, { domain: query.name, action: 'block' }), 'small')),
                }]
                : []),
        ],
        () => (state.q || state.client || state.type || state.status || state.blocked ? t('od.mon.no-query-match') : t('od.mon.no-queries'))
    );
    const reload = () => {
        state.page = 1;
        load().catch(showError);
    };

    const clientEl = attr(control({ inputType: 'text', class: 'input', value: state.client || undefined }), { placeholder: t('od.mon.any'), size: 16, spellcheck: 'false' });
    on(clientEl, 'input', debounce(() => {
        state.client = clientEl.value.trim();
        reload();
    }));

    append(pageEl, 
        head(
            t('od.dash.queries'),
            button(t('od.dash.refresh'), load),
            button(t('od.mon.clear-log'), () => confirmDialog({
                title: t('od.mon.clear-title'),
                message: t('od.mon.clear-about'),
                confirmLabel: t('od.mon.clear'),
                onConfirm: async () => {
                    const { deleted } = await api('DELETE', '/monitoring/queries');
                    notice('ok', t('od.mon.deleted', { count: formatNumber(deleted, 0) }));
                    await load();
                },
            }), 'danger')
        ),
        el('p', { class: 'muted', text: t('od.mon.queries-about') }),
        el(
            'div',
            { class: 'toolbar' },
            searchBox(t('od.mon.search-names'), (q) => {
                state.q = q;
                reload();
            }),
            el('label', {}, t('od.mon.client'), clientEl),
            filter(t('od.rec.type'), options([['', t('od.ui.all')], ...QUERY_TYPES.map((type) => [type, type])]), (type) => {
                state.type = type;
                reload();
            }),
            filter(t('od.dash.answer'), options([['', t('od.ui.all')], ...statuses()]), (status) => {
                state.status = status;
                reload();
            }),
            filter(t('od.dash.blocked'), options([['', t('od.ui.all')], ['true', t('od.dash.blocked')], ['false', t('od.block.not-blocked')]]), (blocked) => {
                state.blocked = blocked;
                reload();
            })
        ),
        listEl
    );
    await load();
}

///--- Clients

export async function clients(pageEl) {
    const state = { page: 1, q: '', sort: '-lastSeenAt' };
    const listEl = el('div');

    const load = listLoader(
        listEl,
        state,
        () => api('GET', '/monitoring/clients', { query: { page: state.page, limit: PAGE_SIZE, q: state.q, sort: state.sort } }),
        [
            { title: t('od.mon.address'), cell: (client) => el('a', { class: 'mono', href: queriesOf(client.address), title: t('od.mon.of-client'), text: client.address }) },
            { title: t('od.dash.name'), cell: (client) => client.name || el('span', { class: 'muted', text: '–' }) },
            { title: t('od.dash.queries'), class: 'num', cell: (client) => formatNumber(client.queries, 0) },
            { title: t('od.dash.blocked'), class: 'num', cell: (client) => formatNumber(client.blocked, 0) },
            { title: t('od.mon.last-seen'), cell: (client) => formatDate(client.lastSeenAt) },
            { title: t('od.mon.first-seen'), cell: (client) => formatDate(client.firstSeenAt) },
            {
                title: '',
                class: 'actions',
                cell: (client) => [
                    button(t('od.dash.name'), () => formDialog({
                        title: t('od.mon.name-of', { address: client.address }),
                        fields: [{ name: 'name', label: t('od.dash.name'), value: client.name, blank: 'empty', maxlength: 100, placeholder: t('od.mon.name-example') }],
                        onSubmit: async (values) => {
                            await api('PATCH', `/monitoring/clients/${client.id}`, { body: values });
                            notice('ok', t('od.mon.named', { address: client.address }));
                            await load();
                        },
                    }), 'small'),
                    button(t('od.mon.forget'), () => confirmDialog({
                        title: t('od.mon.forget-title', { name: client.name || client.address }),
                        message: t('od.mon.forget-about'),
                        confirmLabel: t('od.mon.forget'),
                        onConfirm: async () => {
                            await api('DELETE', `/monitoring/clients/${client.id}`);
                            notice('ok', t('od.mon.forgotten', { address: client.address }));
                            await load();
                        },
                    }), 'small danger'),
                ],
            },
        ],
        () => (state.q ? t('od.mon.no-client-match') : t('od.mon.no-clients'))
    );
    const reload = () => {
        state.page = 1;
        load().catch(showError);
    };

    append(pageEl, 
        head(t('od.menu.clients'), button(t('od.dash.refresh'), load)),
        el('p', { class: 'muted', text: t('od.mon.clients-about') }),
        el(
            'div',
            { class: 'toolbar' },
            searchBox(t('od.mon.search-clients'), (q) => {
                state.q = q;
                reload();
            }),
            filter(t('od.mon.order'), options([['-lastSeenAt', t('od.mon.last-seen')], ['-queries', t('od.mon.most-queries')], ['-blocked', t('od.mon.most-blocked')], ['address', t('od.mon.address')], ['name', t('od.dash.name')]]), (sort) => {
                state.sort = sort;
                reload();
            }, state.sort)
        ),
        listEl
    );
    await load();
}

///--- The most asked names, for the dashboard

function topTable(title, columns, rows, empty) {
    return el('section', { class: 'card top' }, el('h3', {}, title, el('span', { class: 'muted', text: ` ${t('od.mon.last24').toLocaleLowerCase(language())}` })), table(columns, rows, empty));
}

export async function topLists(holderEl) {
    const [top, metrics] = await Promise.all([api('GET', '/monitoring/top', { query: { limit: 8 } }), api('GET', '/monitoring/metrics')]);
    const count = { title: t('od.dash.queries'), class: 'num', cell: (row) => formatNumber(row.count, 0) };
    const name = { title: t('od.dash.name'), class: 'value', cell: (row) => row.name };
    const totals = metrics.totals;

    fill(holderEl, 
        el(
            'div',
            { class: 'summary' },
            el('strong', { text: t('od.dash.r24') }),
            el('span', {}, el('span', { text: `${t('od.dash.queries')}: ` }), formatNumber(totals.queries, 0)),
            el('span', {}, el('span', { text: `${t('od.dash.blocked')}: ` }), `${formatNumber(totals.blocked, 0)} (${formatNumber(totals.blockedPercent, 1)} %)`),
            el('span', {}, el('span', { text: `${t('od.menu.clients')}: ` }), totals.clients),
            link('#/queries', t('od.dash.query-log'))
        ),
        el(
            'div',
            { class: 'cards wide' },
            topTable(t('od.mon.top'), [name, count], top.domains, t('od.mon.none-asked')),
            topTable(t('od.mon.top-blocked'), [name, count], top.blockedDomains, t('od.mon.none-blocked')),
            topTable(
                t('od.mon.busiest'),
                [{ title: t('od.mon.client'), cell: (row) => el('a', { href: queriesOf(row.address), text: row.name || row.address, title: row.address }) }, count],
                top.clients,
                t('od.mon.none-client')
            )
        )
    );
}
