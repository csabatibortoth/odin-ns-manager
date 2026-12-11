// Health checks (AES-43), for admins only: the policy (the switch, the networks, the ports and the zones the checks may
// reach, a private CA), the checks and the state of every address. A `down` address is left out of the answers, unless all
// addresses of its name are down: then all of them are answered. Everything from the server is shown as text.
import { api } from './api.js';
import { el, button, badge, banner, notice, showError, formDialog, confirmDialog, formatDate, head, card, append, fill, table } from './ui.js';
import { t } from './i18n.js';

const KINDS = ['tcp', 'http', 'https'];
const lines = (text) => String(text ?? '').split(/[\s,]+/).map((item) => item.trim()).filter(Boolean);
const ports = (text) => lines(text).map(Number);

function stateBadge(state) {
    if (state === 'up') return badge(t('od.hc.up'), 'ok');
    if (state === 'down') return badge(t('od.hc.down'), 'danger');
    if (state === 'denied') return badge(t('od.hc.denied'), 'warn');
    if (state === 'inactive') return badge(t('od.ui.inactive'), 'warn');
    return badge(t('od.hc.unknown'));
}

export async function health(pageEl) {
    const bodyEl = el('div');
    let zones = [];

    const editPolicy = (settings) => {
        const byId = new Map(zones.map((zone) => [zone.id, zone.name]));
        formDialog({
            title: t('od.hc.policy'),
            intro: t('od.hc.policy-intro'),
            fields: [
                { name: 'enabled', label: t('od.hc.switch'), type: 'checkbox', value: settings.enabled },
                { name: 'cidrs', label: t('od.hc.networks'), type: 'textarea', value: settings.cidrs.join('\n'), hint: t('od.hc.networks-hint') },
                { name: 'tcp', label: t('od.hc.ports', { kind: 'TCP' }), value: settings.ports.tcp.join(', ') },
                { name: 'http', label: t('od.hc.ports', { kind: 'HTTP' }), value: settings.ports.http.join(', ') },
                { name: 'https', label: t('od.hc.ports', { kind: 'HTTPS' }), value: settings.ports.https.join(', ') },
                { name: 'zones', label: t('od.hc.zones'), type: 'textarea', value: settings.zones.map((id) => byId.get(id) ?? id).join('\n'), hint: t('od.hc.zones-hint') },
                { name: 'privateCa', label: t('od.hc.ca'), type: 'textarea', value: settings.privateCa ?? '', hint: t('od.hc.ca-hint') },
            ],
            onSubmit: async (values) => {
                const byName = new Map(zones.map((zone) => [zone.name, zone.id]));
                const wanted = lines(values.zones).map((name) => name.toLowerCase().replace(/\.$/, ''));
                const missing = wanted.filter((name) => !byName.has(name));
                if (missing.length) throw Object.assign(new Error(t('od.hc.no-zone', { names: missing.join(', ') })), { details: { zones: t('od.hc.no-zone', { names: missing.join(', ') }) } });
                await api('PATCH', '/health-checks/settings', {
                    body: {
                        enabled: Boolean(values.enabled),
                        cidrs: lines(values.cidrs),
                        ports: { tcp: ports(values.tcp), http: ports(values.http), https: ports(values.https) },
                        zones: wanted.map((name) => byName.get(name)),
                        privateCa: String(values.privateCa ?? '').trim() || null,
                    },
                });
                notice('ok', t('od.hc.saved'));
                await load();
            },
        });
    };

    const editCheck = (settings, check = null) => {
        const allowed = zones.filter((zone) => settings.zones.includes(zone.id));
        if (!check && !allowed.length) return notice('warn', t('od.hc.no-zones'));
        formDialog({
            title: check ? t('od.hc.edit', { name: check.name }) : t('od.hc.add'),
            intro: t('od.hc.check-intro'),
            fields: [
                ...(check ? [] : [
                    { name: 'zone', label: t('od.hc.zone'), type: 'select', value: allowed[0].id, options: allowed.map((zone) => ({ value: zone.id, text: zone.name })) },
                    { name: 'name', label: t('od.hc.name'), required: true, placeholder: `www.${allowed[0].name}` },
                    { name: 'type', label: t('od.rec.type'), type: 'select', value: 'A', options: [{ value: 'A', text: 'A' }, { value: 'AAAA', text: 'AAAA' }] },
                ]),
                { name: 'kind', label: t('od.hc.kind'), type: 'select', value: check?.kind ?? 'https', options: KINDS.map((kind) => ({ value: kind, text: kind.toUpperCase() })) },
                { name: 'port', label: t('od.hc.port'), type: 'number', value: check?.port ?? settings.ports.https[0] ?? 443, min: 1, max: 65535 },
                { name: 'path', label: t('od.hc.path'), value: check?.path ?? '/', hint: t('od.hc.path-hint'), show: (values) => values.kind !== 'tcp' },
                { name: 'accept3xx', label: t('od.hc.accept3xx'), type: 'checkbox', value: check?.accept3xx ?? false, show: (values) => values.kind !== 'tcp' },
                { name: 'intervalSeconds', label: t('od.hc.interval'), type: 'number', value: check?.intervalSeconds ?? 60, min: 30, max: 3600 },
                { name: 'timeoutSeconds', label: t('od.hc.timeout'), type: 'number', value: check?.timeoutSeconds ?? 5, min: 1, max: 10 },
                { name: 'enabled', label: t('od.ui.active'), type: 'checkbox', value: check?.enabled ?? true },
            ],
            onSubmit: async (values) => {
                const body = {
                    kind: values.kind, port: Number(values.port), intervalSeconds: Number(values.intervalSeconds), timeoutSeconds: Number(values.timeoutSeconds),
                    enabled: Boolean(values.enabled), ...(values.kind === 'tcp' ? {} : { path: values.path || '/', accept3xx: Boolean(values.accept3xx) }),
                };
                if (check) await api('PATCH', `/health-checks/${check.id}`, { body });
                else await api('POST', '/health-checks', { body: { ...body, zone: values.zone, name: values.name, type: values.type } });
                notice('ok', t('od.hc.saved'));
                await load();
            },
        });
    };

    const show = (settings, list) => {
        const zoneName = new Map(zones.map((zone) => [zone.id, zone.name]));
        fill(bodyEl);
        if (!settings.enabled) append(bodyEl, banner('warn', t('od.hc.off')));
        for (const check of list.items.filter((item) => item.allDown)) append(bodyEl, banner('danger', t('od.hc.all-down', { name: `${check.name} (${check.type})` })));
        append(bodyEl, el('div', { class: 'cards wide' }, card(
            t('od.hc.policy'),
            [
                [t('od.hc.switch'), settings.enabled ? badge(t('od.dash.on'), 'ok') : badge(t('od.dash.off'), 'warn')],
                [t('od.hc.networks'), settings.cidrs.length ? el('span', { class: 'mono break', text: settings.cidrs.join(', ') }) : '–'],
                ...KINDS.map((kind) => [t('od.hc.ports', { kind: kind.toUpperCase() }), settings.ports[kind].join(', ') || '–']),
                [t('od.hc.zones'), settings.zones.map((id) => zoneName.get(id) ?? id).join(', ') || '–'],
                [t('od.hc.ca'), settings.privateCa ? t('od.hc.ca-set') : '–'],
            ],
            button(t('od.hc.edit-policy'), () => editPolicy(settings), 'primary')
        )));
        const rows = list.items.map((check) => ({ check }));
        append(bodyEl,
            head(t('od.hc.checks'), button(t('od.hc.add'), () => editCheck(settings), 'primary')),
            table([
                { title: t('od.hc.name'), cell: ({ check }) => [el('div', { text: `${check.name} (${check.type})` }), el('div', { class: 'muted small', text: check.zoneName ?? '' })] },
                { title: t('od.hc.kind'), cell: ({ check }) => [el('span', { class: 'mono', text: `${check.kind}:${check.port}${check.path ?? ''}` }), check.enabled ? null : el('div', {}, badge(t('od.ui.inactive'), 'warn'))] },
                {
                    title: t('od.hc.addresses'),
                    cell: ({ check }) => check.addresses.length
                        ? check.addresses.map((item) => el('div', { class: 'small' },
                            el('span', { class: 'mono', text: `${item.address} ` }), stateBadge(item.state),
                            item.reason && item.state !== 'up' ? el('span', { class: 'muted', text: ` ${item.reason}` }) : null,
                            item.since ? el('span', { class: 'muted', text: ` · ${t('od.hc.since', { date: formatDate(item.since) })}` }) : null))
                        : el('span', { class: 'muted', text: t('od.hc.no-records') }),
                },
                { title: t('od.hc.interval'), class: 'num', cell: ({ check }) => `${check.intervalSeconds} s` },
                {
                    title: '',
                    cell: ({ check }) => [
                        button(t('od.zone.edit'), () => editCheck(settings, check), 'small'),
                        button(t('od.ui.delete'), () => confirmDialog({
                            title: t('od.hc.delete', { name: check.name }),
                            message: t('od.hc.delete-text'),
                            onConfirm: async () => { await api('DELETE', `/health-checks/${check.id}`); notice('ok', t('od.hc.deleted')); await load(); },
                        }), 'small danger'),
                    ],
                },
            ], rows, t('od.hc.none'))
        );
    };

    const load = async () => {
        const [settings, list, zoneList] = await Promise.all([
            api('GET', '/health-checks/settings'),
            api('GET', '/health-checks'),
            api('GET', '/zones', { query: { limit: 100, sort: 'name' } }),
        ]);
        zones = zoneList.items.map((zone) => ({ id: zone.id, name: zone.name }));
        show(settings, list);
    };

    append(pageEl, head(t('od.menu.health-checks'), button(t('od.dash.refresh'), () => load().catch(showError))), el('p', { class: 'muted', text: t('od.hc.intro') }), bodyEl);
    await load();
}
