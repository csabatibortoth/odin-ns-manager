// The synchronization with a primary server, against a small server that stands for it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

for (const name of Object.keys(process.env)) if (name.startsWith('ODIN_')) delete process.env[name];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-sync-'));
process.env.ODIN_SETTINGS_FILE = path.join(folder, 'settings.json');

const stub = (request, exports) => {
    const file = require.resolve(request);
    require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
const logged = [];
stub('../services/apiService/apiService', { logService: new Proxy({}, { get: (_, level) => (...parts) => logged.push([level, parts.join('')]) }) });
const imported = [];
let secondaryZones;
stub('freya-ns-api/services/backupService/backupService', {
    importData: async (document, query, actor) => {
        imported.push({ document, query, actor });
        return { zones: { created: 1, updated: 0, skipped: 0, failed: 0 }, errors: [], ...(secondaryZones ? { secondaryZones } : {}) };
    },
});

// The audit trail (AES-22) without MongoDB: every import is written before it is made
const auditEvents = [];
stub('freya-ns-api/model/mongoDB/auditEventModel', {
    create: async (event) => {
        if (auditEvents.down) throw new Error('the audit store is down');
        const stored = { _id: String(auditEvents.length), ...event };
        auditEvents.push(stored);
        return stored;
    },
    updateOne: async ({ _id }, { $set }) => Object.assign(auditEvents[Number(_id)], $set),
});

const config = require('../config/config');
const mailService = require('../services/serverService/mailService');
const syncService = require('../services/serverService/syncService');

const mails = [];
mailService.notify = async (subject) => mails.push(subject);

let primary;
let exportQuery;
let wrongPassword = false;
let exportAuth;
let logins = 0;
const API_TOKEN = `odin_${'a'.repeat(24)}_${'B'.repeat(43)}`;

before(async () => {
    primary = http.createServer((req, res) => {
        const json = (status, body) => res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
        if (req.method === 'POST' && req.url === '/api/auth/login') {
            let body = '';
            req.on('data', (chunk) => (body += chunk));
            req.on('end', () => {
                logins += 1;
                const { username, password } = JSON.parse(body);
                if (wrongPassword || username !== 'sync' || password !== 'secret-pass') return json(401, { error: 'Invalid username or password' });
                return json(200, { token: 'abc' });
            });
        } else if (req.method === 'GET' && req.url === '/api/auth/me') {
            if (req.headers.authorization !== `Bearer ${API_TOKEN}`) return json(401, { error: 'Authentication token is invalid or expired' });
            return json(200, { username: 'ada', token: { id: '1', scopes: ['backup:export'], expiresAt: '2027-01-01T00:00:00.000Z' } });
        } else if (req.url.startsWith('/api/backup/export')) {
            exportQuery = req.url;
            exportAuth = req.headers.authorization;
            if (![`Bearer abc`, `Bearer ${API_TOKEN}`].includes(req.headers.authorization)) return json(401, { error: 'no token' });
            return json(200, { format: 'freya-ns-api-export', version: '2.2.0', exportedAt: '2026-11-16T10:00:00Z', data: { zones: [] } });
        } else json(404, { error: 'Not found' });
    });
    await new Promise((resolve) => primary.listen(0, '127.0.0.1', resolve));
    config.syncEnabled = true;
    config.syncUrl = `http://127.0.0.1:${primary.address().port}`;
    config.syncUser = 'sync';
    config.syncPassword = 'secret-pass';
});

after(async () => {
    await new Promise((resolve) => primary.close(resolve));
    fs.rmSync(folder, { recursive: true, force: true });
});

test('a run signs in, reads the export of the chosen sections and imports it', async () => {
    let applied = null;
    syncService.start((result) => (applied = result));
    const result = await syncService.run('manual');
    syncService.stop();

    assert.equal(result.zones.created, 1);
    assert.equal(applied.zones.created, 1);
    assert.match(exportQuery, /include=zones%2Crecords%2Cblocking/);
    assert.equal(imported[0].query.existing, 'overwrite');
    const state = syncService.state();
    assert.equal(state.lastError, null);
    assert.equal(state.primary.version, '2.2.0');
    assert.ok(state.lastSuccessAt);
});

test('the import is audited before it is made, and not made when the audit can not be written', async () => {
    await require('freya-ns-api/services/auditService/auditService').settled();
    const event = auditEvents.find((entry) => entry.action === 'sync.import');
    assert.equal(event.outcome, 'ok');
    assert.equal(event.actor.via, 'system');
    assert.equal(event.target.kind, 'server');
    assert.ok(!/[@:]\/\//.test(event.target.name ?? ''), 'only the host of the primary, never a user or password of its address');
    assert.equal(event.details.trigger, 'manual');

    const before = imported.length;
    auditEvents.down = true;
    try {
        await assert.rejects(syncService.run('manual'), (err) => err.status === 503);
    } finally {
        auditEvents.down = false;
    }
    assert.equal(imported.length, before, 'nothing was imported');
});

test('a failure is kept, mailed once, and a mail tells when it works again', async () => {
    wrongPassword = true;
    await assert.rejects(syncService.run(), /Invalid username or password/);
    await assert.rejects(syncService.run(), /Invalid username or password/);
    assert.equal(syncService.state().lastError, 'Invalid username or password');
    assert.deepEqual(mails, ['The synchronization failed']);

    wrongPassword = false;
    await syncService.run();
    assert.deepEqual(mails, ['The synchronization failed', 'The synchronization works again']);
    assert.equal(syncService.state().lastError, null);
});

test('without the account of the primary there is nothing to run', async () => {
    config.syncPassword = '';
    await assert.rejects(syncService.run(), /Set the address of the primary/);
    config.syncPassword = 'secret-pass';
});

test('with an API token (AES-20): no sign-in, the token reads the export, its expiry is in the state', async () => {
    const before = logins;
    config.syncToken = API_TOKEN;
    config.syncPassword = '';
    try {
        await syncService.run('manual');
        assert.equal(logins, before, 'no password sign-in');
        assert.equal(exportAuth, `Bearer ${API_TOKEN}`);
        const state = syncService.state();
        assert.equal(state.signIn, 'token');
        assert.equal(state.tokenExpiresAt.toISOString(), '2027-01-01T00:00:00.000Z');
        assert.equal(state.lastError, null);
        // a token the primary refuses: the error is kept
        config.syncToken = `odin_${'c'.repeat(24)}_${'B'.repeat(43)}`;
        await assert.rejects(syncService.run(), /invalid or expired/);
    } finally {
        config.syncToken = '';
        config.syncPassword = 'secret-pass';
    }
    await syncService.run();
    assert.equal(syncService.state().tokenExpiresAt, null);
});

test('the token setting takes only an API token', () => {
    assert.throws(() => config.update({ syncToken: 'eyJhbGciOiJIUzI1NiJ9.x.y' }), (err) => /API token/.test(JSON.stringify(err.details ?? err.message)));
    config.update({ syncToken: API_TOKEN });
    assert.equal(config.syncToken, API_TOKEN);
    config.update({ syncToken: null });
    assert.equal(config.syncToken, '');
});

test('AES-28: a zone that also comes by zone transfer is left by the import, and the log says to take it out of one of the two', async () => {
    secondaryZones = ['copy.test'];
    try {
        const before = logged.length;
        const result = await syncService.run('manual');
        assert.deepEqual(result.secondaryZones, ['copy.test']);
        const warning = logged.slice(before).find(([, text]) => text.includes('copy.test'));
        assert.match(warning[1], /copy\.test also come\(s\) by zone transfer \(secondary zones\): left as copied from .*Take them out of one of the two/);
        assert.match(warning[0], /Error/);
    } finally {
        secondaryZones = undefined;
    }
});
