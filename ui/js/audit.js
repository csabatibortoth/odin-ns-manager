// The audit trail (AES-22): who changed what, when, from where, and how it ended. For the roles of the setting
// "Roles that may read the audit trail" (admins by default). Nothing here changes it: events go when their time is up.

import { api } from './api.js';
import { el, button, badge, showError, formatDate, PAGE_SIZE, head, options, searchBox, filter, listLoader, append } from './ui.js';
import { t } from './i18n.js';

const actions = () => [
    ['', t('od.audit.everything')],
    ['zone', t('od.zone.title')],
    ['record', t('od.rec.title')],
    ['blocking', t('od.audit.bsettings')],
    ['blocklist', t('od.block.lists')],
    ['blockrule', t('od.svc.rules')],
    ['user', t('od.user.title')],
    ['password', t('od.audit.lost')],
    ['auth', t('od.audit.signins')],
    ['settings', t('od.zone.settings')],
    ['backup', t('od.audit.backup')],
    ['sync', t('od.menu.synchronization')],
    ['certificate', t('od.menu.certificate')],
    ['plugin', t('od.menu.plugins')],
    ['client', t('od.menu.clients')],
    ['queries', t('od.dash.query-log')],
    ['dns', t('od.audit.dns')],
    ['mail', t('od.user.email')],
];
const outcomes = () => [['', t('od.audit.any')], ['ok', t('od.token.done')], ['denied', t('od.audit.denied')], ['failed', t('od.dash.failed')], ['unknown', t('od.audit.unknown')], ['pending', t('od.audit.pending')], ['suppressed', t('od.audit.over')]];
const outcomeBadges = () => ({
    ok: [t('od.token.done'), 'ok'],
    denied: [t('od.audit.denied'), 'danger'],
    failed: [t('od.dash.failed'), 'warn'],
    unknown: [t('od.audit.unknown'), 'danger'],
    pending: [t('od.audit.pending'), ''],
    suppressed: [t('od.audit.over'), 'warn'],
});
const viaNames = () => ({ password: t('od.audit.signed'), token: '', system: t('od.audit.server'), anonymous: t('od.audit.off'), none: t('od.audit.anon') });

const muted = (text) => el('span', { class: 'muted', text });

function outcomeOf(event) {
    const [text, kind] = outcomeBadges()[event.outcome] || [event.outcome, ''];
    const title = event.outcome === 'unknown'
        ? t('od.audit.unknown-about')
        : event.status ? `HTTP ${event.status}` : undefined;
    return el('span', { title }, badge(text, kind));
}

function actorOf(event) {
    const { username, via } = event.actor || {};
    if (username) return el('span', {}, username, viaNames()[via] ? muted(` (${viaNames()[via]})`) : null);
    return muted(viaNames()[via] || '–');
}

function targetOf(event) {
    const { kind, name, id } = event.target || {};
    if (!kind && !name && !id) return muted('–');
    return el('span', { title: id || undefined }, kind ? muted(`${kind} `) : null, name || (id ? el('span', { class: 'mono', text: id }) : null));
}

// The names of the fields that were sent, with the few values that are kept; never a secret
function detailsOf(event) {
    const details = event.details || {};
    const parts = [];
    if (details.reason) parts.push(details.reason);
    if (event.outcome === 'suppressed') parts.push(t('od.audit.more', { count: details.count }));
    for (const section of [details.body, details.query]) {
        if (!section?.fields) continue;
        parts.push(section.fields.map((field) => (section.values && field in section.values ? `${field}: ${section.values[field]}` : field)).join(', '));
    }
    if (details.fields) parts.push(details.fields.join(', '));
    if (details.sections) parts.push(t('od.audit.sections', { list: details.sections.join(', ') }));
    if (details.refused) parts.push(t('od.audit.n-refused', { count: details.refused }));
    return parts.length ? el('span', { class: 'small', text: parts.join(' · ') }) : muted('–');
}

export async function audit(pageEl) {
    const state = { page: 1, actor: '', action: '', outcome: '' };
    const listEl = el('div');

    const load = listLoader(
        listEl,
        state,
        () => api('GET', '/audit', { query: { page: state.page, limit: PAGE_SIZE, actor: state.actor, action: state.action, outcome: state.outcome } }),
        [
            { title: t('od.look.time'), cell: (event) => formatDate(event.at) },
            { title: t('od.audit.who'), class: 'wrap-any', cell: actorOf },
            { title: t('od.audit.action'), cell: (event) => el('span', { class: 'mono', text: event.action }) },
            { title: t('od.audit.target'), class: 'wrap-any', cell: targetOf },
            { title: t('od.audit.outcome'), cell: outcomeOf },
            { title: t('od.set.from'), cell: (event) => (event.ip ? el('span', { class: 'mono', text: event.ip }) : muted('–')) },
            { title: t('od.audit.sent'), class: 'wrap-any', cell: detailsOf },
        ],
        () => (state.actor || state.action || state.outcome ? t('od.audit.no-match') : t('od.audit.empty')),
        // seven columns: stacked as cards up to 900 px, so a tablet in portrait shows every column (AES-114)
        { stackAt: 900 }
    );
    const reload = () => {
        state.page = 1;
        load().catch(showError);
    };

    append(pageEl, 
        head(t('od.menu.audit'), button(t('od.dash.refresh'), load)),
        el('p', {
            class: 'muted',
            text: t('od.audit.about'),
        }),
        el(
            'div',
            { class: 'toolbar' },
            searchBox(t('od.audit.search'), (actor) => {
                state.actor = actor;
                reload();
            }),
            filter(t('od.audit.what'), options(actions()), (action) => {
                state.action = action;
                reload();
            }),
            filter(t('od.audit.outcome'), options(outcomes()), (outcome) => {
                state.outcome = outcome;
                reload();
            })
        ),
        listEl
    );
    await load();
}
