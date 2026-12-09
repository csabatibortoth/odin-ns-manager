// For the admins: the export and import of the configuration, and the
// certificate of HTTPS.

import { api, authHeader, session } from './api.js';
import { el, control, button, select, table, badge, notice, showError, errorText, formatDate, head, options, card, link, banner, append, fill, formDialog } from './ui.js';
import { t } from './i18n.js';

///--- Export and import

const sections = () => [
    ['zones', t('od.svc.zones-with'), true],
    ['records', t('od.dash.standalone'), true],
    ['blocking', t('od.svc.blocking-all'), true],
    ['users', t('od.svc.users-hashes'), false],
];
const counts = () => [['zones', t('od.zone.title')], ['records', t('od.rec.title')], ['blockLists', t('od.block.lists')], ['blockRules', t('od.svc.rules')], ['users', t('od.user.title')]];

const check = (id, label, checked) => {
    const inputEl = control({ inputType: 'checkbox', id, checked });
    return { inputEl, rowEl: el('div', { class: 'field check' }, el('label', { for: id }, inputEl, el('span', { text: label }))) };
};

const readFile = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(t('od.svc.unreadable', { name: file.name })));
    reader.readAsText(file);
});

function exportCard() {
    const boxes = sections().map(([key, label, checked]) => ({ key, ...check(`export_${key}`, label, checked) }));

    return el(
        'section',
        { class: 'card' },
        el('h3', { text: t('od.svc.export') }),
        el('p', { class: 'muted', text: t('od.svc.export-about') }),
        el('div', { class: 'form inline' }, boxes.map((box) => box.rowEl)),
        el('p', { class: 'muted small', text: t('od.svc.hashes') }),
        el('div', { class: 'actions' }, button(t('od.svc.download'), async () => {
            const include = boxes.filter((box) => box.inputEl.checked).map((box) => box.key);
            if (!include.length) throw new Error(t('od.svc.choose-section'));

            const url = new URL('/api/backup/export', location.origin);
            url.searchParams.set('include', include.join(','));
            const response = await fetch(url, { headers: authHeader(), cache: 'no-store' });
            if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || t('od.svc.export-failed', { status: response.status }));

            const name = `${session.info?.name || 'odin-ns-manager'}-export-${new Date().toISOString().slice(0, 10)}.json`;
            const href = URL.createObjectURL(await response.blob());
            // not el(): it refuses "blob:" addresses, and this one is made here, from the answer of the server
            const anchor = Object.assign(document.createElement('a'), { href, download: name });
            document.body.append(anchor);
            anchor.click();
            anchor.remove();
            setTimeout(() => URL.revokeObjectURL(href), 10000);
            notice('ok', t('od.svc.export-saved', { name }));
        }, 'primary'))
    );
}

function importResult(result) {
    const counted = counts().filter(([key]) => result[key]).map(([key, label]) => {
        const { created, updated, skipped, failed } = result[key];
        return [label, t(failed ? 'od.svc.counted-failed' : 'od.svc.counted', { created, updated, skipped, failed })];
    });
    if (result.blockSettings) counted.push([t('od.svc.block-settings'), result.blockSettings]);

    const cardEl = card(t('od.svc.import-result'), counted.length ? counted : [[t('od.svc.sections'), t('od.svc.nothing-import')]]);
    if (result.errors?.length) {
        append(cardEl, 
            el('p', { class: 'field-error', text: t('od.svc.refused', { count: result.errors.length }) }),
            el('ul', { class: 'small' }, result.errors.map((error) => el('li', { text: `${error.section}: ${error.item} - ${errorText({ message: error.error, details: error.details })}` })))
        );
    }
    return cardEl;
}

