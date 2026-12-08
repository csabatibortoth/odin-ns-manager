// For the admins: the export and import of the configuration, and the
// certificate of HTTPS.

import { api, authHeader, session } from './api.js';
import { el, control, button, select, table, badge, notice, showError, errorText, formatDate, head, options, card, link, banner, append, fill, formDialog } from './ui.js';

///--- Export and import

const SECTIONS = [
    ['zones', 'Zones, with their records', true],
    ['records', 'Standalone records', true],
    ['blocking', 'Blocking: the settings, the block lists and the rules', true],
    ['users', 'Users, with their password hashes', false],
];
const COUNTED = [['zones', 'Zones'], ['records', 'Records'], ['blockLists', 'Block lists'], ['blockRules', 'Block rules'], ['users', 'Users']];

const check = (id, label, checked) => {
    const inputEl = control({ inputType: 'checkbox', id, checked });
    return { inputEl, rowEl: el('div', { class: 'field check' }, el('label', { for: id }, inputEl, el('span', { text: label }))) };
};

const readFile = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error(`${file.name} can not be read`));
    reader.readAsText(file);
});

function exportCard() {
    const boxes = SECTIONS.map(([key, label, checked]) => ({ key, ...check(`export_${key}`, label, checked) }));

    return el(
        'section',
        { class: 'card' },
        el('h3', { text: 'Export' }),
        el('p', { class: 'muted', text: 'Everything as one JSON file, to move it to another system or to keep it. The names of the block lists and the monitoring data are not part of it.' }),
        el('div', { class: 'form inline' }, boxes.map((box) => box.rowEl)),
        el('p', { class: 'muted small', text: 'An export with the users holds their password hashes: keep the file as safe as the database.' }),
        el('div', { class: 'actions' }, button('Download export', async () => {
            const include = boxes.filter((box) => box.inputEl.checked).map((box) => box.key);
            if (!include.length) throw new Error('Choose at least one section');

            const url = new URL('/api/backup/export', location.origin);
            url.searchParams.set('include', include.join(','));
            const response = await fetch(url, { headers: authHeader(), cache: 'no-store' });
            if (!response.ok) throw new Error((await response.json().catch(() => null))?.error || `The export failed (${response.status})`);

            const name = `${session.info?.name || 'odin-ns-manager'}-export-${new Date().toISOString().slice(0, 10)}.json`;
            const href = URL.createObjectURL(await response.blob());
            // not el(): it refuses "blob:" addresses, and this one is made here, from the answer of the server
            const anchor = Object.assign(document.createElement('a'), { href, download: name });
            document.body.append(anchor);
            anchor.click();
            anchor.remove();
            setTimeout(() => URL.revokeObjectURL(href), 10000);
            notice('ok', `The export is saved as ${name}`);
        }, 'primary'))
    );
}

function importResult(result) {
    const counted = COUNTED.filter(([key]) => result[key]).map(([key, label]) => {
        const { created, updated, skipped, failed } = result[key];
        return [label, `${created} created, ${updated} updated, ${skipped} kept as they are${failed ? `, ${failed} failed` : ''}`];
    });
    if (result.blockSettings) counted.push(['Settings of the blocking', result.blockSettings]);

    const cardEl = card('Result of the import', counted.length ? counted : [['Sections', 'The file holds nothing to import']]);
    if (result.errors?.length) {
        append(cardEl, 
            el('p', { class: 'field-error', text: `${result.errors.length} item(s) were refused:` }),
            el('ul', { class: 'small' }, result.errors.map((error) => el('li', { text: `${error.section}: ${error.item} - ${errorText({ message: error.error, details: error.details })}` })))
        );
    }
    return cardEl;
}

