// The audit trail (AES-22): who changed what, when, from where, and how it ended. For the roles of the setting
// "Roles that may read the audit trail" (admins by default). Nothing here changes it: events go when their time is up.

import { api } from './api.js';
import { el, button, badge, showError, formatDate, PAGE_SIZE, head, options, searchBox, filter, listLoader, append } from './ui.js';

const ACTIONS = [
    ['', 'Everything'],
    ['zone', 'Zones'],
    ['record', 'Records'],
    ['blocking', 'Blocking settings'],
    ['blocklist', 'Block lists'],
    ['blockrule', 'Block rules'],
    ['user', 'Users'],
    ['password', 'Lost passwords'],
    ['auth', 'Sign-ins'],
    ['settings', 'Settings'],
    ['backup', 'Export and import'],
    ['sync', 'Synchronization'],
    ['certificate', 'Certificate'],
    ['plugin', 'Plugins'],
    ['client', 'Clients'],
    ['queries', 'Query log'],
    ['dns', 'DNS service'],
    ['mail', 'E-mail'],
];
const OUTCOMES = [['', 'Any outcome'], ['ok', 'Done'], ['denied', 'Not allowed'], ['failed', 'Failed'], ['unknown', 'Unknown'], ['pending', 'In progress'], ['suppressed', 'Over the limit']];
const OUTCOME_BADGES = {
    ok: ['Done', 'ok'],
    denied: ['Not allowed', 'danger'],
    failed: ['Failed', 'warn'],
    unknown: ['Unknown', 'danger'],
    pending: ['In progress', ''],
    suppressed: ['Over the limit', 'warn'],
};
const VIA = { password: 'signed in', token: '', system: 'the server', anonymous: 'sign-in off', none: 'not signed in' };

const muted = (text) => el('span', { class: 'muted', text });

function outcomeOf(event) {
    const [text, kind] = OUTCOME_BADGES[event.outcome] || [event.outcome, ''];
    const title = event.outcome === 'unknown'
        ? 'The server stopped while making this change: it may or may not have happened. Check the target.'
        : event.status ? `HTTP ${event.status}` : undefined;
    return el('span', { title }, badge(text, kind));
}

function actorOf(event) {
    const { username, via } = event.actor || {};
    if (username) return el('span', {}, username, VIA[via] ? muted(` (${VIA[via]})`) : null);
    return muted(VIA[via] || '–');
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
    if (event.outcome === 'suppressed') parts.push(`${details.count} more sign-in(s) in this minute`);
    for (const section of [details.body, details.query]) {
        if (!section?.fields) continue;
        parts.push(section.fields.map((field) => (section.values && field in section.values ? `${field}: ${section.values[field]}` : field)).join(', '));
    }
    if (details.fields) parts.push(details.fields.join(', '));
    if (details.sections) parts.push(`sections: ${details.sections.join(', ')}`);
    if (details.refused) parts.push(`${details.refused} refused`);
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
            { title: 'Time', cell: (event) => formatDate(event.at) },
            { title: 'Who', cell: actorOf },
            { title: 'Action', cell: (event) => el('span', { class: 'mono', text: event.action }) },
            { title: 'Target', cell: targetOf },
            { title: 'Outcome', cell: outcomeOf },
            { title: 'From', cell: (event) => (event.ip ? el('span', { class: 'mono', text: event.ip }) : muted('–')) },
            { title: 'Sent', cell: detailsOf },
        ],
        () => (state.actor || state.action || state.outcome ? 'No event matches the filters.' : 'Nothing has been changed yet.')
    );
    const reload = () => {
        state.page = 1;
        load().catch(showError);
    };

    append(pageEl, 
        head('Audit', button('Refresh', load)),
        el('p', {
            class: 'muted',
            text: 'Every change is written here before it is made, with who made it, when, from where and how it ended; so are the sign-ins. '
                + 'Only the names of the fields that were sent are kept, never passwords, keys or the data of records. '
                + '"Unknown": the server stopped while making the change.',
        }),
        el(
            'div',
            { class: 'toolbar' },
            searchBox('User name', (actor) => {
                state.actor = actor;
                reload();
            }),
            filter('What', options(ACTIONS), (action) => {
                state.action = action;
                reload();
            }),
            filter('Outcome', options(OUTCOMES), (outcome) => {
                state.outcome = outcome;
                reload();
            })
        ),
        listEl
    );
    await load();
}