function importCard(resultEl) {
    const fileEl = el('input', { type: 'file', id: 'import_file', class: 'input', accept: '.json,application/json' });
    const existingEl = select(options([['skip', t('od.svc.skip')], ['overwrite', t('od.svc.overwrite')]]), 'skip', { id: 'import_existing' });

    return el(
        'section',
        { class: 'card' },
        el('h3', { text: t('od.svc.import') }),
        el('p', { class: 'muted', text: t('od.svc.import-about') }),
        el(
            'div',
            { class: 'form inline' },
            el('div', { class: 'field' }, el('label', { for: 'import_file', text: t('od.svc.file') }), fileEl),
            el('div', { class: 'field' }, el('label', { for: 'import_existing', text: t('od.svc.existing') }), existingEl)
        ),
        el('div', { class: 'actions' }, button(t('od.svc.import'), async () => {
            const file = fileEl.files[0];
            if (!file) throw new Error(t('od.svc.choose-file'));
            let document;
            try {
                document = JSON.parse(await readFile(file));
            } catch {
                throw new Error(t('od.svc.not-json', { name: file.name }));
            }
            const result = await api('POST', '/backup/import', { query: { existing: existingEl.value }, body: document });
            fill(resultEl, importResult(result));
            notice(result.errors?.length ? 'info' : 'ok', result.errors?.length ? t('od.svc.done-refused') : t('od.svc.done'));
            fileEl.value = '';
        }, 'primary'))
    );
}

export function backup(pageEl) {
    const resultEl = el('div', { class: 'result', 'aria-live': 'polite' });
    append(pageEl, 
        head(t('od.menu.backup')),
        el('p', { class: 'muted', text: t('od.svc.backup-about') }),
        el('div', { class: 'cards wide' }, exportCard(), importCard(resultEl)),
        resultEl
    );
}

///--- Certificate

function daysBadge(days) {
    if (days < 0) return badge(t('od.svc.expired'), 'danger');
    return badge(t('od.svc.days', { count: days }), days < 15 ? 'danger' : days < 30 ? 'warn' : 'ok');
}

const providers = () => ({ zones: t('od.svc.p-zones'), delegation: t('od.svc.p-delegation'), cloudflare: 'Cloudflare', rfc2136: t('od.svc.p-rfc'), hook: t('od.svc.p-hook') });

function challengeText({ type, provider }) {
    if (type === 'http-01') return t('od.svc.http');
    const through = t('od.svc.through', { provider: providers()[provider] || provider || t('od.svc.no-provider') });
    return type === 'auto' ? t('od.svc.auto', { through }) : through;
}

function delegationCard(records) {
    return card(
        t('od.svc.delegation'),
        records.map(({ type, name, target }) => [name, el('span', { class: 'mono break', text: `${type}  ${target}` })]),
        el('p', { class: 'muted', text: t('od.svc.delegation-about') })
    );
}

function lastTestText(last) {
    if (!last) return t('od.svc.no-test');
    return [last.ok ? badge(t('od.svc.passed'), 'ok') : badge(t('od.dash.failed'), 'danger'), ' ', formatDate(last.at)];
}

// What a test did, step by step
function testCard(result) {
    const rows = result.steps.map(({ step, ok, detail, ms }) => [
        step,
        el('span', {}, ok ? badge(t('od.svc.step-ok'), 'ok') : badge(t('od.svc.step-failed'), 'danger'), ' ', el('span', { class: 'mono small break', text: detail || '' }), ' ', el('span', { class: 'muted small', text: `${ms} ms` })),
    ]);
    return card(
        result.ok ? t('od.svc.test-passed') : t('od.svc.test-failed-title'),
        rows,
        el('p', { class: 'muted', text: t('od.svc.against', { directory: result.directory }) })
    );
}

// Runs the whole order against the staging authority of Let's Encrypt and shows the steps in resultEl
function testButton(resultEl, refresh) {
    return button(t('od.svc.test-button'), async () => {
        fill(resultEl, el('p', { class: 'muted', text: t('od.svc.test-running') }));
        try {
            const result = await api('POST', '/certificate/test');
            fill(resultEl, testCard(result));
            notice(result.ok ? 'ok' : 'error', result.ok ? t('od.svc.passed-notice') : t('od.svc.test-failed', { error: result.error }));
            await refresh();
        } catch (err) {
            resultEl.replaceChildren();
            showError(err);
        }
    }, 'small');
}

