// The user interface of Odin NS Manager. Athena UI generates the page (header
// with the menu, content, footer), the login form, the notices and the
// dialogs, and routes the pages; the pages are in pages.js, blocking.js,
// monitoring.js and service.js.
//
// The menu is the menu of Athena UI (generateMenu) with its groups: a bar in the
// header with a dropdown for every group, and on a tablet or a phone a bar of
// tabs at the bottom of the screen, where a group opens as a sheet. See "Menu" in theme.css.

import {
    init, clearWrapper, clearHeaderMenu, generateHeaderMenu, generateLoginForm, generateDropdown, createRouter,
} from '../vendor/athena-ui/athena-ui.js';
import { api, session, events, onSessionEnd, mustSetUpTwoFactor, isAdmin, canMonitor, canAudit, canReadGlobal } from './api.js';
import { el, notice, clearNotices, closeDialog, errorText, showError, append, fill, attr } from './ui.js';
import { showSecondFactor } from './twofactor.js';
import * as pages from './pages.js';
import { blocking } from './blocking.js';
import { queries, clients } from './monitoring.js';
import { backup, certificate, sync, plugins } from './service.js';
import { audit } from './audit.js';
import { health } from './health.js';
import * as ui from './ui.js';
import { icon } from './icons.js';
import { t, useLanguage, chooseLanguage, language, LANGUAGES } from './i18n.js';
import { THEMES, MODES, appearance, setTheme, setMode, onAppearanceChange, refresh as refreshTheme } from './theme.js';

// The pages of the menu, in its groups. admin: only for admins; monitor: only
// for the roles of the monitoring; own: only when users sign in; when: any other condition
const MENU = [
    { label: 'Dashboard', route: 'dashboard', render: pages.dashboard },
    { group: 'DNS', label: 'Zones', route: 'zones', render: pages.zones },
    { group: 'DNS', label: 'Records', route: 'records', render: pages.records, when: canReadGlobal },
    { group: 'DNS', label: 'Blocking', route: 'blocking', render: blocking, when: canReadGlobal },
    { group: 'DNS', label: 'Lookup', route: 'lookup', render: pages.lookup },
    { group: 'Monitoring', label: 'Queries', route: 'queries', render: queries, monitor: true },
    { group: 'Monitoring', label: 'Clients', route: 'clients', render: clients, monitor: true },
    { group: 'Monitoring', label: 'Health checks', route: 'health-checks', render: health, admin: true },
    { group: 'Service', label: 'Users', route: 'users', render: pages.users, admin: true },
    { group: 'Service', label: 'Logs', route: 'logs', render: pages.logs, admin: true },
    { group: 'Service', label: 'Audit', route: 'audit', render: audit, when: canAudit },
    { group: 'Service', label: 'Backup', route: 'backup', render: backup, admin: true },
    { group: 'Service', label: 'Certificate', route: 'certificate', render: certificate, admin: true },
    { group: 'Service', label: 'Synchronization', route: 'sync', render: sync, admin: true },
    { group: 'Service', label: 'Plugins', route: 'plugins', render: plugins, admin: true },
    { group: 'Service', label: 'Settings', route: 'settings', render: pages.settings, admin: true },
    { group: 'Service', label: 'API docs', action: () => window.open('/api/docs/', '_blank', 'noopener'), when: () => session.info?.docsEnabled !== false },
    { group: 'You', label: 'Account', route: 'account', render: pages.account, own: true },
    { group: 'You', label: 'Sign out', action: signOut, own: true },
];

// The pages of the plugins that are running, for the user that is signed in; they stand before the account
let pluginItems = [];
const menuList = () => {
    const at = MENU.findIndex((item) => item.group === 'You');
    return [...MENU.slice(0, at), ...pluginItems, ...MENU.slice(at)];
};

async function loadPlugins() {
    try {
        const entries = session.user && !mustSetUpTwoFactor() ? await api('GET', '/service/plugins/menu', { quiet: true }) : [];
        pluginItems = entries.map((entry) => ({ group: entry.group, label: entry.label, route: 'plugin', arg: entry.plugin, script: entry.script, render: pluginPage }));
    } catch {
        pluginItems = [];
    }
}

