// The values of the mail builders (AES-41): what a form can show of an SPF, DMARC or DKIM value, and the value built
// from the form. No imports: the browser uses it, and the unit tests load it as it is.
//
// SPF is evaluated in order, and the first mechanism that matches decides (RFC 7208 4.6.2). The form keeps the
// mechanisms that pass (no qualifier, or +) and puts them before the policy for every other server (all): their
// order among themselves does not change what the record allows. A value with anything else (a mechanism with -, ~
// or ?, a redirect=, all that is not last) is not taken apart: the form starts afresh and replaces it only when that
// is asked for in so many words.

const words = (text) => String(text ?? '').split(/[\s,;]+/).map((word) => word.trim()).filter(Boolean);
const MODIFIER = /^[A-Za-z][A-Za-z0-9_.-]*=/;
const MECHANISM = /^([+?~-]?)([A-Za-z0-9]+)(.*)$/;
export const SPF_ALL = ['-all', '~all', '?all'];

/**
 * The form of an SPF value: { replace, mx, a, ips, includes, all, others }. replace: the value can not be shown by
 * the form without changing what it allows; the form then starts afresh (and the builder asks before it replaces).
 * A value without all says "neutral" for every other server, which is ?all.
 */
export function spfForm(value) {
    const text = String(value ?? '').trim();
    const fresh = { replace: false, mx: true, a: false, ips: [], includes: [], all: '-all', others: [] };
    if (!/^v=spf1(\s|$)/i.test(text)) return fresh;
    const terms = text.split(/\s+/).slice(1);
    const mechanisms = terms.filter((term) => !MODIFIER.test(term));
    const allAt = mechanisms.findIndex((term) => /^[-~?+]?all$/i.test(term));
    const simple = !terms.some((term) => /^redirect=/i.test(term))
        && mechanisms.every((term, index) => (index === allAt ? index === mechanisms.length - 1 : /^\+?[A-Za-z]/.test(term) && !/^\+?all$/i.test(term)));
    if (!simple) return { ...fresh, replace: true };
    const form = { replace: false, mx: false, a: false, ips: [], includes: [], all: '?all', others: [] };
    for (const term of terms) {
        const bare = term.replace(/^\+/, '');
        const lower = bare.toLowerCase();
        if (lower === 'mx') form.mx = true;
        else if (lower === 'a') form.a = true;
        else if (/^ip[46]:/.test(lower)) form.ips.push(bare.slice(4));
        else if (lower.startsWith('include:')) form.includes.push(bare.slice('include:'.length));
        else if (/^[-~?+]?all$/i.test(term)) form.all = term.toLowerCase();
        else form.others.push(term);
    }
    // +all (everybody may send) is never offered: changing it is a replacement, asked for as such
    if (!SPF_ALL.includes(form.all)) return { ...fresh, replace: true };
    return form;
}

/** The terms of "other terms" that depend on their place (a qualifier other than +, redirect=, all): the form refuses them */
export function spfOthersProblem(others) {
    return words(others).find((term) => /^redirect=/i.test(term) || /^[-~?]/.test(term) || /^\+?all$/i.test(term)) ?? null;
}

/** The SPF value of the form: the mechanisms that pass, then the policy for every other server */
export function buildSpf({ mx, a, ips, includes, all, others }) {
    const ip = (item) => (item.includes(':') ? `ip6:${item}` : `ip4:${item}`);
    return ['v=spf1', mx && 'mx', a && 'a', ...words(ips).map(ip), ...words(includes).map((item) => `include:${item}`), ...words(others),
        SPF_ALL.includes(all) ? all : '-all'].filter(Boolean).join(' ');
}

const DMARC_FORM = ['v', 'p', 'sp', 'pct', 'rua', 'adkim', 'aspf'];

