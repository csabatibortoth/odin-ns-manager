// Two-factor sign-in (AES-19): the second step of signing in, the card of the Account page (set up, switch off) and
// the reset of another user's by an admin. TOTP: the codes of an authenticator app; 10 recovery codes for when the
// phone is lost. The setup key is shown in this browser only: the QR code is drawn here, nothing is sent elsewhere.

import { showDialog, generateSecretRow } from '../vendor/athena-ui/athena-ui.js';
import { api, session } from './api.js';
import { el, button, badge, banner, notice, showError, formDialog, inlineForm, fieldError, formatDate, errorText, closeDialog, fill, attr, on } from './ui.js';
import { qrSvg } from './qr.js';

// What is typed in the one field of a code: six digits are a code of the app, anything else a recovery code
const factorOf = (text) => {
    const typed = String(text ?? '').replace(/\s/g, '');
    return /^\d{6}$/.test(typed) ? { code: typed } : { recoveryCode: String(text ?? '').trim() };
};

const ONE_SERVER = 'Two-factor sign-in protects your account on this server only: on another server (a secondary too) set it up there.';

// ---- the second step of signing in

// a link that does something here instead of going somewhere
const action = (text, run) => on(el('a', { href: '#/login', text, class: 'link-action' }), 'click', (event) => {
    event.preventDefault();
    run();
});

/**
 * Shown in place of the sign-in form after the right password: the code of the app, or a recovery code.
 * onDone(result) is called with the answer of the sign-in; onBack() goes back to the sign-in form.
 */
export function showSecondFactor(wrapperEl, challenge, { recoveryOnly, onDone, onBack }) {
    let useRecovery = Boolean(recoveryOnly);
    const boxEl = el('div', { class: 'login-page two-factor' });
    const render = () => {
        const formEl = inlineForm({
            fields: [
                useRecovery
                    ? { name: 'recoveryCode', label: 'Recovery code', required: true, maxlength: 20, autocomplete: 'off', hint: 'One of the codes you saved when you set it up, e.g. ABCD-EFGH-JKLM. Each works once.' }
                    : { name: 'code', label: 'Code of your authenticator app', required: true, maxlength: 8, autocomplete: 'one-time-code', inputmode: 'numeric', hint: 'The six digits it shows now.' },
            ],
            submitLabel: 'Sign in',
            onSubmit: async (values) => {
                let result;
                try {
                    result = await api('POST', '/auth/login/2fa', { body: { challenge, ...values, session: 'cookie' }, quiet: true });
                } catch (err) {
                    if (err.status === 401 && /expired/.test(err.message)) {
                        onBack('The sign-in has expired (5 minutes, or too many wrong codes): sign in again');
                        return;
                    }
                    if (err.status === 401) throw fieldError(useRecovery ? 'recoveryCode' : 'code', useRecovery ? 'This recovery code is not right, or used already' : 'The code is not right: check the time of your phone');
                    throw err;
                }
                onDone(result);
            },
        });
        fill(boxEl, 
            el('h2', { text: 'Two-factor sign-in' }),
            recoveryOnly
                ? banner('warn', 'Codes of the app can not be checked on this server now. Sign in with a recovery code, or ask an admin.')
                : el('p', { class: 'muted', text: useRecovery ? 'Lost your phone? A recovery code signs you in once.' : 'Open your authenticator app and type the code it shows for this server.' }),
            formEl,
            el('p', { class: 'muted' },
                recoveryOnly ? null : action(useRecovery ? 'Use the code of the app' : 'Use a recovery code', () => { useRecovery = !useRecovery; render(); }),
                recoveryOnly ? null : ' · ',
                action('Back to sign in', () => onBack()))
        );
        formEl.querySelector('input').setAttribute('aria-label', useRecovery ? 'Recovery code' : 'Code');
        formEl.querySelector('input').focus();
    };
    fill(wrapperEl, boxEl);
    render();
}

// ---- the recovery codes, once

