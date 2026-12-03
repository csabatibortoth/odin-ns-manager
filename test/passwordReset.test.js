// The lost password links (AES-23): mailed once, stored only as a hash in MongoDB (a restart keeps them), valid for
// 30 minutes and one use (also under a race), ended by a password change, and nothing tells whether an address exists.
// Needs MongoDB on 127.0.0.1:27017 (or ODIN_TEST_MONGO); without it the tests are skipped.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

for (const name of Object.keys(process.env)) if (name.startsWith('ODIN_')) delete process.env[name];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-reset-'));
process.env.ODIN_SETTINGS_FILE = path.join(folder, 'settings.json');

const MONGO = process.env.ODIN_TEST_MONGO || 'mongodb://127.0.0.1:27017';
const DB = `odin_test_reset_${process.pid}`;
const freya = path.dirname(require.resolve('freya-ns-api/package.json'));
const mongoose = require(require.resolve('mongoose', { paths: [freya] })); // the instance the service uses

const stub = (request, exports) => {
    const file = require.resolve(request);
    require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
const logger = new Proxy({}, { get: () => () => {} });
stub('../services/apiService/apiService', { logService: logger });

const ADA = new mongoose.Types.ObjectId();
const users = [{ _id: ADA, username: 'ada', email: 'ada@example.com', displayName: 'Ada', active: true, passwordHash: 'old', tokenVersion: 0, save: async function () { this.saved = (this.saved ?? 0) + 1; } }];
const same = (a, b) => String(a) === String(b);
stub('freya-ns-api/model/mongoDB/userModel', {
    findOne: (filter) => {
        const found = users.find((user) => (filter.email ? user.email === filter.email : same(user._id, filter._id)) && user.active === filter.active);
        return Object.assign(Promise.resolve(found || null), { select: () => Promise.resolve(found || null) });
    },
});
stub('freya-ns-api/services/authService/authService', { hashPassword: async (password) => `hash:${password}` });

const config = require('../config/config');
const mailService = require('../services/serverService/mailService');
const servicePath = require.resolve('../services/serverService/passwordResetService');
let resetService = require(servicePath);

const sent = [];
mailService.send = async (mail) => sent.push(mail);
Object.assign(config, { mailEnabled: true, mailHost: 'smtp.test', mailFrom: 'odin@example.com', publicUrl: 'https://dns.example.com:45452' });

const tokenOf = (mail) => mail.text.match(/#\/reset\/(\S+)/)[1];
const links = () => mongoose.connection.collection('passwordresets');
// a new link for Ada: the cooldown of a minute is moved out of the way first
async function newLink() {
    await links().updateMany({}, { $set: { createdAt: new Date(Date.now() - 120_000) } });
    const before = sent.length;
    await resetService.request('ada@example.com');
    assert.equal(sent.length, before + 1, 'a mail was sent');
    return tokenOf(sent.at(-1));
}

let up = false;
before(async () => {
    try {
        await mongoose.connect(`${MONGO}/${DB}`, { serverSelectionTimeoutMS: 1500 });
        up = true;
    } catch { /* skipped below */ }
});
after(async () => {
    if (up) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
    fs.rmSync(folder, { recursive: true, force: true });
});
const withDb = (name, fn) => test(name, async (ctx) => {
    if (!up) return ctx.skip('no MongoDB');
    await fn();
});

withDb('only an account with that address gets a link, the answer is the same, and only a hash of the token is stored', async () => {
    await resetService.request('nobody@example.com');
    assert.equal(sent.length, 0);
    await resetService.request('ADA@example.com');
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, 'ada@example.com');
    assert.match(sent[0].text, /https:\/\/dns\.example\.com:45452\/#\/reset\//);
    assert.match(sent[0].text, /within 30 minutes/);
    const token = tokenOf(sent[0]);
    assert.equal(Buffer.from(token, 'base64url').length, 32, '32 random bytes');
    const stored = await links().find().toArray();
    assert.equal(stored.length, 1);
    assert.ok(!JSON.stringify(stored).includes(token), 'the token itself is not in the database');
    assert.equal(stored[0].expiresAt - stored[0].createdAt, 30 * 60 * 1000);
});

withDb('a second request within a minute sends nothing more', async () => {
    await resetService.request('ada@example.com');
    assert.equal(sent.length, 1);
});

withDb('a restart keeps the link: the service loaded again still knows it', async () => {
    const token = tokenOf(sent[0]);
    delete require.cache[servicePath];
    resetService = require(servicePath);
    assert.equal(await resetService.check(token), true);
});

withDb('the link changes the password once: a wrong password does not use it up, a replay is refused, the other links end', async () => {
    const first = tokenOf(sent[0]);
    const second = await newLink();
    await assert.rejects(resetService.reset(first, 'short'), /Validation failed/);
    assert.equal(await resetService.check(first), true, 'still good after a refused password');
    await resetService.reset(first, 'a-new-password');
    assert.equal(users[0].passwordHash, 'hash:a-new-password');
    assert.equal(users[0].tokenVersion, 1, 'signed out everywhere');
    assert.equal(await resetService.check(first), false);
    await assert.rejects(resetService.reset(first, 'another-password'), /not valid any more/);
    assert.equal(await resetService.check(second), false, 'the other link of the account ended too');
    assert.equal(await links().countDocuments(), 0);
});

withDb('two requests with the same link at the same moment: exactly one changes the password', async () => {
    const token = await newLink();
    users[0].saved = 0;
    const results = await Promise.allSettled([resetService.reset(token, 'password-one'), resetService.reset(token, 'password-two')]);
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    assert.match(results.find((result) => result.status === 'rejected').reason.message, /not valid any more/);
    assert.equal(users[0].saved, 1);
});

withDb('an expired link is refused, also before MongoDB has removed it', async () => {
    const token = await newLink();
    await links().updateMany({}, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal(await resetService.check(token), false);
    await assert.rejects(resetService.reset(token, 'a-third-password'), /not valid any more/);
});

withDb('a password change (or sign out everywhere) elsewhere ends the links that were sent before it', async () => {
    const token = await newLink();
    users[0].tokenVersion += 1; // what freya's password change and "sign out everywhere" do
    assert.equal(await resetService.check(token), false);
    await assert.rejects(resetService.reset(token, 'a-fourth-password'), /not valid any more/);
});

withDb('a link of a deactivated account does not work', async () => {
    const token = await newLink();
    users[0].active = false;
    try {
        assert.equal(await resetService.check(token), false);
        await assert.rejects(resetService.reset(token, 'a-fifth-password'), /not valid any more/);
    } finally { users[0].active = true; }
});

test('a token of the wrong shape is refused without a look into the database', async () => {
    for (const token of [undefined, '', 'x', { $ne: null }, 'a'.repeat(44), '../../etc']) {
        assert.equal(await resetService.check(token), false);
        await assert.rejects(resetService.reset(token, 'a-good-password'), /not valid any more/);
    }
});

test('the routes take the token from the body, never from the address (a proxy in front logs addresses)', () => {
    const routes = fs.readFileSync(path.join(__dirname, '../services/apiService/serviceRoutes.js'), 'utf8');
    assert.doesNotMatch(routes, /password-reset\/:token/);
    assert.match(routes, /password-reset\/check/);
    assert.match(routes, /password-reset\/confirm/);
});

test('without mail or an address of the interface the lost password is not offered', async () => {
    const saved = config.publicUrl;
    config.publicUrl = '';
    try {
        assert.equal(resetService.isAvailable(), false);
        await assert.rejects(resetService.request('ada@example.com'), /not set up/);
    } finally { config.publicUrl = saved; }
});
