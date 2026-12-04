// API tokens (AES-20): a user makes, sees and revokes their own on the Account page; an admin sees and revokes the
// tokens of every user on the Users page. A token is shown once, when it is made; the server keeps only a hash.

import { showDialog, generateSecretRow } from '../vendor/athena-ui/athena-ui.js';
import { api, isAdmin, canReadGlobal, canWriteDns, canMonitor } from './api.js';
import { el, button, table, badge, notice, showError, formDialog, confirmDialog, formatDate, options } from './ui.js';

const SCOPES = [
    { scope: 'zones:read', text: 'Read the zones and their records', may: () => true },
    { scope: 'zones:write', text: 'Change the zones and their records', may: () => true },
    { scope: 'blocking:read', text: 'Read the blocking', may: canReadGlobal },
    { scope: 'blocking:write', text: 'Change the blocking', may: canWriteDns },
    { scope: 'monitoring:read', text: 'Read the monitoring (queries, clients, metrics)', may: canMonitor },
    { scope: 'backup:export', text: 'Export (a secondary server copies with it)', may: isAdmin },
    { scope: 'users:export', text: 'Export also the users, with their password hashes', may: isAdmin },
];
// Scopes over what belongs to no zone: freya refuses them on a token limited to some zones (Gordon, AES-20 review)
const GLOBAL = new Set(['blocking:read', 'blocking:write', 'monitoring:read', 'backup:export', 'users:export']);
const LIVES = [['30', '30 days'], ['90', '90 days'], ['180', '180 days'], ['365', '1 year (the longest)']];
const STATES = { active: ['Active', 'ok'], expired: ['Expired', 'warn'], revoked: ['Revoked', ''] };

const scopeName = (scope) => SCOPES.find((item) => item.scope === scope)?.scope ?? scope;
const stateBadge = (token) => badge(...(STATES[token.state] ?? [token.state, '']));
const days = (date) => Math.ceil((new Date(date).getTime() - Date.now()) / 86_400_000);

function expiryText(token) {
    if (token.state !== 'active') return formatDate(token.expiresAt);
    const left = days(token.expiresAt);
    return left <= 14 ? [formatDate(token.expiresAt), ' ', badge(`ends in ${left} day${left === 1 ? '' : 's'}`, 'warn')] : formatDate(token.expiresAt);
}