export async function certificate(pageEl) {
    const bodyEl = el('div');
    const testEl = el('div');

    const show = (status) => {
        bodyEl.replaceChildren();
        if (!status.enabled) {
            append(bodyEl, 
                banner('warn', t('od.svc.https-off')),
                el('p', {}, t('od.svc.https-how'), ' ', link('#/settings', t('od.menu.settings')))
            );
            return;
        }

        const custom = status.source === 'custom';
        const cert = status.certificate;
        append(bodyEl, 
            el(
                'div',
                { class: 'cards wide' },
                card(
                    t('od.menu.certificate'),
                    cert
                        ? [
                            [t('od.svc.subject'), el('span', { class: 'break', text: cert.subject })],
                            [t('od.svc.issuer'), el('span', { class: 'break', text: cert.issuer })],
                            [t('od.block.names'), el('span', { class: 'mono break', text: cert.altNames.join(', ') || '–' })],
                            [t('od.svc.valid-from'), formatDate(cert.validFrom)],
                            [t('od.svc.valid-to'), [formatDate(cert.validTo), ' ', daysBadge(cert.daysLeft)]],
                            [t('od.svc.fingerprint'), el('span', { class: 'mono small break', text: cert.fingerprint256 })],
                        ]
                        : [[t('od.dash.state'), badge(t('od.svc.none-served'), 'danger')]]
                ),
                card(
                    t('od.svc.source'),
                    [
                        [t('od.set.from'), custom ? t('od.svc.own-files') : "Let's Encrypt"],
                        ...(custom ? [] : [[t('od.svc.asked'), el('span', { class: 'mono break', text: status.domains.join(', ') || '–' })]]),
                        ...(status.challenge ? [[t('od.svc.proven'), challengeText(status.challenge)]] : []),
                        [t('od.svc.renewed'), status.automaticRenewal ? badge(t('od.set.yes'), 'ok') : badge(t('od.set.no'))],
                        [t('od.dash.last-check'), formatDate(status.lastCheckAt)],
                        [t('od.svc.last-failure'), status.lastError ? el('span', { class: 'field-error break', text: status.lastError }) : '–'],
                        // 'lastTest' is there from freya-ns-api 2.5.0 on
                        ...(!custom && 'lastTest' in status ? [[t('od.svc.last-test'), lastTestText(status.lastTest)]] : []),
                    ],
                    button(custom ? t('od.svc.read-again') : t('od.svc.renew'), async () => {
                        show(await api('POST', '/certificate/renew'));
                        notice('ok', custom ? t('od.svc.reread') : t('od.svc.issued'));
                    }, 'small'),
                    !custom && 'lastTest' in status ? testButton(testEl, async () => show(await api('GET', '/certificate'))) : null
                )
            )
        );
        // Delegation: what the owner of each domain has to add at the real DNS, once
        if (status.challenge?.recordsToAdd?.length) append(bodyEl, delegationCard(status.challenge.recordsToAdd));
        append(bodyEl, testEl);
        if (!custom) append(bodyEl, caaSection());
        if (custom) append(bodyEl, uploadCard(show));
    };

    append(pageEl, 
        head(t('od.menu.certificate'), button(t('od.dash.refresh'), async () => show(await api('GET', '/certificate')))),
        el('p', { class: 'muted', text: t('od.svc.cert-about') }),
        bodyEl
    );
    show(await api('GET', '/certificate'));
}

///--- CAA records (AES-3)

const caaStates = () => ({
    open: [t('od.svc.open'), 'warn'],
    restricted: [t('od.svc.restricted'), 'ok'],
    shared: [t('od.svc.shared'), ''],
    blocked: [t('od.svc.blocked'), 'danger'],
    unknown: [t('od.svc.unknown'), 'warn'],
    cname: [t('od.svc.cname'), ''],
    outside: [t('od.svc.outside'), ''],
});