function importCard(resultEl) {
    const fileEl = el('input', { type: 'file', id: 'import_file', class: 'input', accept: '.json,application/json' });
    const existingEl = select(options([['skip', 'Keep it as it is: only what is missing is created'], ['overwrite', 'Update it from the file']]), 'skip', { id: 'import_existing' });

    return el(
        'section',
        { class: 'card' },
        el('h3', { text: 'Import' }),
        el('p', { class: 'muted', text: 'Reads an export into this system. Nothing is ever deleted by it; what the file does not hold stays as it is.' }),
        el(
            'div',
            { class: 'form inline' },
            el('div', { class: 'field' }, el('label', { for: 'import_file', text: 'Export file' }), fileEl),
            el('div', { class: 'field' }, el('label', { for: 'import_existing', text: 'What is here already' }), existingEl)
        ),
        el('div', { class: 'actions' }, button('Import', async () => {
            const file = fileEl.files[0];
            if (!file) throw new Error('Choose the export file first');
            let document;
            try {
                document = JSON.parse(await readFile(file));
            } catch {
                throw new Error(`${file.name} is not a JSON file`);
            }
            const result = await api('POST', '/backup/import', { query: { existing: existingEl.value }, body: document });
            fill(resultEl, importResult(result));
            notice(result.errors?.length ? 'info' : 'ok', result.errors?.length ? 'The import is done, but some items were refused' : 'The import is done');
            fileEl.value = '';
        }, 'primary'))
    );
}

export function backup(pageEl) {
    const resultEl = el('div', { class: 'result', 'aria-live': 'polite' });
    append(pageEl, 
        head('Backup'),
        el('p', { class: 'muted', text: 'Moves the configuration of this server to another one, or brings it back: the zones and records, the blocking and the users.' }),
        el('div', { class: 'cards wide' }, exportCard(), importCard(resultEl)),
        resultEl
    );
}

///--- Certificate

function daysBadge(days) {
    if (days < 0) return badge('Expired', 'danger');
    return badge(`${days} day(s) left`, days < 15 ? 'danger' : days < 30 ? 'warn' : 'ok');
}

const PROVIDERS = { zones: 'a zone of this server', delegation: 'a CNAME to a zone of this server', cloudflare: 'Cloudflare', rfc2136: 'a DNS update (RFC 2136, TSIG)', hook: 'a program of the administrator' };

function challengeText({ type, provider }) {
    if (type === 'http-01') return 'HTTP (port 80)';
    const through = `DNS, through ${PROVIDERS[provider] || provider || 'no provider set'}`;
    return type === 'auto' ? `${through}, for wildcard names; HTTP for the rest` : through;
}

function delegationCard(records) {
    return card(
        'Records to add at the DNS of your domains',
        records.map(({ type, name, target }) => [name, el('span', { class: 'mono break', text: `${type}  ${target}` })]),
        el('p', { class: 'muted', text: 'Once per name, at the provider that hosts the domain. Let\'s Encrypt follows the CNAME to the zone of this server, which answers the challenge.' })
    );
}

function lastTestText(last) {
    if (!last) return 'none since the start';
    return [last.ok ? badge('Passed', 'ok') : badge('Failed', 'danger'), ' ', formatDate(last.at)];
}

// What a test did, step by step
function testCard(result) {
    const rows = result.steps.map(({ step, ok, detail, ms }) => [
        step,
        el('span', {}, ok ? badge('ok', 'ok') : badge('failed', 'danger'), ' ', el('span', { class: 'mono small break', text: detail || '' }), ' ', el('span', { class: 'muted small', text: `${ms} ms` })),
    ]);
    return card(
        result.ok ? 'Test passed' : 'Test failed',
        rows,
        el('p', { class: 'muted', text: `Against ${result.directory}. Nothing was installed: the certificate that the test authority issued is thrown away.` })
    );
}

