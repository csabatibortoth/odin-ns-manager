// The blocking: its switch and its answer, the block lists that are
// downloaded, the rules that are set by hand, and the check of a name.

import { api, canWriteDns, isAdmin } from './api.js';
import {
    el, control, button, select, badge, activeBadge, notice, showError, formDialog, confirmDialog, formatDate,
    PAGE_SIZE, link, breadcrumbs, head, options, fact, card, searchBox, filter, activeFilter, listLoader, append, fill, attr, on,
} from './ui.js';
import { formatNumber } from './charts.js';
import { t } from './i18n.js';

const BLOCKLIST_EXAMPLE = 'https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts';
const modes = () => [['NULL_IP', t('od.block.address')], ['NXDOMAIN', t('od.dash.no-name')]];
const POLL_SECONDS = 3;

const busy = (list) => list.active && (list.refreshing || list.status === 'pending');

function listState(list) {
    if (!list.active) return badge(t('od.ui.inactive'), 'warn');
    if (list.refreshing) return badge(t('od.block.downloading'), 'warn');
    if (list.status === 'pending') return badge(t('od.block.waiting'), 'warn');
    if (list.status === 'error') return el('span', { title: list.lastError }, badge(list.refreshedAt ? t('od.block.failed-dl') : t('od.block.never-dl'), 'danger'));
    return badge(t('od.ui.active'), 'ok');
}

export async function blocking(pageEl, listId) {
    if (listId) return listEntries(pageEl, listId);

    const write = canWriteDns();
    const stateEl = el('div', { class: 'summary' });
    const listsEl = el('div');
    const rulesEl = el('div');
    const lists = { page: 1, q: '' };
    const rules = { page: 1, q: '', action: '', active: '' };
    let polling = null;

    const loadSettings = async () => {
        const settings = await api('GET', '/blocking/settings');
        const modeEl = select(options(modes()), settings.mode, { 'aria-label': t('od.block.answer-for') });
        modeEl.disabled = !write;
        on(modeEl, 'change', async () => {
            try {
                await api('PATCH', '/blocking/settings', { body: { mode: modeEl.value } });
                notice('ok', t('od.block.answer-changed'));
            } catch (err) {
                showError(err);
            }
            loadSettings().catch(showError);
        });
        fill(stateEl, 
            fact(t('od.dash.blocking'), settings.enabled ? badge(t('od.dash.on'), 'ok') : badge(t('od.dash.off'), 'warn')),
            el('label', { class: 'inline-field' }, t('od.block.answer-for'), modeEl),
            el('span', { class: 'spacer' }),
            write
                ? button(settings.enabled ? t('od.block.switch-off') : t('od.block.switch-on'), async () => {
                    await api('PATCH', '/blocking/settings', { body: { enabled: !settings.enabled } });
                    notice('ok', settings.enabled ? t('od.block.nothing-more') : t('od.block.switched-on'));
                    await loadSettings();
                }, settings.enabled ? 'small' : 'small primary')
                : null
        );
    };

    const loadLists = listLoader(
        listsEl,
        lists,
        (state) => api('GET', '/blocking/lists', { query: { page: state.page, limit: PAGE_SIZE, q: state.q, sort: 'name' } }),
        [
            {
                title: t('od.block.list'),
                cell: (list) => [
                    el('div', {}, link(`#/blocking/${list.id}`, list.name)),
                    el('div', { class: 'muted small break', text: list.url }),
                    list.description ? el('div', { class: 'small', text: list.description }) : null,
                    list.status === 'error' && list.lastError ? el('div', { class: 'field-error small', text: list.lastError }) : null,
                ],
            },
            { title: t('od.block.names'), class: 'num', cell: (list) => formatNumber(list.entryCount, 0) },
            { title: t('od.dash.state'), cell: listState },
            { title: t('od.block.downloaded'), cell: (list) => formatDate(list.refreshedAt) },
            ...(write
                ? [{
                    title: '',
                    class: 'actions',
                    cell: (list) => [
                        button(t('od.block.update'), async () => {
                            const updated = await api('POST', `/blocking/lists/${list.id}/refresh`);
                            if (updated.status === 'error') notice('error', t('od.block.not-downloaded-error', { name: updated.name, error: updated.lastError }));
                            else notice('ok', t('od.block.downloaded-names', { name: updated.name, count: formatNumber(updated.entryCount, 0) }));
                            await reloadLists();
                        }, 'small'),
                        button(t('od.zone.edit'), () => listDialog(list, reloadLists), 'small'),
                        button(t('od.ui.delete'), () => deleteList(list, reloadLists), 'small danger'),
                    ],
                }]
                : []),
        ],
        () => (lists.q ? t('od.block.no-list-match') : t('od.block.no-lists'))
    );

    // A list that is being downloaded is looked at again, until it is done
    async function reloadLists() {
        const result = await loadLists();
        clearTimeout(polling);
        if (result?.items.some(busy)) {
            polling = setTimeout(() => {
                if (pageEl.isConnected) reloadLists().catch(() => {});
            }, POLL_SECONDS * 1000);
        }
    }

    const loadRules = listLoader(
        rulesEl,
        rules,
        (state) => api('GET', '/blocking/rules', { query: { page: state.page, limit: PAGE_SIZE, q: state.q, action: state.action, active: state.active, sort: 'domain' } }),
        [
            { title: t('od.block.domain'), cell: (rule) => el('span', { class: 'mono break', text: rule.domain }) },
            { title: t('od.block.rule'), cell: (rule) => (rule.action === 'block' ? badge(t('od.dash.blocked'), 'danger') : badge(t('od.block.allowed'), 'ok')) },
            { title: t('od.block.below'), cell: (rule) => (rule.includeSubdomains ? t('od.block.included') : '–') },
            { title: t('od.block.comment'), cell: (rule) => rule.comment || '–' },
            { title: t('od.dash.state'), cell: (rule) => activeBadge(rule.active) },
            ...(write
                ? [{
                    title: '',
                    class: 'actions',
                    cell: (rule) => [
                        button(t('od.zone.edit'), () => ruleDialog(rule, loadRules), 'small'),
                        button(t('od.ui.delete'), () => deleteRule(rule, loadRules), 'small danger'),
                    ],
                }]
                : []),
        ],
        () => (rules.q || rules.action || rules.active ? t('od.block.no-rule-match') : t('od.block.no-rules'))
    );
    const refilter = (state, load) => {
        state.page = 1;
        load().catch(showError);
    };

    append(pageEl, 
        head(
            t('od.dash.blocking'),
            write ? button(t('od.block.update-all'), async () => {
                const { started } = await api('POST', '/blocking/lists/refresh');
                notice('ok', t('od.block.started', { count: started }));
                await reloadLists();
            }) : null,
            write ? button(t('od.block.add-list'), () => listDialog(null, reloadLists), 'primary') : null
        ),
        el('p', {
            class: 'muted',
            text: t('od.block.about'),
        }),
        stateEl,
        checkForm(),
        el('div', { class: 'toolbar page-head section-head' }, el('h3', { text: t('od.block.lists') })),
        el('div', { class: 'toolbar' }, searchBox(t('od.block.search-lists'), (q) => {
            lists.q = q;
            lists.page = 1;
            reloadLists().catch(showError);
        })),
        listsEl,
        el('p', { class: 'muted small', text: t(isAdmin() ? 'od.block.regular-admin' : 'od.block.regular') }),
        el(
            'div',
            { class: 'toolbar page-head section-head' },
            el('h3', { text: t('od.block.rules') }),
            el('span', { class: 'spacer' }),
            write ? button(t('od.block.add-rule'), () => ruleDialog(null, loadRules)) : null
        ),
        el('p', { class: 'muted', text: t('od.block.rules-about') }),
        el(
            'div',
            { class: 'toolbar' },
            searchBox(t('od.block.search-rules'), (q) => {
                rules.q = q;
                refilter(rules, loadRules);
            }),
            filter(t('od.block.rule'), options([['', t('od.ui.all')], ['block', t('od.dash.blocked')], ['allow', t('od.block.allowed')]]), (action) => {
                rules.action = action;
                refilter(rules, loadRules);
            }),
            activeFilter((active) => {
                rules.active = active;
                refilter(rules, loadRules);
            })
        ),
        rulesEl
    );
    await Promise.all([loadSettings(), reloadLists(), loadRules()]);
}

