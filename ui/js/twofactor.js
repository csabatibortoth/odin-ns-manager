// Two-factor sign-in (AES-19): the second step of signing in, the card of the Account page (set up, switch off) and
// the reset of another user's by an admin. TOTP: the codes of an authenticator app; 10 recovery codes for when the
// phone is lost. The setup key is shown in this browser only: the QR code is drawn here, nothing is sent elsewhere.

import { showDialog, generateSecretRow } from '../vendor/athena-ui/athena-ui.js';
import { api, session } from './api.js';
import { el, button, badge, banner, notice, showError, formDialog, inlineForm, fieldError, formatDate, errorText, closeDialog, fill, attr, on } from './ui.js';
import { qrSvg } from './qr.js';
import { t } from './i18n.js';

// What is typed in the one field of a code: six digits are a code of the app, anything else a recovery code
const factorOf = (text) => {
    const typed = String(text ?? '').replace(/\s/g, '');
    return /^\d{6}$/.test(typed) ? { code: typed } : { recoveryCode: String(text ?? '').trim() };
};

const oneServer = () => t('od.tfa.one-server');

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
                    ? { name: 'recoveryCode', label: t('od.tfa.recovery'), required: true, maxlength: 20, autocomplete: 'off', hint: t('od.tfa.recovery-hint') }
                    : { name: 'code', label: t('od.tfa.app-code'), required: true, maxlength: 8, autocomplete: 'one-time-code', inputmode: 'numeric', hint: t('od.tfa.digits') },
            ],
            submitLabel: t('od.signin.title'),
            onSubmit: async (values) => {
                let result;
                try {
                    result = await api('POST', '/auth/login/2fa', { body: { challenge, ...values, session: 'cookie' }, quiet: true });
                } catch (err) {
                    if (err.status === 401 && /expired/.test(err.message)) {
                        onBack(t('od.tfa.expired'));
                        return;
                    }
                    if (err.status === 401) throw fieldError(useRecovery ? 'recoveryCode' : 'code', useRecovery ? t('od.tfa.used') : t('od.tfa.wrong-time'));
                    throw err;
                }
                onDone(result);
            },
        });
        fill(boxEl, 
            el('h2', { text: t('od.tfa.title') }),
            recoveryOnly
                ? banner('warn', t('od.tfa.no-app'))
                : el('p', { class: 'muted', text: useRecovery ? t('od.tfa.lost') : t('od.tfa.open-app') }),
            formEl,
            el('p', { class: 'muted' },
                recoveryOnly ? null : action(useRecovery ? t('od.tfa.use-app') : t('od.tfa.use-recovery'), () => { useRecovery = !useRecovery; render(); }),
                recoveryOnly ? null : ' · ',
                action(t('od.signin.back'), () => onBack()))
        );
        formEl.querySelector('input').setAttribute('aria-label', useRecovery ? t('od.tfa.recovery') : t('od.tfa.code'));
        formEl.querySelector('input').focus();
    };
    fill(wrapperEl, boxEl);
    render();
}

// ---- the recovery codes, once

function showRecoveryCodes(codes) {
    const holder = el('div');
    generateSecretRow({ parent: holder, label: t('od.tfa.codes'), value: codes.join('\n') });
    showDialog({
        title: t('od.tfa.your-codes'),
        content: [
            el('p', { text: t('od.tfa.save-them') }),
            el('ol', { class: 'recovery-codes' }, codes.map((code) => el('li', { text: code }))),
            holder,
        ],
        buttons: [{ text: t('od.tfa.saved'), value: true, variant: 'primary', autofocus: true }],
    });
}

// ---- the setup

async function setUp(done) {
    formDialog({
        title: t('od.tfa.setup'),
        intro: t('od.tfa.intro', { note: oneServer() }),
        fields: [{ name: 'password', label: t('od.tfa.your-password'), type: 'password', required: true, autocomplete: 'current-password' }],
        submitLabel: t('od.svc.next-run'),
        onSubmit: async (values) => {
            let started;
            try {
                started = await api('POST', '/auth/2fa/enrol', { body: values });
            } catch (err) {
                if (err.status === 400 && /password/.test(err.message)) throw fieldError('password', t('od.tfa.pw-wrong'));
                throw err;
            }
            setTimeout(() => showSetupKey(started, done));
        },
    });
}