// Runs the whole order against the staging authority of Let's Encrypt and shows the steps in resultEl
function testButton(resultEl, refresh) {
    return button("Test with Let's Encrypt staging", async () => {
        fill(resultEl, el('p', { class: 'muted', text: 'Running the test against the staging authority. It can take two minutes.' }));
        try {
            const result = await api('POST', '/certificate/test');
            fill(resultEl, testCard(result));
            notice(result.ok ? 'ok' : 'error', result.ok ? 'The test passed' : `The test failed: ${result.error}`);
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
                banner('warn', 'HTTPS is not enabled: the API and this interface are served over plain HTTP, and there is no certificate to show.'),
                el('p', {}, 'Enable the HTTPS listener and choose where its certificate comes from in the ', link('#/settings', 'settings'), ', then restart the service.')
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
                    'Certificate',
                    cert
                        ? [
                            ['Subject', el('span', { class: 'break', text: cert.subject })],
                            ['Issued by', el('span', { class: 'break', text: cert.issuer })],
                            ['Names', el('span', { class: 'mono break', text: cert.altNames.join(', ') || '–' })],
                            ['Valid from', formatDate(cert.validFrom)],
                            ['Valid to', [formatDate(cert.validTo), ' ', daysBadge(cert.daysLeft)]],
                            ['Fingerprint (SHA-256)', el('span', { class: 'mono small break', text: cert.fingerprint256 })],
                        ]
                        : [['State', badge('None is served', 'danger')]]
                ),
                card(
                    'Source',
                    [
                        ['From', custom ? 'Files of your own' : "Let's Encrypt"],
                        ...(custom ? [] : [['Names asked for', el('span', { class: 'mono break', text: status.domains.join(', ') || '–' })]]),
                        ...(status.challenge ? [['Names proven by', challengeText(status.challenge)]] : []),
                        ['Renewed by itself', status.automaticRenewal ? badge('Yes', 'ok') : badge('No')],
                        ['Last check', formatDate(status.lastCheckAt)],
                        ['Last failure', status.lastError ? el('span', { class: 'field-error break', text: status.lastError }) : '–'],
                        // 'lastTest' is there from freya-ns-api 2.5.0 on
                        ...(!custom && 'lastTest' in status ? [['Last test', lastTestText(status.lastTest)]] : []),
                    ],
                    button(custom ? 'Read the files again' : 'Renew now', async () => {
                        show(await api('POST', '/certificate/renew'));
                        notice('ok', custom ? 'The certificate files are read again' : 'A new certificate is issued');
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
        head('Certificate', button('Refresh', async () => show(await api('GET', '/certificate')))),
        el('p', { class: 'muted', text: 'The certificate of the HTTPS listener of the API and of this interface. It is replaced while the server runs: no restart is needed.' }),
        bodyEl
    );
    show(await api('GET', '/certificate'));
}

///--- CAA records (AES-3)

const CAA_STATES = {
    open: ['Any authority may issue', 'warn'],
    restricted: ["Only Let's Encrypt", 'ok'],
    shared: ['Other authorities may issue too', ''],
    blocked: ['Renewal would be refused', 'danger'],
    unknown: ["Limited to an account: this server's is not known", 'warn'],
    cname: ['A CNAME is there: no CAA record possible', ''],
    outside: ['Not in a zone of this server', ''],
};

// Which authority may issue for the names of the certificate. Nothing is added without being asked for.
function caaSection() {
    const holderEl = el('div');

    const add = (item, accountUri) =>
        formDialog({
            title: `CAA record for ${item.name}`,
            intro: `Only Let's Encrypt may then issue ${item.record.data.tag === 'issuewild' ? 'wildcard ' : ''}certificates for this name (and for names below it that have no CAA record of their own).`,
            fields: accountUri
                ? [{
                    name: 'account', type: 'checkbox', value: true, label: "Only with this server's account",
                    hint: 'Stricter. The test against the staging authority is then refused for this name, and a lost account can not renew until the record is changed.',
                }]
                : [],
            submitLabel: 'Add the record',
            onSubmit: async (values) => {
                await api('POST', `/zones/${item.zone.id}/records`, { body: { ...(values.account ? item.record : item.anyAccount), active: true } });
                await load();
                notice('ok', `The CAA record of ${item.name} is added`);
            },
        });

    async function load() {
        let status;
        try {
            status = await api('GET', '/certificate/caa', { quiet: true });
        } catch (error) {
            // freya-ns-api before 2.15.0 has no such address: the section is left out
            if (error.status !== 404) fill(holderEl, banner('warn', `The CAA records could not be checked: ${errorText(error)}`));
            return;
        }
        if (!status.available) return;
        fill(
            holderEl,
            el('h3', { text: 'CAA records' }),
            el('p', { class: 'muted', text: 'A CAA record says which authority may issue certificates for a name. These are the names of this certificate.' }),
            table(
                [
                    { title: 'Name', cell: (item) => el('span', { class: 'mono break', text: item.domain }) },
                    { title: 'Now', cell: (item) => badge(...CAA_STATES[item.state]) },
                    { title: 'Records', cell: (item) => el('span', { class: 'mono small break', text: item.existing.map((r) => `${r.at} ${r.tag} "${r.value}"`).join(', ') || '–' }) },
                    { title: '', cell: (item) => (item.record ? button('Add record', () => add(item, status.accountUri), 'small') : '') },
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
        el('h3', { text: 'Replace the certificate' }),
        el('p', { class: 'muted', text: 'Both files in PEM format. The certificate may be followed by its chain. They are checked, written to the files of the server, and served at once.' }),
        el(
            'div',
            { class: 'form inline' },
            el('div', { class: 'field' }, el('label', { for: 'cert_file', text: 'Certificate' }), certEl),
            el('div', { class: 'field' }, el('label', { for: 'cert_key', text: 'Private key' }), keyEl)
        ),
        el('div', { class: 'actions' }, button('Replace', async () => {
            const [cert, key] = [certEl.files[0], keyEl.files[0]];
            if (!cert || !key) throw new Error('Choose the certificate and its private key');
            try {
                done(await api('PUT', '/certificate', { body: { certificate: await readFile(cert), privateKey: await readFile(key) } }));
            } catch (err) {
                showError(err);
                return;
            }
            notice('ok', 'The certificate is replaced');
        }, 'primary'))
    );
}

///--- Synchronization

const SECTION_NAMES = { zones: 'zones', records: 'standalone records', blocking: 'blocking', users: 'users' };

function syncResult(result) {
    const counted = COUNTED.filter(([key]) => result[key]).map(([key, label]) => {
        const { created, updated, skipped, failed } = result[key];
        return [label, `${created} created, ${updated} updated, ${skipped} kept as they are${failed ? `, ${failed} failed` : ''}`];
    });
    const cardEl = card('What the last run did', counted.length ? counted : [['Sections', 'Nothing was copied']]);
    // a zone that comes both ways (AES-28): the copy by zone transfer wins
    if (result.secondaryZones?.length) {
        append(cardEl, banner('warn', `${result.secondaryZones.join(', ')} also come${result.secondaryZones.length === 1 ? 's' : ''} by zone transfer (secondary zones in the settings): the synchronization leaves ${result.secondaryZones.length === 1 ? 'it' : 'them'} as copied. Take ${result.secondaryZones.length === 1 ? 'it' : 'them'} out of one of the two.`));
    }
    if (result.errors?.length) {
        append(cardEl, 
            el('p', { class: 'field-error', text: `${result.errors.length} item(s) were refused:` }),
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
                banner('warn', 'This server does not copy from a primary: the synchronization is switched off.'),
                el('p', {}, 'Switch it on, and set the primary and its API token, in the ', link('#/settings', 'settings'), ' (group Synchronization).')
            );
        }
        // the API token of the primary (AES-20): warned about 14 days before it ends, and the older way by password
        const daysLeft = state.tokenExpiresAt ? Math.floor((new Date(state.tokenExpiresAt).getTime() - Date.now()) / 86_400_000) : null;
        if (state.enabled && daysLeft !== null && daysLeft <= 14) {
            append(bodyEl, banner('warn', `The API token of the primary ends ${daysLeft <= 0 ? 'today' : `in ${daysLeft} day${daysLeft === 1 ? '' : 's'}`}: make a new one on the primary (Account, API tokens) and set it here, or the copying stops.`));
        }
        if (state.enabled && state.signIn === 'password') {
            append(bodyEl, banner('info', 'This server signs in to the primary with an admin password. An API token with the scope backup:export is safer: this server then keeps no password of the primary.'));
        }
        const signIn = state.signIn === 'token'
            ? [badge('API token', 'ok'), state.tokenExpiresAt ? el('span', { class: 'muted', text: ` until ${formatDate(state.tokenExpiresAt)}` }) : null]
            : badge('Admin password', 'warn');
        const result = state.lastError
            ? el('span', { class: 'field-error break', text: state.lastError })
            : state.lastSuccessAt ? badge('Worked', 'ok') : '–';
        append(bodyEl, 
            el(
                'div',
                { class: 'cards wide' },
                card(
                    'Primary',
                    [
                        ['Address', state.url ? el('span', { class: 'mono break', text: state.url }) : '–'],
                        ['Copies', state.sections.map((name) => SECTION_NAMES[name] || name).join(', ') || '–'],
                        ['Every', `${state.interval} min`],
                        ['Signs in with', signIn],
                        ['Version of the primary', state.primary?.version || '–'],
                    ],
                    button('Synchronize now', async () => {
                        try {
                            show(await api('POST', '/service/sync/run'));
                            notice('ok', 'The synchronization is done');
                        } catch (err) {
                            show(await api('GET', '/service/sync'));
                            throw err;
                        }
                    }, 'primary')
                ),
                card('Last run', [
                    ['Started', formatDate(state.lastRunAt)],
                    ['Last success', formatDate(state.lastSuccessAt)],
                    ['Next', state.enabled ? formatDate(state.nextRunAt) : '–'],
                    ['Result', result],
                ])
            )
        );
        if (state.lastResult) append(bodyEl, syncResult(state.lastResult));
    };

    append(pageEl, 
        head('Synchronization', button('Refresh', async () => show(await api('GET', '/service/sync')))),
        el('p', { class: 'muted', text: 'Copies the zones, records, blocking and users of a primary server to this one, on a schedule. It goes one way, and nothing is deleted here: what was deleted on the primary has to be deleted here as well.' }),
        bodyEl
    );
    show(await api('GET', '/service/sync'));
}

///--- Plugins

export async function plugins(pageEl) {
    const bodyEl = el('div');
    const stateBadge = (plugin) => {
        if (plugin.state === 'running') return badge('Running', 'ok');
        if (plugin.state === 'failed') return badge('Failed', 'danger');
        return plugin.enabled ? badge('Starts after a restart', 'warn') : badge('Off');
    };

    const show = (result) => {
        fill(bodyEl, 
            table(
                [
                    { title: 'Plugin', cell: (plugin) => el('strong', { text: plugin.name }) },
                    { title: 'Version', cell: (plugin) => plugin.version || '–' },
                    { title: 'What it does', cell: (plugin) => plugin.description || '–' },
                    { title: 'Page', cell: (plugin) => plugin.ui?.label || '–' },
                    { title: 'State', cell: (plugin) => [stateBadge(plugin), plugin.error ? el('div', { class: 'field-error break', text: plugin.error }) : null] },
                ],
                result.plugins,
                `There are no plugins in the folder ${result.folder}.`
            )
        );
    };

    append(pageEl, 
        head('Plugins', button('Refresh', async () => show(await api('GET', '/service/plugins')))),
        el('p', {}, 'A plugin is a folder in the plugins folder of the server. It runs with the rights of the server, so enable only what you trust: add its name to the setting "Plugins that run" in the ', link('#/settings', 'settings'), ', and restart the service.'),
        bodyEl
    );
    show(await api('GET', '/service/plugins'));
}