function showRecoveryCodes(codes) {
    const holder = el('div');
    generateSecretRow({ parent: holder, label: 'Recovery codes', value: codes.join('\n') });
    showDialog({
        title: 'Your recovery codes',
        content: [
            el('p', { text: 'Save them now, somewhere else than your phone (printed, or in a password manager): they are shown only this once. Each signs you in once when your phone is not at hand.' }),
            el('ol', { class: 'recovery-codes' }, codes.map((code) => el('li', { text: code }))),
            holder,
        ],
        buttons: [{ text: 'I saved them', value: true, variant: 'primary', autofocus: true }],
    });
}

// ---- the setup

async function setUp(done) {
    formDialog({
        title: 'Set up two-factor sign-in',
        intro: `After your password you will be asked for a code of an authenticator app (any app for TOTP codes). ${ONE_SERVER}`,
        fields: [{ name: 'password', label: 'Your password', type: 'password', required: true, autocomplete: 'current-password' }],
        submitLabel: 'Next',
        onSubmit: async (values) => {
            let started;
            try {
                started = await api('POST', '/auth/2fa/enrol', { body: values });
            } catch (err) {
                if (err.status === 400 && /password/.test(err.message)) throw fieldError('password', 'The password is wrong');
                throw err;
            }
            setTimeout(() => showSetupKey(started, done));
        },
    });
}

function showSetupKey(started, done) {
    const errorEl = attr(el('p', { class: 'form-error', role: 'alert' }), { hidden: true });
    const formEl = inlineForm({
        fields: [{ name: 'code', label: 'The code the app shows now', required: true, maxlength: 8, autocomplete: 'one-time-code', inputmode: 'numeric' }],
        submitLabel: 'Switch on',
        onSubmit: async (values) => {
            let result;
            try {
                result = await api('POST', '/auth/2fa/enrol/confirm', { body: values });
            } catch (err) {
                if (err.status === 400) throw fieldError('code', 'The code is not right: check the time of your phone');
                if (err.status === 409) throw fieldError('code', 'The setup has expired: close this and start again');
                throw err;
            }
            closeDialog();
            session.user = { ...session.user, twoFactor: true, twoFactorSetupRequired: false };
            await done(true);
            setTimeout(() => showRecoveryCodes(result.recoveryCodes));
        },
    });
    showDialog({
        title: 'Scan the code with your app',
        content: [
            el('div', { class: 'qr-holder' }, qrSvg(started.uri, { label: 'QR code of the setup key' })),
            el('p', { class: 'muted' }, 'Or type this key into the app: ', el('code', { class: 'setup-key', text: started.key })),
            el('p', { class: 'hint', text: 'Then type the code it shows, to prove it works. Until then nothing changes.' }),
            formEl,
            errorEl,
        ],
        buttons: [{ text: 'Cancel', value: false, variant: 'secondary' }],
    });
    formEl.querySelector('input').focus();
}

// ---- the card of the Account page