function showSetupKey(started, done) {
    const errorEl = attr(el('p', { class: 'form-error', role: 'alert' }), { hidden: true });
    const formEl = inlineForm({
        fields: [{ name: 'code', label: t('od.tfa.code-now'), required: true, maxlength: 8, autocomplete: 'one-time-code', inputmode: 'numeric' }],
        submitLabel: t('od.block.switch-on'),
        onSubmit: async (values) => {
            let result;
            try {
                result = await api('POST', '/auth/2fa/enrol/confirm', { body: values });
            } catch (err) {
                if (err.status === 400) throw fieldError('code', t('od.tfa.wrong-time'));
                if (err.status === 409) throw fieldError('code', t('od.tfa.setup-expired'));
                throw err;
            }
            closeDialog();
            session.user = { ...session.user, twoFactor: true, twoFactorSetupRequired: false };
            await done(true);
            setTimeout(() => showRecoveryCodes(result.recoveryCodes));
        },
    });
    showDialog({
        title: t('od.tfa.scan'),
        content: [
            el('div', { class: 'qr-holder' }, qrSvg(started.uri, { label: t('od.tfa.qr') })),
            el('p', { class: 'muted' }, t('od.tfa.or-type'), el('code', { class: 'setup-key', text: started.key })),
            el('p', { class: 'hint', text: t('od.tfa.prove') }),
            formEl,
            errorEl,
        ],
        buttons: [{ text: t('od.ui.cancel'), value: false, variant: 'secondary' }],
    });
    formEl.querySelector('input').focus();
}

// ---- the card of the Account page

/** onSessionChange: called after the setup or the switching off (the session was issued again). */
export function twoFactorSection({ onSessionChange = () => {} } = {}) {
    const sectionEl = el('section', { class: 'card two-factor-card' });
    const load = async () => {
        const status = await api('GET', '/auth/2fa');
        const clock = el('p', { class: 'muted', text: t('od.tfa.clock', { time: formatDate(status.serverTime) }) });
        const body = [];
        if (status.enabled) {
            body.push(
                el('p', {}, badge(t('od.dash.on'), 'ok'), t('od.tfa.since', { date: formatDate(status.enabledAt) }), status.recoveryCodesLeft <= 3 ? badge(t('od.tfa.left', { count: status.recoveryCodesLeft }), 'warn') : t('od.tfa.left-text', { count: status.recoveryCodesLeft })),
                el('div', { class: 'actions' }, button(t('od.block.switch-off'), () => switchOff(load), 'danger'))
            );
        } else if (!status.available) {
            body.push(el('p', { class: 'muted', text: t('od.tfa.unavailable') }));
        } else {
            if (status.required) body.push(banner('warn', t('od.signin.two-factor-required')));
            body.push(
                el('p', { text: t('od.tfa.off-about') }),
                el('div', { class: 'actions' }, button(t('od.tfa.setup'), () => setUp(async () => { await load(); onSessionChange(); }), 'primary'))
            );
        }
        fill(sectionEl, el('h3', { text: t('od.tfa.title') }), el('p', { class: 'hint', text: oneServer() }), body, clock);
    };
    const switchOff = (reload) => formDialog({
        title: t('od.tfa.off-title'),
        intro: t('od.tfa.off-intro'),
        fields: [
            { name: 'password', label: t('od.tfa.your-password'), type: 'password', required: true, autocomplete: 'current-password' },
            { name: 'proof', label: t('od.tfa.proof'), required: true, maxlength: 20, autocomplete: 'one-time-code', send: false },
        ],
        submitLabel: t('od.block.switch-off'),
        onSubmit: async (values, raw) => {
            try {
                await api('POST', '/auth/2fa/disable', { body: { password: values.password, ...factorOf(raw.proof) } });
            } catch (err) {
                if (err.status === 400 && /password/.test(err.message)) throw fieldError('password', t('od.tfa.pw-wrong'));
                if (err.status === 400) throw fieldError('proof', t('od.tfa.code-wrong'));
                throw err;
            }
            session.user = { ...session.user, twoFactor: false };
            notice('ok', t('od.tfa.is-off'));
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
            notice('ok', revokeTokens ? t('od.tfa.reset-revoked', { user: user.username }) : t('od.tfa.reset-done', { user: user.username }));
            await done();
            return true;
        } catch (err) {
            errorEl.textContent = errorText(err);
                errorEl.hidden = false;
            return false;
        }
    };
    showDialog({
        title: t('od.tfa.reset-title', { user: user.username }),
        content: [
            el('p', { text: t('od.tfa.reset-about', { user: user.username }) }),
            (active
                ? banner('warn', t('od.tfa.stay', { count: active }))
                : el('p', { class: 'muted', text: t('od.tfa.no-token') })),
            errorEl,
        ],
        buttons: [
            { text: t('od.ui.cancel'), value: false, variant: 'secondary', autofocus: true },
            ...(active ? [{ text: t('od.tfa.reset-revoke'), value: 'both', variant: 'danger' }] : []),
            { text: t('od.tfa.reset'), value: 'reset', variant: active ? 'secondary' : 'danger' },
        ],
        beforeClose: async (value) => (value === 'both' || value === 'reset' ? reset(value === 'both') : true),
    });
}
