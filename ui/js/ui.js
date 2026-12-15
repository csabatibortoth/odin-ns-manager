// The building blocks of the pages: elements, controls, tables, notices and
// dialogs. They are made with Athena UI: buttons, badges, cards, stats,
// pagination, breadcrumbs, the fields of the forms, the toasts and the
// dialogs; the plain controls with its HTMLControlGenerator. What a page asks
// for is the same as before, so the pages do not know which is which.

import {
    showToast, showDialog as athenaDialog, showFormDialog, generateForm, generateTable, generateButton, generateBadge, generateAlert, generateCard, generatePagination, generateStat, generateBreadcrumbs,
    el as athenaElement, setContent,
} from '../vendor/athena-ui/athena-ui.js';
import { HTMLControlGenerator } from '../vendor/athena-ui/controls.js';
import { generateWindow } from '../vendor/athena-ui/components.js';
import { t, language } from './i18n.js';

///--- Elements

// el('p', { class: 'hint', text: 'Hello' }, child, ...). Texts are never read as HTML. The el() of Athena UI does it: it also refuses
// attributes that run code and unsafe addresses.
export function el(tag, props = {}, ...children) {
    const { text, class: className, ...attrs } = props;
    return athenaElement(tag, { class: className, text, attrs }, children);
}

// Adds to a node: elements and texts, also in lists; undefined, null and false are left out (the DOM's own append would write them as words)
export const append = (node, ...children) => setContent(node, children);

// The same, in place of what the node holds
export function fill(node, ...children) {
    node.replaceChildren();
    return append(node, ...children);
}

// Sets attributes (an undefined, null or false value removes one) and gives the node back
export function attr(node, attributes) {
    for (const [name, value] of Object.entries(attributes)) {
        if (value === undefined || value === null || value === false) node.removeAttribute(name);
        else node.setAttribute(name, value === true ? '' : value);
    }
    return node;
}

export function on(node, event, handler) {
    node.addEventListener(event, handler);
    return node;
}

// The plain controls of Athena UI
export const control = (options) => HTMLControlGenerator.create(options);

// A button that shows a spinner while its action runs; a failure is shown as a notice.
// kind: 'primary', 'danger', 'small', or two of them.
export function button(label, action, kind = '') {
    const kinds = kind.split(' ');
    const generated = generateButton({
        text: label,
        variant: kinds.includes('danger') ? 'danger' : kinds.includes('primary') ? 'primary' : 'secondary',
        size: kinds.includes('small') ? 'small' : undefined,
        onclick: async () => {
            generated.setLoading(true);
            try {
                await action();
            } catch (err) {
                showError(err);
            } finally {
                generated.setLoading(false);
            }
        },
    });
    return generated.element;
}

export function select(items, value, attributes = {}) {
    return attr(control({
        inputType: 'select',
        class: 'input',
        items: items.map((item) => ({ ...item, selected: String(item.value) === String(value) })),
    }), attributes);
}

// kind: 'ok', 'warn' or 'danger'; without one the badge is neutral
const BADGE_VARIANTS = { ok: 'success', warn: 'warning', danger: 'error' };
export const badge = (text, kind = '') => generateBadge({ text, variant: BADGE_VARIANTS[kind] || 'neutral' });
export const activeBadge = (active) => (active ? badge(t('od.ui.active'), 'ok') : badge(t('od.ui.inactive'), 'warn'));

// A record type (A, MX, TXT ...) or a mode as a small mono tag: it is a code, not a state, so it has no colour of its own
export const typeTag = (text) => generateBadge({ text, class: 'type-tag' });

// Things that belong together in a window with a title bar (Athena's generateWindow; no dots). Children are nodes or texts; falsy ones are left out.
export const windowBox = (title, children, { className = '', note } = {}) => generateWindow({ title, note, dots: false, class: className, content: [children].flat().filter(Boolean) }).element;

// A figure of the dashboard: the stat of Athena UI, with a note below it
export function stat(label, value, note) {
    return generateStat({ label, value, note }).element;
}