// The page of a plugin is a module of its own: export async function render(pageEl, ui)
async function pluginPage(pageEl, name) {
    const item = pluginItems.find((candidate) => candidate.arg === name);
    const module = await import(`/plugins/${encodeURIComponent(name)}/${item.script}`);
    await module.render(pageEl, { api, session, ui });
}

const GROUP_ICONS = { DNS: 'dns', Monitoring: 'monitoring', Service: 'service', You: 'user' };
const slug = (text) => text.toLowerCase().replace(/\W+/g, '-');
// The label of the menu in the language; the label of a plugin is its own. The English one stays the identity of the item.
const labelOf = (item) => (item.arg ? item.label : t(`od.menu.${slug(item.label)}`));
const itemId = (item) => `menu-${item.arg ? `${item.route}-${item.arg}` : item.route || slug(item.label)}`;
const groupId = (group) => `menu-group-${slug(group)}`;
const allowed = (item) =>
    Boolean(session.user) && (!mustSetUpTwoFactor() || item.route === 'account' || item.label === 'Sign out') && (!item.admin || isAdmin()) && (!item.monitor || canMonitor()) && (!item.own || Boolean(session.user.id)) && (!item.when || item.when());
const who = () => (session.user ? session.user.displayName || session.user.username : '');
const hrefOf = (item) => (item.arg ? `#/${item.route}/${encodeURIComponent(item.arg)}` : `#/${item.route}`);