// Tells whether a domain is blocked, and why
function checkForm() {
    const domainEl = attr(control({ inputType: 'text', id: 'check_domain', class: 'input' }), {
        placeholder: 'ads.example.com', autocomplete: 'off', spellcheck: 'false', autocapitalize: 'none', required: true,
    });
    const submitEl = control({ inputType: 'submit', value: t('od.block.check'), class: 'button' });
    const resultEl = el('div', { class: 'result', 'aria-live': 'polite' });

    const formEl = on(el('form', { class: 'toolbar' }, el('label', { for: 'check_domain', class: 'grow' }, t('od.block.is-it'), domainEl), submitEl), 'submit', async (event) => {
        event.preventDefault();
        submitEl.disabled = true;
        try {
            const r = await api('GET', '/blocking/check', { query: { domain: domainEl.value.trim() } });
            let why = t('od.block.no-holder');
            if (r.rule) why = t(`od.block.why-${r.rule.includeSubdomains && r.rule.domain !== r.domain ? 'parent' : 'rule'}${r.rule.action === 'block' ? '' : '-allow'}`, { domain: r.rule.domain });
            else if (r.lists.length) why = t('od.block.on-lists', { lists: r.lists.map((list) => list.name).join(', ') });
            fill(resultEl, 
                card(r.domain, [
                    [t('od.look.result'), r.blocked ? badge(t('od.dash.blocked'), 'danger') : badge(t('od.block.not-blocked'), 'ok')],
                    [t('od.block.because'), r.enabled ? why : t('od.block.off-because', { why })],
                ])
            );
        } catch (err) {
            if (err.details?.domain) fill(resultEl, el('p', { class: 'form-error', text: err.details.domain }));
            else showError(err);
        } finally {
            submitEl.disabled = false;
        }
    });
    return el('div', { class: 'check' }, formEl, resultEl);
}

