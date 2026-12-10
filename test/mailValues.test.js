// The values of the mail builders (AES-41): round trips that keep what an SPF or DMARC record allows, and DKIM keys
// (a private key is refused before anything is done with it).
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

let mail;
test.before(async () => {
    mail = await import(pathToFileURL(path.join(__dirname, '..', 'ui', 'js', 'mailValues.js')).href);
});
const roundTrip = (value) => mail.buildSpf(mail.spfForm(value));

test('SPF: values of pass mechanisms and a final all come back with the same meaning', () => {
    assert.equal(roundTrip('v=spf1 mx a ip4:192.0.2.0/24 ip6:2001:db8::/32 include:_spf.example.net -all'), 'v=spf1 mx a ip4:192.0.2.0/24 ip6:2001:db8::/32 include:_spf.example.net -all');
    assert.equal(roundTrip('v=spf1 include:x.example +mx ~all'), 'v=spf1 mx include:x.example ~all', 'pass mechanisms may change places');
    assert.equal(roundTrip('v=spf1 a:other.example exists:%{i}.x.example mx -all exp=why.example'), 'v=spf1 mx a:other.example exists:%{i}.x.example exp=why.example -all', 'others kept');
    assert.equal(roundTrip('v=spf1 mx'), 'v=spf1 mx ?all', 'no all is neutral, which is ?all: nothing is tightened');
    assert.equal(mail.buildSpf(mail.spfForm('')), 'v=spf1 mx -all', 'a new value');
});

test('SPF: a value whose meaning depends on the order, a redirect or +all is not taken apart', () => {
    for (const value of [
        'v=spf1 -include:bad.example ip4:192.0.2.0/24 -all', // a negative include before a pass: moving it would allow more
        'v=spf1 ip4:192.0.2.1 ~mx a -all',
        'v=spf1 redirect=_spf.example.com', // a redirect: adding -all would switch it off
        'v=spf1 mx -all redirect=_spf.example.com',
        'v=spf1 -all mx', // all not last
        'v=spf1 mx +all',
        'v=spf1 mx all',
    ]) {
        const form = mail.spfForm(value);
        assert.equal(form.replace, true, value);
        assert.deepEqual([form.mx, form.ips, form.includes, form.others, form.all], [true, [], [], [], '-all'], `${value}: starts afresh`);
    }
});

test('SPF: other terms that depend on their place are refused by the form', () => {
    assert.equal(mail.spfOthersProblem('exists:x.example exp=e.example'), null);
    assert.equal(mail.spfOthersProblem('-include:x.example'), '-include:x.example');
    assert.equal(mail.spfOthersProblem('~a'), '~a');
    assert.equal(mail.spfOthersProblem('redirect=x.example'), 'redirect=x.example');
    assert.equal(mail.spfOthersProblem('all'), 'all');
});

test('DMARC: round trip, with the tags the form does not show kept', () => {
    const value = 'v=DMARC1; p=quarantine; sp=reject; pct=50; rua=mailto:a@example.com,mailto:b@example.net; ruf=mailto:f@example.com; fo=1; adkim=s; ri=3600';
    const form = mail.dmarcForm(value);
    assert.deepEqual(form, { p: 'quarantine', sp: 'reject', pct: '50', rua: ['a@example.com', 'b@example.net'], adkim: true, aspf: false, others: 'ruf=mailto:f@example.com; fo=1; ri=3600' });
    assert.equal(mail.buildDmarc(form), 'v=DMARC1; p=quarantine; sp=reject; pct=50; rua=mailto:a@example.com,mailto:b@example.net; adkim=s; ruf=mailto:f@example.com; fo=1; ri=3600');
    assert.equal(mail.buildDmarc(mail.dmarcForm('')), 'v=DMARC1; p=none');
});

test('DKIM: public keys in base64 or PEM; a private key, another format or another algorithm is refused', () => {
    const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
    const der = rsa.publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
    assert.deepEqual(mail.dkimKey(der, 'rsa'), { p: der });
    assert.deepEqual(mail.dkimKey(rsa.publicKey.export({ type: 'spki', format: 'pem' }), 'rsa'), { p: der });
    assert.deepEqual(mail.dkimKey(der.replace(/(.{64})/g, '$1\n'), 'rsa'), { p: der });
    assert.deepEqual(mail.dkimKey(rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }), 'rsa'), { error: 'private' });
    assert.deepEqual(mail.dkimKey(rsa.privateKey.export({ type: 'pkcs1', format: 'pem' }), 'rsa'), { error: 'private' }, 'BEGIN RSA PRIVATE KEY');
    assert.deepEqual(mail.dkimKey(rsa.publicKey.export({ type: 'pkcs1', format: 'pem' }), 'rsa'), { error: 'format' }, 'BEGIN RSA PUBLIC KEY: not SPKI');
    const ec = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey;
    assert.deepEqual(mail.dkimKey(ec.export({ type: 'spki', format: 'pem' }), 'rsa'), { error: 'algorithm' });
    const ed = crypto.generateKeyPairSync('ed25519').publicKey.export({ type: 'spki', format: 'der' });
    const raw = ed.subarray(12).toString('base64');
    assert.deepEqual(mail.dkimKey(ed.toString('base64'), 'ed25519'), { p: raw }, 'SPKI: the 32 bytes of the key');
    assert.deepEqual(mail.dkimKey(raw, 'ed25519'), { p: raw });
    assert.deepEqual(mail.dkimKey(der, 'ed25519'), { error: 'algorithm' });
    assert.deepEqual(mail.dkimKey(raw, 'rsa'), { error: 'algorithm' });
    assert.deepEqual(mail.dkimKey('not base64 !', 'rsa'), { error: 'format' });
    assert.equal(mail.looksSecret('-----BEGIN PRIVATE KEY-----\nabc'), true);
    assert.equal(mail.looksSecret('v=DKIM1; p=abc'), false);
});