// Which authority may issue for the names of the certificate. Nothing is added without being asked for.
function caaSection() {
    const holderEl = el('div');

    const add = (item, accountUri) =>
        formDialog({
            title: t('od.svc.caa-title', { name: item.name }),
            intro: t(item.record.data.tag === 'issuewild' ? 'od.svc.caa-only-wild' : 'od.svc.caa-only'),
            fields: accountUri
                ? [{
                    name: 'account', type: 'checkbox', value: true, label: t('od.svc.only-account'),
                    hint: t('od.svc.stricter'),
                }]
                : [],
            submitLabel: t('od.svc.add-the'),
            onSubmit: async (values) => {
                await api('POST', `/zones/${item.zone.id}/records`, { body: { ...(values.account ? item.record : item.anyAccount), active: true } });
                await load();
                notice('ok', t('od.svc.caa-added', { name: item.name }));
            },
        });

    async function load() {
        let status;
        try {
            status = await api('GET', '/certificate/caa', { quiet: true });
        } catch (error) {
            // freya-ns-api before 2.15.0 has no such address: the section is left out
            if (error.status !== 404) fill(holderEl, banner('warn', t('od.svc.caa-unchecked', { error: errorText(error) })));
            return;
        }
        if (!status.available) return;
        fill(
            holderEl,
            el('h3', { text: t('od.svc.caa') }),
            el('p', { class: 'muted', text: t('od.svc.caa-about') }),
            table(
                [
                    { title: t('od.dash.name'), cell: (item) => el('span', { class: 'mono break', text: item.domain }) },
                    { title: t('od.svc.now'), cell: (item) => badge(...caaStates()[item.state]) },
                    { title: t('od.rec.title'), cell: (item) => el('span', { class: 'mono small break', text: item.existing.map((r) => `${r.at} ${r.tag} "${r.value}"`).join(', ') || '–' }) },
                    { title: '', cell: (item) => (item.record ? button(t('od.rec.add'), () => add(item, status.accountUri), 'small') : '') },
                ],
                status.items
            )
        );
    }

    load().catch(showError);
    return holderEl;
}

function uploadCard(done) {
    const certEl = el('input', { type: 'file', id: 'cert_file', class: 'input', accept: '.crt,.cer,.pem,.txt' });
    const keyEl = el('input', { type: 'file', id: 'cert_key', class: 'input', accept: '.key,.pem,.txt' });

    return el(
        'section',
        { class: 'card' },
        el('h3', { text: t('od.svc.replace-title') }),
        el('p', { class: 'muted', text: t('od.svc.pem') }),
        el(
            'div',
            { class: 'form inline' },
            el('div', { class: 'field' }, el('label', { for: 'cert_file', text: t('od.menu.certificate') }), certEl),
            el('div', { class: 'field' }, el('label', { for: 'cert_key', text: t('od.svc.key') }), keyEl)
        ),
        el('div', { class: 'actions' }, button(t('od.svc.replace'), async () => {
            const [cert, key] = [certEl.files[0], keyEl.files[0]];
            if (!cert || !key) throw new Error(t('od.svc.choose-both'));
            try {
                done(await api('PUT', '/certificate', { body: { certificate: await readFile(cert), privateKey: await readFile(key) } }));
            } catch (err) {
                showError(err);
                return;
            }
            notice('ok', t('od.svc.replaced'));
        }, 'primary'))
    );
}

///--- Synchronization

const sectionNames = () => ({ zones: t('od.svc.s-zones'), records: t('od.svc.s-records'), blocking: t('od.svc.s-blocking'), users: t('od.svc.s-users') });

function syncResult(result) {
    const counted = counts().filter(([key]) => result[key]).map(([key, label]) => {
        const { created, updated, skipped, failed } = result[key];
        return [label, t(failed ? 'od.svc.counted-failed' : 'od.svc.counted', { created, updated, skipped, failed })];
    });
    const cardEl = card(t('od.svc.last-run'), counted.length ? counted : [[t('od.svc.sections'), t('od.svc.nothing-copied')]]);
    // a zone that comes both ways (AES-28): the copy by zone transfer wins
    if (result.secondaryZones?.length) {
        append(cardEl, banner('warn', t('od.svc.also-transfer', { zones: result.secondaryZones.join(', ') })));
    }
    if (result.errors?.length) {
        append(cardEl, 
            el('p', { class: 'field-error', text: t('od.svc.refused', { count: result.errors.length }) }),
            el('ul', { class: 'small' }, result.errors.map((error) => el('li', { text: `${error.section}: ${error.item} - ${error.error}` })))
        );
    }
    return cardEl;
}