function listDialog(list, done) {
    formDialog({
        title: list ? t('od.block.edit-list', { name: list.name }) : t('od.block.add-list'),
        intro: list ? null : t('od.block.add-intro'),
        fields: [
            { name: 'name', label: t('od.dash.name'), value: list?.name, required: true, maxlength: 100, placeholder: 'StevenBlack hosts' },
            {
                name: 'url', label: t('od.block.url'), type: 'url', value: list?.url, required: true, placeholder: BLOCKLIST_EXAMPLE,
                hint: t('od.block.url-hint'),
            },
            { name: 'description', label: t('od.block.description'), value: list?.description, blank: 'empty', maxlength: 500 },
            { name: 'active', label: t('od.block.used'), type: 'checkbox', value: list ? list.active : true },
        ],
        onSubmit: async (values) => {
            const saved = list ? await api('PATCH', `/blocking/lists/${list.id}`, { body: values }) : await api('POST', '/blocking/lists', { body: values });
            notice('ok', saved.status === 'pending' ? t('od.block.saved-downloading', { name: saved.name }) : t('od.block.saved', { name: saved.name }));
            await done();
        },
    });
}

function deleteList(list, done) {
    confirmDialog({
        title: t('od.block.delete-list', { name: list.name }),
        message: t('od.block.delete-about'),
        onConfirm: async () => {
            await api('DELETE', `/blocking/lists/${list.id}`);
            notice('ok', t('od.block.list-deleted', { name: list.name }));
            await done();
        },
    });
}

// preset: { domain, action } for a new rule, e.g. from the query log
export function ruleDialog(rule, done, preset = {}) {
    formDialog({
        title: rule ? t('od.block.edit-rule', { domain: rule.domain }) : t('od.block.add-rule'),
        fields: [
            { name: 'domain', label: t('od.block.domain'), value: rule?.domain ?? preset.domain, required: true, placeholder: 'ads.example.com', hint: t('od.block.domain-hint') },
            {
                name: 'action', label: t('od.block.rule'), type: 'select', value: rule?.action ?? preset.action ?? 'block',
                options: options([['block', t('od.block.block')], ['allow', t('od.block.allow-option')]]),
            },
            { name: 'includeSubdomains', label: t('od.block.also-below'), type: 'checkbox', value: rule ? rule.includeSubdomains : false },
            { name: 'comment', label: t('od.block.comment'), value: rule?.comment, blank: 'empty', maxlength: 500, placeholder: t('od.block.why') },
            { name: 'active', label: t('od.block.applied'), type: 'checkbox', value: rule ? rule.active : true },
        ],
        onSubmit: async (values) => {
            const saved = rule ? await api('PATCH', `/blocking/rules/${rule.id}`, { body: values }) : await api('POST', '/blocking/rules', { body: values });
            notice('ok', t(saved.action === 'block' ? 'od.block.is-blocked' : 'od.block.is-allowed', { domain: saved.domain }));
            await done?.();
        },
    });
}

function deleteRule(rule, done) {
    confirmDialog({
        title: t('od.block.delete-rule', { domain: rule.domain }),
        message: t('od.block.delete-rule-about'),
        onConfirm: async () => {
            await api('DELETE', `/blocking/rules/${rule.id}`);
            notice('ok', t('od.block.rule-deleted', { domain: rule.domain }));
            await done();
        },
    });
}

///--- The names of a list

async function listEntries(pageEl, listId) {
    const list = await api('GET', `/blocking/lists/${encodeURIComponent(listId)}`);
    const state = { page: 1, q: '' };
    const listEl = el('div');

    const load = listLoader(
        listEl,
        state,
        () => api('GET', `/blocking/lists/${list.id}/entries`, { query: { page: state.page, limit: 50, q: state.q } }),
        [{ title: t('od.block.domain'), cell: (domain) => el('span', { class: 'mono break', text: domain }) }],
        () => (state.q ? t('od.block.no-entry-match') : t('od.block.no-entries'))
    );

    append(pageEl, 
        breadcrumbs({ label: t('od.dash.blocking'), href: '#/blocking' }, { label: list.name }),
        head(list.name),
        el(
            'div',
            { class: 'summary' },
            fact(t('od.block.names'), formatNumber(list.entryCount, 0)),
            fact(t('od.block.downloaded'), formatDate(list.refreshedAt)),
            listState(list),
            el('span', { class: 'muted small break', text: list.url })
        ),
        el('div', { class: 'toolbar' }, searchBox(t('od.block.search-entries'), (q) => {
            state.q = q;
            state.page = 1;
            load().catch(showError);
        })),
        listEl
    );
    await load();
}
