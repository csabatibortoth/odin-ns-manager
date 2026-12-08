// API tokens (AES-20): a user makes, sees and revokes their own on the Account page; an admin sees and revokes the
// tokens of every user on the Users page. A token is shown once, when it is made; the server keeps only a hash.

import { showDialog, generateSecretRow } from '../vendor/athena-ui/athena-ui.js';
import { api, isAdmin, canReadGlobal, canWriteDns, canMonitor } from './api.js';
import { el, button, table, badge, notice, showError, formDialog, confirmDialog, formatDate, options, append, fill } from './ui.js';
import { t } from './i18n.js';

const scopes_ = () => [
    { scope: 'zones:read', text: t('od.token.zr'), may: () => true },
    { scope: 'zones:write', text: t('od.token.zw'), may: () => true },
    { scope: 'blocking:read', text: t('od.token.br'), may: canReadGlobal },
    { scope: 'blocking:write', text: t('od.token.bw'), may: canWriteDns },
    { scope: 'monitoring:read', text: t('od.token.mr'), may: canMonitor },
    { scope: 'backup:export', text: t('od.token.be'), may: isAdmin },
    { scope: 'users:export', text: t('od.token.ue'), may: isAdmin },
];
// Scopes over what belongs to no zone: freya refuses them on a token limited to some zones (Gordon, AES-20 review)
const GLOBAL = new Set(['blocking:read', 'blocking:write', 'monitoring:read', 'backup:export', 'users:export']);
const lives = () => [['30', t('od.token.d30')], ['90', t('od.token.d90')], ['180', t('od.token.d180')], ['365', t('od.token.d365')]];
const states = () => ({ active: [t('od.ui.active'), 'ok'], expired: [t('od.svc.expired'), 'warn'], revoked: [t('od.token.revoked-state'), ''] });

const scopeName = (scope) => scopes_().find((item) => item.scope === scope)?.scope ?? scope;
const stateBadge = (token) => badge(...(states()[token.state] ?? [token.state, '']));
const days = (date) => Math.ceil((new Date(date).getTime() - Date.now()) / 86_400_000);

function expiryText(token) {
    if (token.state !== 'active') return formatDate(token.expiresAt);
    const left = days(token.expiresAt);
    return left <= 14 ? [formatDate(token.expiresAt), ' ', badge(t('od.token.ends-in', { count: left }), 'warn')] : formatDate(token.expiresAt);
}

function tokenTable(tokens, { onRevoke, zoneNames }) {
    return table(
        [
            { title: t('od.dash.name'), cell: (token) => token.name },
            {
                title: t('od.token.may'),
                cell: (token) => [
                    token.scopes.map(scopeName).join(', '),
                    token.zones.length ? el('div', { class: 'muted', text: t('od.token.only', { zones: token.zones.map((id) => zoneNames.get(id) ?? id).join(', ') }) }) : null,
                    token.networks.length ? el('div', { class: 'muted', text: t('od.token.from', { networks: token.networks.join(', ') }) }) : null,
                ],
            },
            { title: t('od.token.ends'), cell: expiryText },
            { title: t('od.token.used'), cell: (token) => formatDate(token.lastUsedAt) },
            { title: t('od.dash.state'), cell: stateBadge },
            {
                title: '',
                class: 'actions',
                cell: (token) => (token.state === 'active' ? button(t('od.token.revoke'), () => onRevoke(token), 'small danger') : null),
            },
        ],
        tokens,
        t('od.token.none')
    );
}

// The zones a user may give a token (for a token limited to one zone): the first 100 by name
async function zoneList() {
    try {
        return (await api('GET', '/zones', { query: { limit: 100, sort: 'name' }, quiet: true })).items;
    } catch {
        return [];
    }
}

// The new token, once: a dialog with the value and a copy button
function showOnce(made) {
    const holder = el('div');
    generateSecretRow({ parent: holder, label: t('od.token.token'), value: made.token });
    showDialog({
        title: t('od.token.title', { name: made.name }),
        content: [
            el('p', { text: t('od.token.copy-now') }),
            holder,
            el('p', { class: 'muted', text: t('od.token.ends-on', { date: formatDate(made.expiresAt) }) }),
        ],
        buttons: [{ text: t('od.token.done'), value: true, variant: 'primary', autofocus: true }],
    });
}

const globalChosen = (raw) => [...GLOBAL].some((scope) => raw[`scope_${scope}`]);
// the one zone chosen, while the zones are asked for at all
const zoneChosen = (raw) => ((raw['scope_zones:read'] || raw['scope_zones:write']) && raw.zone) || '';