export async function sync(pageEl) {
    const bodyEl = el('div');

    const show = (state) => {
        bodyEl.replaceChildren();
        if (!state.enabled) {
            append(bodyEl, 
                banner('warn', t('od.svc.sync-off')),
                el('p', {}, t('od.svc.sync-how'), ' ', link('#/settings', t('od.menu.settings')))
            );
        }
        // the API token of the primary (AES-20): warned about 14 days before it ends, and the older way by password
        const daysLeft = state.tokenExpiresAt ? Math.floor((new Date(state.tokenExpiresAt).getTime() - Date.now()) / 86_400_000) : null;
        if (state.enabled && daysLeft !== null && daysLeft <= 14) {
            append(bodyEl, banner('warn', daysLeft <= 0 ? t('od.svc.ends-today') : t('od.svc.ends-in', { count: daysLeft })));
        }
        if (state.enabled && state.signIn === 'password') {
            append(bodyEl, banner('info', t('od.svc.password-signin')));
        }
        const signIn = state.signIn === 'token'
            ? [badge(t('od.svc.token'), 'ok'), state.tokenExpiresAt ? el('span', { class: 'muted', text: t('od.svc.until', { date: formatDate(state.tokenExpiresAt) }) }) : null]
            : badge(t('od.svc.password'), 'warn');
        const result = state.lastError
            ? el('span', { class: 'field-error break', text: state.lastError })
            : state.lastSuccessAt ? badge(t('od.svc.worked'), 'ok') : '–';
        append(bodyEl, 
            el(
                'div',
                { class: 'cards wide' },
                card(
                    t('od.zone.primary'),
                    [
                        [t('od.mon.address'), state.url ? el('span', { class: 'mono break', text: state.url }) : '–'],
                        [t('od.svc.copies'), state.sections.map((name) => sectionNames()[name] || name).join(', ') || '–'],
                        [t('od.svc.every'), `${state.interval} min`],
                        [t('od.svc.signs-with'), signIn],
                        [t('od.svc.primary-version'), state.primary?.version || '–'],
                    ],
                    button(t('od.svc.sync-now'), async () => {
                        try {
                            show(await api('POST', '/service/sync/run'));
                            notice('ok', t('od.svc.sync-done'));
                        } catch (err) {
                            show(await api('GET', '/service/sync'));
                            throw err;
                        }
                    }, 'primary')
                ),
                card(t('od.svc.run'), [
                    [t('od.dash.started'), formatDate(state.lastRunAt)],
                    [t('od.svc.success'), formatDate(state.lastSuccessAt)],
                    [t('od.svc.next-run'), state.enabled ? formatDate(state.nextRunAt) : '–'],
                    [t('od.look.result'), result],
                ])
            )
        );
        if (state.lastResult) append(bodyEl, syncResult(state.lastResult));
    };

    append(pageEl, 
        head(t('od.menu.synchronization'), button(t('od.dash.refresh'), async () => show(await api('GET', '/service/sync')))),
        el('p', { class: 'muted', text: t('od.svc.sync-about') }),
        bodyEl
    );
    show(await api('GET', '/service/sync'));
}

///--- Plugins

export async function plugins(pageEl) {
    const bodyEl = el('div');
    const stateBadge = (plugin) => {
        if (plugin.state === 'running') return badge(t('od.svc.running'), 'ok');
        if (plugin.state === 'failed') return badge(t('od.dash.failed'), 'danger');
        return plugin.enabled ? badge(t('od.svc.after-restart'), 'warn') : badge(t('od.dash.off'));
    };

    const show = (result) => {
        fill(bodyEl, 
            table(
                [
                    { title: t('od.svc.plugin'), cell: (plugin) => el('strong', { text: plugin.name }) },
                    { title: t('od.dash.version'), cell: (plugin) => plugin.version || '–' },
                    { title: t('od.svc.does'), cell: (plugin) => plugin.description || '–' },
                    { title: t('od.svc.page'), cell: (plugin) => plugin.ui?.label || '–' },
                    { title: t('od.dash.state'), cell: (plugin) => [stateBadge(plugin), plugin.error ? el('div', { class: 'field-error break', text: plugin.error }) : null] },
                ],
                result.plugins,
                t('od.svc.no-plugins', { folder: result.folder })
            )
        );
    };

    append(pageEl, 
        head(t('od.menu.plugins'), button(t('od.dash.refresh'), async () => show(await api('GET', '/service/plugins')))),
        el('p', {}, t('od.svc.plugin-about'), ' ', link('#/settings', t('od.menu.settings'))),
        bodyEl
    );
    show(await api('GET', '/service/plugins'));
}