/** onSessionChange: called after the setup or the switching off (the session was issued again). */
export function twoFactorSection({ onSessionChange = () => {} } = {}) {
    const sectionEl = el('section', { class: 'card two-factor-card' });
    const load = async () => {
        const status = await api('GET', '/auth/2fa');
        const clock = el('p', { class: 'muted', text: `The codes depend on the time. This server's clock: ${formatDate(status.serverTime)}.` });
        const body = [];
        if (status.enabled) {
            body.push(
                el('p', {}, badge('On', 'ok'), ` since ${formatDate(status.enabledAt)}. `, status.recoveryCodesLeft <= 3 ? badge(`${status.recoveryCodesLeft} recovery code${status.recoveryCodesLeft === 1 ? '' : 's'} left`, 'warn') : `${status.recoveryCodesLeft} recovery codes left.`),
                el('div', { class: 'actions' }, button('Switch off', () => switchOff(load), 'danger'))
            );
        } else if (!status.available) {
            body.push(el('p', { class: 'muted', text: 'Not available on this server: the admin of the server sets the key (FREYA_TOTP_KEY in the environment).' }));
        } else {
            if (status.required) body.push(banner('warn', 'Admins of this server must use two-factor sign-in: set it up to go on.'));
            body.push(
                el('p', { text: 'Off. With it, a stolen password alone does not get anybody into your account.' }),
                el('div', { class: 'actions' }, button('Set up two-factor sign-in', () => setUp(async () => { await load(); onSessionChange(); }), 'primary'))
            );
        }
        fill(sectionEl, el('h3', { text: 'Two-factor sign-in' }), el('p', { class: 'hint', text: ONE_SERVER }), body, clock);
    };
    const switchOff = (reload) => formDialog({
        title: 'Switch off two-factor sign-in?',
        intro: 'Your password alone will sign you in again. Every other session of yours ends.',
        fields: [
            { name: 'password', label: 'Your password', type: 'password', required: true, autocomplete: 'current-password' },
            { name: 'proof', label: 'A code of the app, or a recovery code', required: true, maxlength: 20, autocomplete: 'one-time-code', send: false },
        ],
        submitLabel: 'Switch off',
        onSubmit: async (values, raw) => {
            try {
                await api('POST', '/auth/2fa/disable', { body: { password: values.password, ...factorOf(raw.proof) } });
            } catch (err) {
                if (err.status === 400 && /password/.test(err.message)) throw fieldError('password', 'The password is wrong');
                if (err.status === 400) throw fieldError('proof', 'The code is not right');
                throw err;
            }
            session.user = { ...session.user, twoFactor: false };
            notice('ok', 'Two-factor sign-in is off');
            await reload();
            onSessionChange();
        },
    });
    load().catch(showError);
    return sectionEl;
}

// ---- the reset by an admin (Users page)

/**
 * Switches off another user's two-factor sign-in (they lost the phone and the codes). Their sessions end; their API
 * tokens stay valid (decided, AES-20): the dialog says so, counts them and offers to revoke them too (Gordon, r6).
 */
export async function resetTwoFactorDialog(user, done) {
    const { items } = await api('GET', `/users/${user.id}/tokens`);
    const active = items.filter((token) => token.state === 'active').length;
    const errorEl = attr(el('p', { class: 'form-error', role: 'alert' }), { hidden: true });
    const reset = async (revokeTokens) => {
        errorEl.hidden = true;
        try {
            await api('POST', `/users/${user.id}/2fa/reset`);
            if (revokeTokens) await api('POST', `/users/${user.id}/tokens/revoke-all`);
            notice('ok', revokeTokens ? `Two-factor sign-in of ${user.username} is reset and their API tokens are revoked` : `Two-factor sign-in of ${user.username} is reset`);
            await done();
            return true;
        } catch (err) {
            errorEl.textContent = errorText(err);
                errorEl.hidden = false;
            return false;
        }
    };
    showDialog({
        title: `Reset the two-factor sign-in of ${user.username}?`,
        content: [
            el('p', { text: `It is switched off: ${user.username} signs in with the password alone and can set it up again. Every session of theirs ends.` }),
            (active
                ? banner('warn', `Their ${active} active API token${active === 1 ? '' : 's'} stay${active === 1 ? 's' : ''} valid. If the account may be in other hands, revoke ${active === 1 ? 'it' : 'them'} too.`)
                : el('p', { class: 'muted', text: 'They have no active API token.' })),
            errorEl,
        ],
        buttons: [
            { text: 'Cancel', value: false, variant: 'secondary', autofocus: true },
            ...(active ? [{ text: 'Reset and revoke the tokens', value: 'both', variant: 'danger' }] : []),
            { text: 'Reset', value: 'reset', variant: active ? 'secondary' : 'danger' },
        ],
        beforeClose: async (value) => (value === 'both' || value === 'reset' ? reset(value === 'both') : true),
    });
}