// A box in a page: kind 'warn' or 'info'. The alert of Athena UI (it needs a holder, or it would be put at the end of the body)
export function banner(kind, text) {
    const holder = document.createElement('div');
    generateAlert({ parent: holder, type: kind === 'warn' ? 'warning' : 'info', message: text });
    return holder.firstElementChild;
}

///--- Texts

export function formatDate(value) {
    if (!value) return '–';
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? '–' : date.toLocaleString(language());
}

export function formatDuration(seconds) {
    const parts = [
        [Math.floor(seconds / 86400), 'd'],
        [Math.floor((seconds % 86400) / 3600), 'h'],
        [Math.floor((seconds % 3600) / 60), 'min'],
    ].filter(([amount]) => amount > 0);
    return parts.length ? parts.map(([amount, unit]) => `${amount} ${unit}`).join(' ') : `${seconds} s`;
}

export const formatBytes = (bytes) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

export function errorText(err) {
    const details = err?.details && typeof err.details === 'object' ? Object.values(err.details) : [];
    return details.length ? `${err.message}: ${details.join('; ')}` : err?.message || t('od.ui.error');
}

///--- Notices

// kind: 'ok', 'info' or 'error'. A failure stays until it is dismissed; the others go away by themselves.
const TOAST_TYPES = { ok: 'success', info: 'warning', error: 'error' };
let errorToast = null;

export function notice(kind, text) {
    if (kind === 'error') errorToast?.close(); // one failure at a time
    // At the bottom right (above the tabs on a narrow screen: see theme.css): the top right is where the buttons of a page are
    const toast = showToast({ message: text, type: TOAST_TYPES[kind] || 'info', duration: kind === 'error' ? 0 : 6000, position: 'bottom-right' });
    if (kind === 'error') errorToast = toast;
}

export const clearNotices = () => document.querySelectorAll('.toast-container').forEach((box) => box.replaceChildren());

// An expired session is reported once, by the handler of the session
export function showError(err) {
    if (err?.status !== 401) notice('error', errorText(err));
}

///--- Tables

// columns: [{ title, cell: (row) => text or element(s), class }]
// The table of Athena UI draws it; a cell is a block of its own, so it can hold a badge, a link or buttons. Every cell has the title of its column
// in data-label: on a narrow screen (a table under 640 px, or under stackAt) every row is shown as a block, with the titles next to the values: the option stack
// onSelect(rows): a checkbox on each row and one in the head for all of them (AES-40); called with the chosen rows
// fit (default true): the rows are shown as blocks also above stackAt while the table could not fit its box: the narrowest it can be is measured
// in the language shown and with these rows, so a long language (Greek, Lithuanian) gets cards where English still has a table (AES-116)
export function table(columns, rows, empty = null, { stackAt = 640, onSelect = null, fit = true } = {}) {
    if (!rows.length) return el('p', { class: 'empty', text: empty || t('od.ui.nothing') });
    const build = (stack) => {
        const holder = el('div', { class: 'table-scroll' });
        generateTable({
            parent: holder,
            class: 'grid',
            stack,
            sortable: false,
            ...(onSelect ? { selectable: true, onSelectionChange: onSelect } : {}),
            columns: columns.map((column, index) => ({
                key: `column${index}`,
                label: column.title,
                render: (row) => el('div', { class: 'cell' }, column.cell(row)),
            })),
            cellClass: (row, column) => columns[Number(column.key.slice('column'.length))].class,
            rows,
        });
        // The classes of the columns (num, actions, value) are the ones of the head as well
        holder.querySelectorAll('thead th:not(.athena-table-select)').forEach((head, index) => {
            if (columns[index]?.class) head.classList.add(columns[index].class);
        });
        return holder;
    };
    return build(fit ? Math.max(stackAt, narrowest(build(0))) : stackAt);
}