// The page and its argument from the address: #/zones/abc -> ['zones', 'abc']
function currentPath() {
    const [, page = '', argument = ''] = location.hash.match(/^#\/([^/]*)\/?(.*)$/) || [];
    let decoded = argument;
    try {
        decoded = decodeURIComponent(argument);
    } catch {
        // Not valid: the page will not be found
    }
    return [page, decoded];
}

///--- Menu

let menu = null;

// The Bridge theme has the menu in a rail at the side (below 1000 pixels it is the bar of tabs, as everywhere)
const orientationOf = (theme) => (theme === 'bridge' ? 'vertical' : 'horizontal');

// A page of the menu is a link; an action (sign out, the API docs) is a button
const entryOf = (item) => ({ id: itemId(item), label: labelOf(item), ...(item.action ? {} : { href: hrefOf(item) }) });

// The items of the menu: the pages without a group stand by themselves, every
// group is an item with its pages as its children; the last group is the signed-in user, who is named by the name
function menuModel() {
    const model = [];
    for (const item of menuList().filter(allowed)) {
        if (!item.group) {
            model.push({ ...entryOf(item), icon: icon('dashboard') });
            continue;
        }
        const id = groupId(item.group);
        let entry = model.find((candidate) => candidate.id === id);
        if (!entry) {
            const you = item.group === 'You';
            entry = { id, label: you ? who() : t(`od.menu.${slug(item.group)}`), children: [], ...(you ? { avatar: { name: who() }, align: 'end' } : { icon: icon(GROUP_ICONS[item.group] || 'more') }) };
            model.push(entry);
        }
        entry.children.push(entryOf(item));
    }
    return model;
}

function buildMenu() {
    menu?.destroy();
    menu = null;
    clearHeaderMenu();
    if (session.user) {
        menu = generateHeaderMenu({
            items: menuModel(),
            label: t('od.shell.menu'),
            // A bar in the header on a wide screen (1000 pixels and more), tabs at the bottom of the screen below that
            layout: 'responsive',
            breakpoint: 999,
            orientation: orientationOf(appearance().theme),
            followHash: true,
            // A page opens by its link (the router listens to the address); an action is run
            onNavigate: (entry) => menuList().find((candidate) => itemId(candidate) === entry.id)?.action?.(),
        });
    }
    document.body.classList.toggle('signed-in', Boolean(session.user));
    showFooter();
}

///--- Look: the theme and the mode, chosen in the menu at the right of the header

function addAppearanceMenu() {
    const toolsEl = el('div', { id: 'header_tools' });
    document.querySelector('#header').append(toolsEl);

    const themes = () => THEMES.map((theme) => ({ ...theme, name: t(`od.theme.${theme.id}`), description: t(`od.theme.${theme.id}-about`) }));
    const modes = () => MODES.map((mode) => ({ ...mode, name: t(`od.mode.${mode.id}`) }));
    const choose = (items, set) => items.map((item) => ({ label: item.name, onclick: () => set(item.id) }));
    const dropdown = generateDropdown({
        parent: toolsEl,
        align: 'right',
        label: '',
        items: [...choose(themes(), setTheme), { divider: true }, ...choose(modes(), setMode)],
    });

    // An icon button, and the names of the two parts of the menu
    const toggle = dropdown.element.querySelector('.dropdown-toggle');
    toggle.replaceChildren(icon('appearance'));
    toggle.setAttribute('aria-label', t('od.shell.look'));
    toggle.title = t('od.shell.look');

    const menu = dropdown.element.querySelector('.dropdown-menu');
    const entries = [...menu.querySelectorAll('.dropdown-item')];
    const heading = (text) => el('div', { class: 'dropdown-heading', role: 'presentation', text });
    entries[0].before(heading(t('od.shell.theme')));
    menu.querySelector('.dropdown-divider').replaceWith(heading(t('od.shell.mode')));
    entries.forEach((entry, index) => {
        entry.dataset.choice = index < THEMES.length ? THEMES[index].id : MODES[index - THEMES.length].id;
        if (index < THEMES.length) entry.title = t(`od.theme.${THEMES[index].id}-about`);
    });

    // The language: a select, as there are many. Its clicks and keys are its own, not those of the menu.
    const picker = ui.select(Object.entries(LANGUAGES).map(([value, text]) => ({ value, text })), language(), { 'aria-label': t('od.shell.language') });
    picker.addEventListener('change', () => chooseLanguage(picker.value));
    for (const type of ['click', 'keydown']) picker.addEventListener(type, (event) => event.stopPropagation());
    menu.append(heading(t('od.shell.language')), el('div', { class: 'dropdown-language' }, picker));

    // What is chosen is ticked. The ids of the themes and of the modes differ.
    onAppearanceChange(({ theme, mode }) => {
        for (const entry of entries) {
            if (entry.dataset.choice === theme || entry.dataset.choice === mode) entry.setAttribute('aria-current', 'true');
            else entry.removeAttribute('aria-current');
        }
    });
}

// The footer of Athena UI: the name of the server, its version and its build.
// Written again with the menu, as the name can be changed in the settings.
function footerText() {
    const info = session.info;
    const names = [info?.name, info?.company].filter(Boolean).join(' · ') || 'Odin NS Manager';
    return [names, info?.version ? `v${info.version}` : null, pages.buildText(info?.build)].filter(Boolean).join(' · ');
}

function showFooter() {
    const build = session.info?.build;
    const note = document.querySelector('#copyright_text');
    if (!note) return;
    note.textContent = footerText();
    attr(note, { title: build?.date ? t('od.shell.built', { date: new Date(build.date).toLocaleString(language()) }) : null });
}

///--- Pages

// Shows the page of the address again
const reroute = () => router.navigate(location.hash.replace(/^#/, '') || '/');

// The addresses of the pages before 2.3.0
const MOVED = { blocklists: 'blocking' };

let renders = 0;
// A page the account may not open was asked for: the Dashboard says so once it is shown (AES-118)
let refused = false;

// Before every page: who is allowed to see it. Returns false when something
// else is shown instead, or the address to go to.
function guard({ params }) {
    closeDialog();
    // Errors stay until they are dismissed; the other notices belong to the page that is left
    document.querySelectorAll('.toast:not(.alert-error)').forEach((toast) => toast.remove());
    const { page, id } = params;

    if (!session.user) {
        if (page === 'forgot' && session.info?.passwordReset) showForgot();
        else if (page === 'reset' && id) showReset(id);
        else showLogin();
        return false;
    }
    if (mustSetUpTwoFactor() && page !== 'account') return '/account';
    if (MOVED[page]) return `/${MOVED[page]}`;
    if (!menuList().some((candidate) => candidate.route === page && (!candidate.arg || candidate.arg === id) && allowed(candidate))) {
        // A page of the menu that this account may not open (not an unknown address): say why the Dashboard is shown
        if (page !== 'dashboard' && MENU.some((candidate) => candidate.route === page)) refused = true;
        return '/dashboard';
    }
    return undefined;
}

async function showPage({ params }) {
    const item = menuList().find((candidate) => candidate.route === params.page && (!candidate.arg || candidate.arg === params.id));
    window.scrollTo(0, 0);
    document.documentElement.dataset.page = item.route; // the Norse theme has an emblem for every page
    document.title = `${labelOf(item)} · ${session.info?.name || 'Odin NS Manager'}`;

    const render = ++renders;
    const wasRefused = refused;
    refused = false;
    const pageEl = el('div', { class: 'page' });
    document.querySelector('#wrapper').append(pageEl);
    try {
        await item.render(pageEl, params.id || '');
        // Only on the page that was asked for: a Dashboard left before it loaded does not leave its notice on the next page
        if (wasRefused && render === renders) notice('info', t('od.ui.no-access'));
    } catch (err) {
        // A page that was left in the meantime does not report its failure
        if (render === renders && err?.status !== 401) append(pageEl, el('p', { class: 'empty', text: errorText(err) }));
    }
}

const router = createRouter({
    routes: { '/:page': showPage, '/:page/:id': showPage },
    notFound: () => router.navigate('/dashboard', { replace: true }),
    beforeEach: guard,
});

///--- Signing in and out

function showLogin() {
    clearWrapper();
    generateLoginForm();

    const formEl = document.querySelector('#loginForm');
    const box = el('div', { class: 'login-page' });
    formEl.replaceWith(box);
    box.append(formEl);
    formEl.before(
        el('h2', { text: t('od.signin.title') }),
        el('p', { class: 'muted', text: t('od.signin.to', { name: session.info?.name || 'Odin NS Manager' }) })
    );
    attr(document.querySelector('#loginForm-password-control'), { autocomplete: 'current-password', 'aria-label': t('od.signin.password') });
    attr(document.querySelector('#loginForm-username-control'), { autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', 'aria-label': t('od.signin.username') }).focus();
    formEl.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' && event.target.matches('input')) document.querySelector('#loginForm-submit-login').click();
    });
    if (session.info?.passwordReset) formEl.after(el('p', { class: 'muted' }, ui.link('#/forgot', t('od.signin.forgot'))));
}

// A page of the lost password mails: it stands where the login form does
function showAccountPage(title, text, ...body) {
    clearWrapper();
    document.querySelector('#wrapper').append(
        el('div', { class: 'login-page' }, el('h2', { text: title }), text ? el('p', { class: 'muted', text }) : null, body, el('p', { class: 'muted' }, ui.link('#/login', t('od.signin.back'))))
    );
}

function showForgot() {
    const doneEl = el('div', { 'aria-live': 'polite' });
    const formEl = ui.inlineForm({
        fields: [{ name: 'email', label: t('od.reset.email'), type: 'email', required: true, autocomplete: 'email' }],
        submitLabel: t('od.reset.send'),
        onSubmit: async (values) => {
            await api('POST', '/service/password-reset/request', { body: values, quiet: true });
            fill(doneEl, ui.banner('info', t('od.reset.sent')));
        },
    });
    showAccountPage(t('od.reset.lost'), t('od.reset.lost-about'), formEl, doneEl);
    formEl.querySelector('input').focus();
}

async function showReset(token) {
    let valid = false;
    try {
        valid = (await api('POST', '/service/password-reset/check', { body: { token }, quiet: true })).valid;
    } catch (err) {
        ui.notice('error', errorText(err));
    }
    if (!valid) {
        showAccountPage(t('od.reset.choose'), t('od.reset.invalid'), el('p', {}, ui.link('#/forgot', t('od.reset.lost'))));
        return;
    }
    const formEl = ui.inlineForm({
        fields: [
            { name: 'password', label: t('od.reset.new'), type: 'password', required: true, autocomplete: 'new-password', hint: t('od.reset.hint') },
            { name: 'repeat', label: t('od.reset.again'), type: 'password', required: true, autocomplete: 'new-password', send: false },
        ],
        submitLabel: t('od.reset.change'),
        onSubmit: async (values, raw) => {
            if (raw.password !== raw.repeat) throw ui.fieldError('repeat', t('od.reset.mismatch'));
            await api('POST', '/service/password-reset/confirm', { body: { ...values, token }, quiet: true });
            history.replaceState(null, '', '#/login');
            reroute();
            ui.notice('ok', t('od.reset.done'));
        },
    });
    showAccountPage(t('od.reset.choose'), null, formEl);
    formEl.querySelector('input').focus();
}

// Called by Athena UI with what is typed in its login form
async function login({ username, password }) {
    const submitEl = document.querySelector('#loginForm-submit-login');
    if (!username?.trim() || !password) {
        notice('error', t('od.signin.empty'));
        return;
    }
    submitEl.disabled = true;
    try {
        // session "cookie": the server sets an HttpOnly cookie and sends no token (AES-17)
        const result = await api('POST', '/auth/login', { body: { username: username.trim(), password, session: 'cookie' }, quiet: true });
        if (result.twoFactor) {
            // the password was right; the second factor decides (AES-19)
            clearNotices();
            clearWrapper();
            showSecondFactor(document.querySelector('#wrapper'), result.challenge, {
                recoveryOnly: result.recoveryOnly,
                onDone: (done) => finishSignIn(done).catch(showError),
                onBack: (message) => {
                    showLogin();
                    if (message) notice('error', message);
                },
            });
            return;
        }
        await finishSignIn(result);
    } catch (err) {
        notice('error', err.status === 401 ? t('od.signin.wrong') : errorText(err));
        const password = document.querySelector('#loginForm-password-control');
        password.value = '';
        password.focus();
    } finally {
        submitEl.disabled = false;
    }
}

// After the password (and the second factor): the session is there
async function finishSignIn(result) {
    session.user = { ...result.user, twoFactorSetupRequired: Boolean(result.twoFactorSetupRequired) };
    clearNotices();
    await loadPlugins();
    buildMenu();
    if (mustSetUpTwoFactor()) history.replaceState(null, '', '#/account');
    reroute(); // the page that was asked for before signing in
    if (mustSetUpTwoFactor()) notice('info', t('od.signin.two-factor-required'));
    if (result.recoveryCodesLeft !== undefined) {
        notice(result.recoveryCodesLeft <= 3 ? 'error' : 'info', t('od.signin.recovery-used', { left: result.recoveryCodesLeft }));
    }
}

// The setup of two-factor sign-in is done: a limited session is a full one now (the server issued it again)
async function setupDone() {
    if (!session.user) return;
    session.user = await api('GET', '/auth/me', { quiet: true });
    await loadPlugins();
    buildMenu();
}

// The user is signed out, by themselves or by the server
function signedOut(message, kind = 'ok') {
    session.user = null;
    buildMenu();
    if (location.hash !== '#/login') history.replaceState(null, '', '#/login');
    reroute();
    if (message) notice(kind, message);
}

async function signOut() {
    try {
        await api('POST', '/auth/logout', { quiet: true });
    } catch {
        // Signed out here in any case
    }
    signedOut(t('od.signin.signed-out'));
}

///--- Start

async function start() {
    try {
        session.info = await api('GET', '/service/info', { quiet: true });
    } catch {
        session.info = null;
    }
    // signed in already (the cookie of this browser), or signing in is switched off: who am I
    try {
        session.user = await api('GET', '/auth/me', { quiet: true });
    } catch {
        session.user = null;
    }

    await init({
        theme: { href: 'css/theme.css' },
        config: {
            header_title_text: 'Odin NS Manager',
            header_img_url: 'img/logo.svg',
            // The footer is written by showFooter, with the build next to the version
            copyright: 'Odin NS Manager',
            version: session.info?.version || '–',
            bordered: false,
            login_enabled: true,
        },
        // The menu is made after the page, by buildMenu: it depends on who is signed in
        menuItems: { headerMenu: [], footerMenu: [] },
        login,
    });

    // after init(), which sets the language of Athena UI
    await useLanguage();
    document.querySelector('#wrapper').before(el('div', { id: 'notices', 'aria-live': 'polite' }));
    addAppearanceMenu();
    onAppearanceChange(({ theme }) => menu?.update({ orientation: orientationOf(theme) }));
    refreshTheme(); // the stylesheet is loaded now: the bar of the browser takes its color
    events.userChanged = buildMenu;
    events.setupDone = setupDone;
    events.signedOut = signedOut;
    onSessionEnd(() => {
        if (session.user) signedOut(t('od.signin.ended'), 'info');
    });

    await loadPlugins();
    buildMenu();
    router.start();
    if (!session.info) notice('error', t('od.shell.unreachable'));
}

start();
