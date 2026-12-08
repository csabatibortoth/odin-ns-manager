// The page: choose the backup, preview, apply. Applying is the import of the API, with the rights of who is signed in.
const COUNTED = [['zones', 'Zones'], ['records', 'Records']];

// A standalone record inside a zone of this server is never answered: such records go into the zone
function place(converted, zones) {
    const records = [];
    const inZones = new Map();
    for (const record of converted.data.records ?? []) {
        const zone = zones
            .filter((z) => record.name === z.name || record.name.endsWith(`.${z.name}`))
            .sort((a, b) => b.name.length - a.name.length)[0];
        if (!zone) records.push(record);
        else {
            // active as it is: an overwriting import of a zone needs a field of it
            if (!inZones.has(zone.name)) inZones.set(zone.name, { name: zone.name, active: zone.active, records: [] });
            inZones.get(zone.name).records.push(record);
        }
    }
    const data = { ...(inZones.size ? { zones: [...inZones.values()] } : {}), ...(records.length ? { records } : {}) };
    return { document: { ...converted, data }, inZones: [...inZones.values()] };
}

async function allZones(api) {
    const zones = [];
    for (let page = 1; ; page += 1) {
        const { items } = await api('GET', '/zones', { query: { page, limit: 100 } });
        zones.push(...items);
        if (items.length < 100) return zones;
    }
}

export async function render(root, { api, ui }) {
    const { el, append, fill, button, card, head, notice, select, options } = ui;
    const fileEl = el('input', { type: 'file', id: 'pihole_file', class: 'input', accept: '.zip' });
    const existingEl = select(options([['skip', 'Keep it as it is: only what is missing is created'], ['overwrite', 'Update it from the backup']]), 'skip', { id: 'pihole_existing' });
    const resultEl = el('div', { class: 'result', 'aria-live': 'polite' });
    // a preview holds for the file and the choice it was made with
    for (const input of [fileEl, existingEl]) input.addEventListener('change', () => fill(resultEl));

    const outcome = (title, result) => {
        const counted = COUNTED.filter(([key]) => result[key]).map(([key, label]) => {
            const { created, updated, skipped, failed } = result[key];
            return [label, `${created} created, ${updated} updated, ${skipped} kept as they are${failed ? `, ${failed} refused` : ''}`];
        });
        const cardEl = card(title, counted.length ? counted : [['Sections', 'Nothing to import']]);
        if (result.errors?.length) {
            append(cardEl, el('ul', { class: 'small' }, result.errors.map((error) => el('li', { text: `${error.section}: ${error.item} - ${error.error}` }))));
        }
        return cardEl;
    };

    async function preview() {
        const file = fileEl.files[0];
        if (!file) throw new Error('Choose the backup file of Pi-hole first');
        fill(resultEl);
        const answer = await api('POST', '/plugins/pihole-import/preview', { body: file });
        const { report } = answer;
        const found = card('The backup', [['Kind', report.label], ...report.recognized.map((item) => [item.label, String(item.count)])]);
        append(found, report.notes.map((note) => el('p', { class: 'muted', text: note })));
        append(resultEl, found);
        if (!Object.keys(answer.document.data).length) return;
        const { document: converted, inZones } = place(answer.document, await allZones(api));
        if (inZones.length) {
            append(found, el('p', { class: 'muted', text: `Records that go into zones of this server: ${inZones.map((zone) => `${zone.records.length} into ${zone.name}`).join(', ')}. The others become standalone records.` }));
        }

        const existing = existingEl.value;
        const dry = await api('POST', '/backup/import', { query: { existing, dryRun: 'true' }, body: converted });
        const apply = button('Import', async () => {
            apply.disabled = true;
            const done = await api('POST', '/backup/import', { query: { existing }, body: converted });
            fill(resultEl, outcome('Result of the import', done));
            notice(done.errors?.length ? 'info' : 'ok', done.errors?.length ? 'The import is done, but some items were refused' : 'The import is done');
        }, 'primary');
        append(resultEl, outcome('What the import would do', dry), el('div', { class: 'actions' }, apply));
    }

    append(
        root,
        head('Import from Pi-hole'),
        el('p', { class: 'muted', text: 'Takes over the local DNS records of a Pi-hole backup (Settings, Teleporter, Backup). Nothing is changed before you press Import, and nothing is ever deleted.' }),
        el(
            'section',
            { class: 'card' },
            el(
                'div',
                { class: 'form inline' },
                el('div', { class: 'field' }, el('label', { for: 'pihole_file', text: 'Backup file' }), fileEl),
                el('div', { class: 'field' }, el('label', { for: 'pihole_existing', text: 'What is here already' }), existingEl)
            ),
            el('div', { class: 'actions' }, button('Preview', preview, 'primary'))
        ),
        resultEl
    );
}