// The narrowest a table can be laid out (its longest words, badges and buttons), plus its frame: measured once, out of sight, in the page
function narrowest(holder) {
    const room = document.querySelector('#wrapper');
    if (!room) return 0;
    const probe = el('div', { class: 'table-probe', 'aria-hidden': 'true' }, holder);
    room.append(probe);
    const width = Math.ceil(holder.querySelector('table')?.getBoundingClientRect().width ?? 0);
    probe.remove();
    return width ? width + 4 : 0;
}

// result is the list envelope of the API: { page, pages, total }
export function pager(result, go) {
    const bar = el('div', { class: 'pager' }, el('span', { text: t('od.ui.total', { total: result.total }) }));
    if (result.pages > 1) {
        const pagination = generatePagination({
            total: result.total,
            // The pages of the API are the ones to show
            pageSize: result.limit || Math.ceil(result.total / result.pages),
            page: result.page,
            label: t('od.ui.pages'),
            onChange: (page) => Promise.resolve(go(page)).catch(showError),
        });
        append(bar, pagination.element);
    }
    return bar;
}

// Calls action a moment after the last change, for search fields
export function debounce(action, wait = 300) {
    let timer;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => action(...args), wait);
    };
}

///--- Dialogs

export function closeDialog() {
    document.querySelectorAll('dialog.dialog .dialog-close').forEach((closeButton) => closeButton.click());
}

// The fields of the pages, as the form of Athena UI wants them.
// fields: [{ name, label, type, value, options, required, hint, placeholder, disabled, blank, show: (raw) => boolean }]
// - label may be a function of the raw values; show hides a field (and it is not sent) while it returns false;
// - the names are nested by their dots: 'soa.host' is the host of soa in the values to send;
// - what is left empty is left out; blank: 'null' or blank: 'empty' sends null or '' instead;
// - what is typed is trimmed (not a password), and a disabled field, or one with send: false, is not sent.
function fieldsOf(fields) {
    return fields.map((def) => {
        const type = def.type || 'text';
        const text = type !== 'checkbox';
        return {
            name: def.name,
            type,
            label: def.label,
            help: def.hint,
            value: type === 'select' ? String(def.value ?? '') : def.value ?? undefined,
            options: def.options?.map((option) => ({ ...option, value: String(option.value) })),
            placeholder: def.placeholder,
            min: def.min,
            max: def.max,
            maxLength: def.maxlength,
            autocomplete: def.autocomplete || 'off',
            disabled: Boolean(def.disabled),
            required: Boolean(def.required) && text,
            show: def.show,
            send: def.send !== false && !def.disabled,
            trim: type !== 'password' && text,
            empty: text ? { null: 'null', empty: 'empty' }[def.blank] || 'omit' : undefined,
        };
    });
}

// What a failed save of a form shows: the messages at their fields come from the API (err.details), and an expired session is reported by its own handler
function saving(onSubmit, { inDialog }) {
    return async (values, form) => {
        try {
            await onSubmit(values, form.getRawValues());
        } catch (err) {
            if (err?.status !== 401) throw err;
            if (inDialog) closeDialog();
        }
    };
}

// A form on the page. onSubmit(values, raw) saves; when it fails with details: { field: message }, the messages are shown at their fields.
// With `clear` the form is emptied when it succeeds. intro: a text above the fields.
export function inlineForm({ intro, fields, submitLabel = t('od.ui.save'), onSubmit, clear = false }) {
    const form = generateForm({
        fields: fieldsOf(fields),
        nested: true,
        submitText: submitLabel,
        onSubmit: async (values, handle) => {
            await saving(onSubmit, { inDialog: false })(values, handle);
            if (clear) handle.reset();
        },
    });
    form.element.classList.add('form', 'inline');
    if (intro) form.element.prepend(el('p', { class: 'hint', text: intro }));
    return form.element;
}