function tokenTable(tokens, { onRevoke, zoneNames }) {
    return table(
        [
            { title: 'Name', cell: (token) => token.name },
            {
                title: 'May',
                cell: (token) => [
                    token.scopes.map(scopeName).join(', '),
                    token.zones.length ? el('div', { class: 'muted', text: `only ${token.zones.map((id) => zoneNames.get(id) ?? id).join(', ')}` }) : null,
                    token.networks.length ? el('div', { class: 'muted', text: `from ${token.networks.join(', ')}` }) : null,
                ],
            },
            { title: 'Ends', cell: expiryText },
            { title: 'Last used', cell: (token) => formatDate(token.lastUsedAt) },
            { title: 'State', cell: stateBadge },
            {
                title: '',
                class: 'actions',
                cell: (token) => (token.state === 'active' ? button('Revoke', () => onRevoke(token), 'small danger') : null),
            },
        ],
        tokens,
        'No API tokens.'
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
    const holder = el('div')[0];
    generateSecretRow({ parent: holder, label: 'Token', value: made.token });
    showDialog({
        title: `API token ${made.name}`,
        content: [
            el('p', { text: 'Copy it now: it is shown only this once. The server keeps only a hash of it, so it can not be shown again. Send it as "Authorization: Bearer <token>".' })[0],
            holder,
            el('p', { class: 'muted', text: `It ends on ${formatDate(made.expiresAt)}. Keep it like a password; revoke it here when it is no longer needed.` })[0],
        ],
        buttons: [{ text: 'Done', value: true, variant: 'primary', autofocus: true }],
    });
}

const globalChosen = (raw) => [...GLOBAL].some((scope) => raw[`scope_${scope}`]);
// the one zone chosen, while the zones are asked for at all
const zoneChosen = (raw) => ((raw['scope_zones:read'] || raw['scope_zones:write']) && raw.zone) || '';

async function makeToken(done) {
    const zones = await zoneList();
    const offered = SCOPES.filter((item) => item.may());
    formDialog({
        title: 'New API token',
        intro: 'For a script or a secondary server, instead of your password. It may do what you allow here, and never more than you may do yourself at the time; never what only an admin may do (except the export of a secondary).',
        fields: [
            { name: 'name', label: 'Name', required: true, maxlength: 100, hint: 'What uses it, e.g. "secondary dns2" or "backup script".' },
            // a token for one zone gets none of the scopes over what belongs to no zone: while one is chosen, those are not offered
            ...offered.map((item) => ({
                name: `scope_${item.scope}`, label: item.text, type: 'checkbox', value: false, send: false,
                show: GLOBAL.has(item.scope) ? (raw) => !zoneChosen(raw) : undefined,
            })),
            {
                name: 'zone', label: 'Zones', type: 'select', send: false, value: '',
                options: options([['', canReadGlobal() ? 'Every zone I may use' : 'Every zone I am given'], ...zones.map((zone) => [zone.id, `Only ${zone.name}`])]),
                show: (raw) => (raw['scope_zones:read'] || raw['scope_zones:write']) && !globalChosen(raw),
                hint: 'A token for one zone reaches nothing else: not the standalone records, the blocking, the monitoring or the export.',
            },
            { name: 'life', label: 'Ends after', type: 'select', options: options(LIVES), value: '90', send: false },
            { name: 'networks', label: 'Only from', send: false, maxlength: 600, hint: 'Optional: addresses or networks, comma separated, e.g. 192.168.1.0/24, 10.0.0.5. Empty: from everywhere.' },
        ],
        submitLabel: 'Make token',
        onSubmit: async (values, raw) => {
            const scopes = offered.filter((item) => raw[`scope_${item.scope}`]).map((item) => item.scope);
            if (!scopes.length) throw Object.assign(new Error('Choose what the token may do'), { details: { [`scope_${offered[0].scope}`]: 'Choose at least one' } });
            const body = {
                name: values.name,
                scopes,
                expiresAt: new Date(Date.now() + Number(raw.life) * 86_400_000).toISOString(),
            };
            const zone = zoneChosen(raw);
            const global = scopes.filter((scope) => GLOBAL.has(scope));
            const zoneScoped = scopes.some((scope) => scope.startsWith('zones:'));
            if (zone && global.length) throw new Error('A token for one zone can not reach anything else: choose every zone, or make a second token');
            // without the right to every zone, a zones token is limited to the zones given: then it can not have the others
            if (!zone && !canReadGlobal() && zoneScoped && global.length) {
                throw Object.assign(new Error('A token for your zones can not also do this: make a second token for it'), { details: { [`scope_${global[0]}`]: 'Not together with the zones' } });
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
    const $list = el('div');
    const $section = el('section', { class: 'card' });
    const load = async () => {
        const [{ items }, zones] = await Promise.all([api('GET', '/tokens'), zoneList()]);
        const zoneNames = new Map(zones.map((zone) => [zone.id, zone.name]));
        $list.empty().append(tokenTable(items, {
            zoneNames,
            onRevoke: (token) => confirmDialog({
                title: `Revoke the token ${token.name}?`,
                message: 'What uses it can no longer sign in with it. This cannot be undone.',
                confirmLabel: 'Revoke',
                onConfirm: async () => {
                    await api('DELETE', `/tokens/${token.id}`);
                    notice('ok', `The token ${token.name} is revoked`);
                    await load();
                },
            }),
        }));
    };
    $section.append(
        el('h3', { text: 'API tokens' }),
        el('p', { class: 'hint', text: 'For scripts and secondary servers. A token works until it ends or is revoked, also after you sign out here; changing your password, or being deactivated, ends every one of them.' }),
        $list,
        el('div', { class: 'actions' },
            button('New token', () => makeToken(load).catch(showError), 'primary'),
            button('Sign out everywhere', () => confirmDialog({
                title: 'Sign out everywhere?',
                message: 'Every session of yours ends, also this one, and every API token of yours stops working.',
                confirmLabel: 'Sign out everywhere',
                onConfirm: async () => {
                    await api('POST', '/auth/logout', { body: { everywhere: true } });
                    onSignOutEverywhere();
                },
            }), 'danger'))
    );
    load().catch(showError);
    return $section;
}

// The tokens of a user, for an admin (Users page)
export async function userTokensDialog(user) {
    const $content = el('div');
    const zoneNames = new Map((await zoneList()).map((zone) => [zone.id, zone.name]));
    const load = async () => {
        const { items } = await api('GET', `/users/${user.id}/tokens`);
        const active = items.filter((token) => token.state === 'active').length;
        $content.empty().append(
            el('p', { text: active ? `${active} active token${active === 1 ? '' : 's'}.` : 'No active token.' }),
            tokenTable(items, {
                zoneNames,
                onRevoke: async (token) => {
                    try {
                        await api('DELETE', `/users/${user.id}/tokens/${token.id}`);
                        notice('ok', `The token ${token.name} of ${user.username} is revoked`);
                        await load();
                    } catch (err) {
                        showError(err);
                    }
                },
            }),
            active
                ? el('div', { class: 'actions' }, button('Revoke all', async () => {
                    try {
                        await api('POST', `/users/${user.id}/tokens/revoke-all`);
                        notice('ok', `Every token of ${user.username} is revoked`);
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
        title: `API tokens of ${user.username}`,
        content: [$content[0]],
        buttons: [{ text: 'Close', value: true, variant: 'secondary', autofocus: true }],
    });
}