/** The form of a DMARC value: { p, sp, pct, rua: [addresses], adkim, aspf, others: 'tag=value; ...' (kept as they are) } */
export function dmarcForm(value) {
    const text = String(value ?? '').trim();
    const tags = /^v=DMARC1/i.test(text)
        ? text.split(';').map((part) => part.trim()).filter(Boolean).map((part) => {
            const at = part.indexOf('=');
            return at < 0 ? [part.toLowerCase(), ''] : [part.slice(0, at).trim().toLowerCase(), part.slice(at + 1).trim()];
        })
        : [];
    const get = (name) => tags.find(([tag]) => tag === name)?.[1];
    return {
        p: get('p') ?? 'none',
        sp: get('sp') ?? '',
        pct: get('pct') ?? '100',
        rua: words((get('rua') ?? '').replace(/mailto:/gi, ' ')),
        adkim: get('adkim')?.toLowerCase() === 's',
        aspf: get('aspf')?.toLowerCase() === 's',
        others: tags.filter(([tag]) => !DMARC_FORM.includes(tag)).map(([tag, item]) => `${tag}=${item}`).join('; '),
    };
}

/** The DMARC value of the form; the other tags (ruf, fo, ri, ...) follow as they were */
export function buildDmarc({ p, sp, pct, rua, adkim, aspf, others }) {
    const percent = pct === undefined || pct === null || pct === '' ? 100 : Number(pct);
    const addresses = Array.isArray(rua) ? rua : words(rua);
    return ['v=DMARC1', `p=${p}`, sp && `sp=${sp}`, percent !== 100 && `pct=${percent}`,
        addresses.length && `rua=${addresses.map((item) => `mailto:${item}`).join(',')}`, adkim && 'adkim=s', aspf && 'aspf=s',
        ...String(others ?? '').split(';').map((part) => part.trim()).filter(Boolean)].filter(Boolean).join('; ');
}

// The DER of the object identifiers of the key types (in the SubjectPublicKeyInfo)
const RSA_OID = [0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01];
const ED25519_SPKI = [0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00];
const has = (bytes, part, at = -1) => (at >= 0
    ? part.every((byte, index) => bytes[at + index] === byte)
    : bytes.some((_, start) => part.every((byte, index) => bytes[start + index] === byte)));
const fromBase64 = (text) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));

/**
 * The p= of a DKIM key from what was pasted: { p } or { error: 'private' | 'format' | 'algorithm' }. A private key is
 * refused before anything is done with it (it must never reach the DNS, nor leave the browser). Taken: the base64 of
 * a public key, or a PEM file of one (BEGIN PUBLIC KEY); for rsa its algorithm must be RSA, for ed25519 the 32 bytes of
 * the key (RFC 8463), also from an Ed25519 public key in SPKI.
 */
export function dkimKey(text, kind = 'rsa') {
    const raw = String(text ?? '');
    if (/PRIVATE\s+KEY/i.test(raw)) return { error: 'private' };
    let body = raw;
    const pem = /-----BEGIN ([A-Z0-9 ]+)-----([\s\S]*?)-----END \1-----/.exec(raw);
    if (pem) {
        if (pem[1] !== 'PUBLIC KEY') return { error: 'format' };
        body = pem[2];
    } else if (/-----/.test(raw)) return { error: 'format' };
    body = body.replace(/\s+/g, '');
    if (!body || !/^[A-Za-z0-9+/]+={0,2}$/.test(body)) return { error: 'format' };
    let bytes;
    try {
        bytes = fromBase64(body);
    } catch {
        return { error: 'format' };
    }
    if (kind === 'ed25519') {
        if (bytes.length === 32) return { p: body };
        if (bytes.length === 44 && has(bytes, ED25519_SPKI, 0)) return { p: toBase64(bytes.slice(12)) };
        return { error: 'algorithm' };
    }
    return bytes[0] === 0x30 && has(bytes, RSA_OID) ? { p: body } : { error: 'algorithm' };
}

/** A value that holds a private key, or a PEM file: not sent anywhere (not to the check, not saved) */
export const looksSecret = (value) => /PRIVATE\s+KEY/i.test(String(value ?? '')) || /-----BEGIN /.test(String(value ?? ''));