// A form in a dialog of Athena UI, with its own Save and Cancel; the dialog closes when it succeeds.
// onReady(form): the form of Athena UI once it is shown (fields, getRawValues, setValues), for what the fields can not do
export function formDialog({ title, intro, fields, submitLabel = t('od.ui.save'), onSubmit, onReady }) {
    showFormDialog({
        title,
        intro,
        fields: fieldsOf(fields),
        nested: true,
        submitText: submitLabel,
        // The stylesheet knows the forms of the manager by the class "form"
        onReady: (form) => {
            form.element.classList.add('form');
            onReady?.(form);
        },
        onSubmit: saving(onSubmit, { inDialog: true }),
    });
}

// Asks before something that can not be undone. The dialog stays open, with
// the failure in it, while onConfirm fails.
export function confirmDialog({ title, message, confirmLabel = t('od.ui.delete'), onConfirm }) {
    const error = attr(el('p', { class: 'form-error', role: 'alert' }), { hidden: true });
    return athenaDialog({
        title,
        content: [el('p', { text: message }), error],
        buttons: [
            // Cancel has the first focus: Enter on a just opened dialog must not delete anything
            { text: t('od.ui.cancel'), value: false, variant: 'secondary', autofocus: true },
            { text: confirmLabel, value: true, variant: 'danger' },
        ],
        beforeClose: async (value) => {
            if (value !== true) return true;
            error.hidden = true;
            try {
                await onConfirm();
                return true;
            } catch (err) {
                if (err?.status === 401) return true;
                error.textContent = errorText(err);
                error.hidden = false;
                return false;
            }
        },
    });
}

// A failure of the form itself, shown at the field: throw fieldError('name', 'message')
export function fieldError(name, message) {
    return Object.assign(new Error(t('od.ui.check-fields')), { details: { [name]: message } });
}

///--- Pieces of a page

export const PAGE_SIZE = 20;

export const link = (href, text) => el('a', { href, text });
export function breadcrumbs(...items) {
    const holder = document.createElement('div');
    generateBreadcrumbs({ parent: holder, items });
    return holder.firstElementChild;
}
export const head = (title, ...actions) => el('div', { class: 'toolbar page-head' }, el('h2', { text: title }), el('span', { class: 'spacer' }), actions);
export const options = (pairs) => pairs.map(([value, text]) => ({ value, text }));
export const fact = (term, value) => el('span', {}, el('span', { text: `${term}: ` }), value);

// A card with a list of facts, and actions (buttons, links) in its footer
export const facts = (rows) => el('dl', {}, rows.filter(Boolean).map(([term, value]) => [el('dt', { text: term }), el('dd', {}, value)]));

export function card(title, rows, ...actions) {
    const footer = actions.flat().filter(Boolean);
    return generateCard({ title, content: facts(rows), footer: footer.length ? footer : undefined }).element;
}

export function searchBox(placeholder, onSearch, value = '') {
    const search = attr(control({ inputType: 'search', class: 'input grow', value: value || undefined }), { placeholder, 'aria-label': placeholder });
    return on(search, 'input', debounce(() => onSearch(search.value.trim())));
}

export function filter(label, items, onChange, value = '') {
    const choice = select(items, value);
    on(choice, 'change', () => onChange(choice.value));
    return el('label', {}, label, choice);
}

export const activeFilter = (onChange) => filter(t('od.ui.state'), options([['', t('od.ui.all')], ['true', t('od.ui.active')], ['false', t('od.ui.inactive')]]), onChange);

// Loads a page of a list of the API into listEl: a table and its pager.
// state: { page, ... }; fetch(state) resolves to the list envelope; columns, empty and tableOptions ({ stackAt }) as for table()
export function listLoader(listEl, state, fetch, columns, empty, tableOptions) {
    const load = async () => {
        const result = await fetch(state);
        if (result.page > result.pages && result.pages > 0) {
            state.page = result.pages;
            return load();
        }
        fill(listEl,
            table(typeof columns === 'function' ? columns() : columns, result.items, typeof empty === 'function' ? empty() : empty, tableOptions),
            pager(result, (page) => {
                state.page = page;
                return load();
            })
        );
        return result;
    };
    return load;
}
