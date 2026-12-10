// The values of the mail builders (AES-41): what a form can show of an SPF, DMARC or DKIM value, and the value built
// from the form. No imports: the browser uses it, and the unit tests load it as it is.
//
// SPF is evaluated in order, and the first mechanism that matches (or fails with a DNS error) decides (RFC 7208
// 4.6.2): the order of the mechanisms matters, even of those that pass. The form takes a value apart only when the
// value it builds back has the same mechanisms in the same order (modifiers may stand anywhere); anything else (a
// mechanism with -, ~ or ?, a redirect=, +all, all that is not last, an order the form would change) is not taken
// apart: the form starts afresh and replaces the value only when that is asked for in so many words.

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
    // the mechanisms the form gives back must be those of the value, in the same order (no all: ?all is added)
    const order = (list) => list.filter((term) => !MODIFIER.test(term)).map((term) => term.replace(/^\+/, '').toLowerCase()).join(' ');
    const before = order([...terms, ...(allAt < 0 ? ['?all'] : [])]);
    if (order(buildSpf(form).split(' ').slice(1)) !== before) return { ...fresh, replace: true };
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

// DER (X.690), read strictly: an element is { tag, start, end } (its content), and must lie inside the bytes
function element(bytes, at, limit = bytes.length) {
    if (at + 2 > limit) throw new Error('short');
    const tag = bytes[at];
    let length = bytes[at + 1];
    let start = at + 2;
    if (length & 0x80) {
        const count = length & 0x7f;
        if (count < 1 || count > 3 || start + count > limit) throw new Error('length');
        length = 0;
        for (let index = 0; index < count; index++) length = length * 256 + bytes[start + index];
        start += count;
    }
    if (start + length > limit) throw new Error('long');
    return { tag, start, end: start + length };
}
const same = (bytes, { start, end }, part) => end - start === part.length && part.every((byte, index) => bytes[start + index] === byte);
const RSA_OID = [0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01]; // 1.2.840.113549.1.1.1
const ED25519_OID = [0x2b, 0x65, 0x70]; // 1.3.101.112

// A SubjectPublicKeyInfo and nothing else: { oid, params, key } (key: the BIT STRING without its unused-bits byte), or null
function spki(bytes) {
    try {
        const top = element(bytes, 0);
        if (top.tag !== 0x30 || top.end !== bytes.length) return null;
        const algorithm = element(bytes, top.start, top.end);
        if (algorithm.tag !== 0x30) return null;
        const oid = element(bytes, algorithm.start, algorithm.end);
        if (oid.tag !== 0x06) return null;
        const params = oid.end < algorithm.end ? element(bytes, oid.end, algorithm.end) : null;
        if (params && params.end !== algorithm.end) return null;
        const key = element(bytes, algorithm.end, top.end);
        if (key.tag !== 0x03 || key.end !== top.end || bytes[key.start] !== 0) return null;
        return { oid, params, key: { start: key.start + 1, end: key.end } };
    } catch {
        return null;
    }
}

// RSAPublicKey: SEQUENCE { INTEGER modulus, INTEGER exponent } exactly
function rsaKey(bytes, { start, end }) {
    try {
        const top = element(bytes, start, end);
        if (top.tag !== 0x30 || top.end !== end) return false;
        const modulus = element(bytes, top.start, top.end);
        const exponent = element(bytes, modulus.end, top.end);
        return modulus.tag === 0x02 && exponent.tag === 0x02 && exponent.end === top.end;
    } catch {
        return false;
    }
}

// A private key in DER, whatever its wrapping: PKCS#1, PKCS#8 and SEC1 begin with SEQUENCE { INTEGER version (0 or 1),
// ... } (a public key never has a one-byte INTEGER first); an OpenSSH key begins with "openssh-key-v1"
const OPENSSH = [...'openssh-key-v1'].map((char) => char.charCodeAt(0));
function privateDer(bytes) {
    if (OPENSSH.every((byte, index) => bytes[index] === byte)) return true;
    try {
        const top = element(bytes, 0);
        if (top.tag !== 0x30) return false;
        const version = element(bytes, top.start, top.end);
        return version.tag === 0x02 && version.end - version.start === 1 && bytes[version.start] <= 1;
    } catch {
        return false;
    }
}

const fromBase64 = (text) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
const toBase64 = (bytes) => btoa(String.fromCharCode(...bytes));
const decoded = (text) => {
    try {
        return fromBase64(text);
    } catch {
        return null;
    }
};

/**
 * The p= of a DKIM key from what was pasted: { p } or { error: 'private' | 'format' | 'algorithm' }. A private key is
 * refused before anything is done with it (it must never reach the DNS, nor leave the browser), armored or not. Taken:
 * the base64 of a public key in SPKI, or a PEM file of one (BEGIN PUBLIC KEY), read whole and strictly; for rsa its
 * algorithm is RSA and its key an RSAPublicKey, for ed25519 the 32 bytes of the key (RFC 8463), also from an Ed25519 SPKI.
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
    const bytes = decoded(body);
    if (!bytes) return { error: 'format' };
    if (privateDer(bytes)) return { error: 'private' };
    const info = spki(bytes);
    if (kind === 'ed25519') {
        if (!info) return bytes.length === 32 ? { p: body } : { error: 'format' };
        if (!same(bytes, info.oid, ED25519_OID) || info.params || info.key.end - info.key.start !== 32) return { error: 'algorithm' };
        return { p: toBase64(bytes.slice(info.key.start, info.key.end)) };
    }
    if (!info) return bytes.length === 32 ? { error: 'algorithm' } : { error: 'format' };
    if (!same(bytes, info.oid, RSA_OID)) return { error: 'algorithm' };
    if (info.params?.tag !== 0x05 || info.params.end !== info.params.start || !rsaKey(bytes, info.key)) return { error: 'format' };
    return { p: body };
}

/**
 * A value that holds a private key or a PEM file: not sent anywhere (not to the check, not saved). Also a private key
 * in base64 without its PEM lines, as p= (spaces in it are ignored) or as any long run of base64 in the value.
 */
export function looksSecret(value) {
    const text = String(value ?? '');
    if (/PRIVATE\s+KEY/i.test(text) || /-----BEGIN /.test(text)) return true;
    const p = /(?:^|;)\s*p=([^;]*)/i.exec(text)?.[1]?.replace(/\s+/g, '');
    const runs = [...(p ? [p] : []), ...(text.match(/[A-Za-z0-9+/]{64,}={0,2}/g) ?? [])];
    return runs.some((run) => {
        const bytes = decoded(run);
        return Boolean(bytes?.length) && privateDer(bytes);
    });
}