async function makeToken(done) {
    const zones = await zoneList();
    const offered = scopes_().filter((item) => item.may());
    formDialog({
        title: t('od.token.new-title'),
        intro: t('od.token.new-intro'),
        fields: [
            { name: 'name', label: t('od.dash.name'), required: true, maxlength: 100, hint: t('od.token.name-hint') },
            // a token for one zone gets none of the scopes over what belongs to no zone: while one is chosen, those are not offered
            ...offered.map((item) => ({
                name: `scope_${item.scope}`, label: item.text, type: 'checkbox', value: false, send: false,
                show: GLOBAL.has(item.scope) ? (raw) => !zoneChosen(raw) : undefined,
            })),
            {
                name: 'zone', label: t('od.zone.title'), type: 'select', send: false, value: '',
                options: options([['', canReadGlobal() ? t('od.token.every-may') : t('od.token.every-given')], ...zones.map((zone) => [zone.id, t('od.token.only-zone', { name: zone.name })])]),
                show: (raw) => (raw['scope_zones:read'] || raw['scope_zones:write']) && !globalChosen(raw),
                hint: t('od.token.one-zone-hint'),
            },
            { name: 'life', label: t('od.token.after'), type: 'select', options: options(lives()), value: '90', send: false },
            { name: 'networks', label: t('od.token.only-from'), send: false, maxlength: 600, hint: t('od.token.networks-hint') },
        ],
        submitLabel: t('od.token.make'),
        onSubmit: async (values, raw) => {
            const scopes = offered.filter((item) => raw[`scope_${item.scope}`]).map((item) => item.scope);
            if (!scopes.length) throw Object.assign(new Error(t('od.token.choose-what')), { details: { [`scope_${offered[0].scope}`]: t('od.token.choose-one') } });
            const body = {
                name: values.name,
                scopes,
                expiresAt: new Date(Date.now() + Number(raw.life) * 86_400_000).toISOString(),
            };
            const zone = zoneChosen(raw);
            const global = scopes.filter((scope) => GLOBAL.has(scope));
            const zoneScoped = scopes.some((scope) => scope.startsWith('zones:'));
            if (zone && global.length) throw new Error(t('od.token.zone-global'));
            // without the right to every zone, a zones token is limited to the zones given: then it can not have the others
            if (!zone && !canReadGlobal() && zoneScoped && global.length) {
                throw Object.assign(new Error(t('od.token.second')), { details: { [`scope_${global[0]}`]: t('od.token.not-together') } });
            }
            if (zone) body.zones = [zone];
            else if (!canReadGlobal() && zoneScoped) body.zones = zones.map((zone) => zone.id);
            const networks = String(raw.networks ?? '').split(',').map((item) => item.trim()).filter(Boolean);
            if (networks.length) body.networks = networks;
            const made = await api('POST', '/tokens', { body });
            await done();
            showOnce(made);
        },
    });
}

// The API tokens card of the Account page
export function tokensSection({ onSignOutEverywhere }) {
    const listEl = el('div');
    const sectionEl = el('section', { class: 'card' });
    const load = async () => {
        const [{ items }, zones] = await Promise.all([api('GET', '/tokens'), zoneList()]);
        const zoneNames = new Map(zones.map((zone) => [zone.id, zone.name]));
        fill(listEl, tokenTable(items, {
            zoneNames,
            onRevoke: (token) => confirmDialog({
                title: t('od.token.revoke-title', { name: token.name }),
                message: t('od.token.revoke-about'),
                confirmLabel: t('od.token.revoke'),
                onConfirm: async () => {
                    await api('DELETE', `/tokens/${token.id}`);
                    notice('ok', t('od.token.revoked', { name: token.name }));
                    await load();
                },
            }),
        }));
    };
    append(sectionEl, 
        el('h3', { text: t('od.token.tokens') }),
        el('p', { class: 'hint', text: t('od.token.tokens-about') }),
        listEl,
        el('div', { class: 'actions' },
            button(t('od.token.new'), () => makeToken(load).catch(showError), 'primary'),
            button(t('od.token.everywhere'), () => confirmDialog({
                title: t('od.token.everywhere-title'),
                message: t('od.token.everywhere-about'),
                confirmLabel: t('od.token.everywhere'),
                onConfirm: async () => {
                    await api('POST', '/auth/logout', { body: { everywhere: true } });
                    onSignOutEverywhere();
                },
            }), 'danger'))
    );
    load().catch(showError);
    return sectionEl;
}

// The tokens of a user, for an admin (Users page)
export async function userTokensDialog(user) {
    const contentEl = el('div');
    const zoneNames = new Map((await zoneList()).map((zone) => [zone.id, zone.name]));
    const load = async () => {
        const { items } = await api('GET', `/users/${user.id}/tokens`);
        const active = items.filter((token) => token.state === 'active').length;
        fill(contentEl, 
            el('p', { text: active ? t('od.token.active-count', { count: active }) : t('od.token.no-active') }),
            tokenTable(items, {
                zoneNames,
                onRevoke: async (token) => {
                    try {
                        await api('DELETE', `/users/${user.id}/tokens/${token.id}`);
                        notice('ok', t('od.token.revoked-of', { name: token.name, user: user.username }));
                        await load();
                    } catch (err) {
                        showError(err);
                    }
                },
            }),
            active
                ? el('div', { class: 'actions' }, button(t('od.token.revoke-all'), async () => {
                    try {
                        await api('POST', `/users/${user.id}/tokens/revoke-all`);
                        notice('ok', t('od.token.all-revoked', { user: user.username }));
                        await load();
                    } catch (err) {
                        showError(err);
                    }
                }, 'danger'))
                : null
        );
    };
    await load();
    showDialog({
        title: t('od.token.of', { user: user.username }),
        content: [contentEl],
        buttons: [{ text: t('od.token.close'), value: true, variant: 'secondary', autofocus: true }],
    });
}

