// Exercise the real router and auth middleware without starting the DNS server
// or connecting to MongoDB. User lookup is stubbed; token verification and role
// checks remain the production middleware.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const os = require('node:os');
const path = require('node:path');
const { after, before, test } = require('node:test');

for (const name of Object.keys(process.env)) {
    if (name.startsWith('ODIN_') || name.startsWith('FREYA_')) delete process.env[name];
}

const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-config-route-'));
const settingsFile = path.join(folder, 'settings.json');
const originalSettings = { serverName: 'route-security-test', nsServerPort: 5353 };
fs.writeFileSync(settingsFile, JSON.stringify(originalSettings));

const signingKey = 'odin-route-test-signing-key-that-is-not-used-outside-this-test';
process.env.ODIN_SETTINGS_FILE = settingsFile;
process.env.FREYA_SECRET = signingKey;
process.env.FREYA_AUTH_ENABLED = 'true';
process.env.FREYA_LOG_FOLDER = path.join(folder, 'logs');

const users = {
    admin: { _id: 'admin', username: 'qa-admin', role: 'admin', active: true, tokenVersion: 0 },
    member: { _id: 'member', username: 'qa-member', role: 'reader', allZones: 'read', active: true, tokenVersion: 0 },
    // may read one zone only, and one that has no zone at all
    granted: { _id: 'granted', username: 'qa-granted', role: 'reader', allZones: 'none', zones: [{ zone: 'a'.repeat(24), rights: 'read' }], active: true, tokenVersion: 0 },
    nobody: { _id: 'nobody', username: 'qa-nobody', role: 'reader', allZones: 'none', zones: [], active: true, tokenVersion: 0 },
};
const userModelPath = require.resolve('freya-ns-api/model/mongoDB/userModel');
require.cache[userModelPath] = {
    id: userModelPath,
    filename: userModelPath,
    loaded: true,
    exports: {
        findById: (id) => ({ select: () => ({ lean: async () => users[id] || null }) }),
    },
};

// The last-admin guard (AES-21) without MongoDB: the admin of this test is counted
const guardModelPath = require.resolve('freya-ns-api/model/mongoDB/authGuardModel');
require.cache[guardModelPath] = { id: guardModelPath, filename: guardModelPath, loaded: true, exports: { exists: async ({ admins }) => admins === 'admin' } };

// The audit trail (AES-22) without MongoDB: the real middleware, with the events kept here
const auditEvents = [];
const auditModelPath = require.resolve('freya-ns-api/model/mongoDB/auditEventModel');
require.cache[auditModelPath] = {
    id: auditModelPath,
    filename: auditModelPath,
    loaded: true,
    exports: {
        create: async (event) => {
            if (auditEvents.down) throw new Error('the audit store is down');
            const stored = { _id: String(auditEvents.length), ...event };
            auditEvents.push(stored);
            return stored;
        },
        updateOne: async ({ _id }, { $set }) => Object.assign(auditEvents[Number(_id)], $set),
    },
};

// An API token (AES-20) of the admin with every scope, without MongoDB
const crypto = require('node:crypto');
const API_SECRET = 'S'.repeat(43);
const API_TOKEN = `odin_${'a'.repeat(24)}_${API_SECRET}`;
const apiTokenPath = require.resolve('freya-ns-api/model/mongoDB/apiTokenModel');
require.cache[apiTokenPath] = {
    id: apiTokenPath,
    filename: apiTokenPath,
    loaded: true,
    exports: {
        findById: (id) => ({
            select: () => ({
                lean: async () => (id === 'a'.repeat(24) ? {
                    _id: id, owner: 'admin', name: 'all scopes', hash: crypto.createHash('sha256').update(API_SECRET).digest('hex'),
                    scopes: ['zones:read', 'zones:write', 'blocking:read', 'blocking:write', 'monitoring:read', 'backup:export', 'users:export'],
                    zones: [], networks: [], expiresAt: new Date(Date.now() + 86_400_000), lastUsedAt: new Date(), revokedAt: null, ownerEpoch: 0,
                } : null),
            }),
        }),
        updateOne: async () => ({}),
    },
};

const quietLog = new Proxy({}, { get: () => () => {} });
const apiServicePath = require.resolve('../services/apiService/apiService');
require.cache[apiServicePath] = {
    id: apiServicePath,
    filename: apiServicePath,
    loaded: true,
    exports: { logService: quietLog },
};

const express = require('express');
const router = require('../services/apiService/serviceRoutes').createRouter();
const app = express();
app.use('/api/service', router);

let server;
let baseUrl;
let networkUnavailable = '';
const token = (id) => jwt.sign({ tv: 0 }, signingKey, { subject: id, expiresIn: '5m' });

before(async () => {
    server = http.createServer(app);
    try {
        await new Promise((resolve, reject) => {
            server.once('error', reject);
            server.listen(0, '127.0.0.1', resolve);
        });
    } catch (error) {
        if (error.code !== 'EPERM') throw error;
        networkUnavailable = 'the sandbox does not permit loopback HTTP listeners';
        return;
    }
    baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
    fs.rmSync(folder, { recursive: true, force: true });
});

async function patchConfig(authorization, changes = { acmeCloudflareTokenFile: '/tmp/should-not-be-saved' }) {
    const response = await fetch(`${baseUrl}/api/service/config`, {
        method: 'PATCH',
        headers: {
            'content-type': 'application/json',
            ...(authorization ? { authorization } : {}),
        },
        body: JSON.stringify(changes),
    });
    return { status: response.status, body: await response.json() };
}

function httpTest(name, run) {
    test(name, async (context) => {
        if (networkUnavailable) return context.skip(networkUnavailable);
        await run();
    });
}

httpTest('unauthenticated callers cannot patch service configuration', async () => {
    const result = await patchConfig();
    assert.equal(result.status, 401);
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, 'utf8')), originalSettings);
});

httpTest('authenticated non-admin callers cannot patch service configuration', async () => {
    const result = await patchConfig(`Bearer ${token('member')}`);
    assert.equal(result.status, 403);
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, 'utf8')), originalSettings);
    await require('freya-ns-api/services/auditService/auditService').settled();
    const event = auditEvents.at(-1);
    assert.deepEqual([event.action, event.outcome, event.actor.username], ['settings.update', 'denied', 'qa-member'], 'a refused change is audited');
    assert.ok(!JSON.stringify(auditEvents).includes('should-not'), 'values of settings are never in the audit');
});

httpTest('an admin cannot set the environment-only token-file path through HTTP', async () => {
    const result = await patchConfig(`Bearer ${token('admin')}`);
    assert.equal(result.status, 400);
    assert.equal(result.body.error, 'Validation failed');
    assert.ok(result.body.details.acmeCloudflareTokenFile.includes('ODIN_ACME_CLOUDFLARE_TOKEN_FILE'));
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, 'utf8')), originalSettings);
});

for (const [key, value, env] of [
    ['acmeRfc2136KeyFile', '/tmp/should-not-be-saved.key', 'ODIN_ACME_RFC2136_KEY_FILE'],
    ['acmeHook', '/tmp/should-not-be-run', 'ODIN_ACME_HOOK'],
]) {
    httpTest(`an admin cannot set ${key} through HTTP`, async () => {
        const result = await patchConfig(`Bearer ${token('admin')}`, { [key]: value });
        assert.equal(result.status, 400);
        assert.equal(result.body.error, 'Validation failed');
        assert.ok(result.body.details[key].includes(env));
        assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, 'utf8')), originalSettings);
    });
}

httpTest('when the audit can not be written, an admin is told so with 503 and the setting is not changed', async () => {
    auditEvents.down = true;
    try {
        const result = await patchConfig(`Bearer ${token('admin')}`, { companyName: 'Not saved' });
        assert.equal(result.status, 503);
        assert.match(result.body.error, /audit trail can not be written/);
    } finally {
        auditEvents.down = false;
    }
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile, 'utf8')), originalSettings);
});

httpTest('an API token, even an admin\'s with every scope, is refused on every route of Odin\'s own (AES-20)', async () => {
    const routes = [];
    for (const layer of router.stack) {
        if (!layer.route) continue;
        for (const method of Object.keys(layer.route.methods)) routes.push([method.toUpperCase(), layer.route.path]);
    }
    assert.ok(routes.length >= 15, `found ${routes.length}`);
    for (const [method, route] of routes) {
        if (route === '/info' || route.startsWith('/password-reset')) continue; // open before signing in
        const res = await fetch(`${baseUrl}/api/service${route.replace(/:(\w+)/g, 'x')}`, { method, headers: { authorization: `Bearer ${API_TOKEN}`, 'content-type': 'application/json' }, body: method === 'GET' ? undefined : '{}' });
        assert.equal(res.status, 403, `${method} ${route}`);
    }
    // the same token works where its scope allows: it is valid, only not here
    const me = await fetch(`${baseUrl}/api/service/status`, { headers: { authorization: `Bearer ${token('admin')}` } });
    assert.equal(me.status, 200);
});

// AES-61: restart now, for admins, audited; only where a service manager starts the server again
httpTest('restart now: refused to a non-admin; 409 without a service manager; 202 and an orderly stop under systemd', async () => {
    const restartService = require('../services/serverService/restartService');
    const post = (id) => fetch(`${baseUrl}/api/service/restart`, { method: 'POST', headers: { authorization: `Bearer ${token(id)}` } });
    const stops = [];
    assert.equal((await post('member')).status, 403);
    delete process.env.INVOCATION_ID;
    delete process.env.RC_SVCNAME;
    restartService.setShutDown(async (why) => { stops.push(why); });
    const config = await (await fetch(`${baseUrl}/api/service/config`, { headers: { authorization: `Bearer ${token('admin')}` } })).json();
    assert.deepEqual(config.restart, { available: false, supervisor: null, restarting: false });
    const manual = await post('admin');
    assert.equal(manual.status, 409, 'a server started by hand would only stop');
    assert.match((await manual.json()).error, /can not restart itself/);
    process.env.INVOCATION_ID = 'route-test';
    try {
        const res = await post('admin');
        assert.equal(res.status, 202);
        assert.deepEqual(await res.json(), { restarting: true });
        for (let i = 0; i < 50 && !stops.length; i++) await new Promise((resolve) => setTimeout(resolve, 20));
        assert.deepEqual(stops, ['restart'], 'stopped once, in order, after the answer');
        assert.equal((await post('admin')).status, 202, 'a second request while restarting');
        await new Promise((resolve) => setTimeout(resolve, 400));
        assert.deepEqual(stops, ['restart'], 'does not stop twice');
        await require('freya-ns-api/services/auditService/auditService').settled();
        assert.ok(auditEvents.some((event) => event.action === 'service.restart' && event.outcome === 'ok' && event.actor.username === 'qa-admin'));
        assert.ok(auditEvents.some((event) => event.action === 'service.restart' && event.outcome === 'denied' && event.actor.username === 'qa-member'));
    } finally {
        delete process.env.INVOCATION_ID;
        restartService.setShutDown(null);
    }
});

test('every route of the service that changes something is audited (AES-22)', () => {
    // Not audited: checking a reset link changes nothing (the confirm that uses it is audited)
    const EXEMPT = new Set(['POST /password-reset/check']);
    const changing = [];
    for (const layer of router.stack) {
        if (!layer.route) continue;
        for (const method of Object.keys(layer.route.methods)) {
            if (['get', 'head', 'options'].includes(method)) continue;
            const handlers = layer.route.stack.map((entry) => entry.handle);
            changing.push({ name: `${method.toUpperCase()} ${layer.route.path}`, audit: handlers.findIndex((handle) => handle.auditAction), authorize: handlers.findIndex((handle) => handle.authorizes) });
        }
    }
    assert.ok(changing.length >= 8, `found ${changing.length}`);
    for (const route of changing) {
        if (EXEMPT.has(route.name)) continue;
        assert.ok(route.audit >= 0, `${route.name} has no audit`);
        if (route.authorize >= 0) assert.ok(route.authorize > route.audit, `${route.name} checks the role before its audit event`);
    }
});

// AES-21: every route of Odin's own API has a rule of who may use it; a new route without one fails here
test('every route of /api/service has a rule of who may use it', () => {
    // open to everybody, with the reason: what a client needs before signing in, and the lost-password flow
    const OPEN = new Set(['GET /info', 'POST /password-reset/request', 'POST /password-reset/check', 'POST /password-reset/confirm']);
    const missing = [];
    let count = 0;
    for (const layer of router.stack) {
        if (!layer.route) continue;
        for (const method of Object.keys(layer.route.methods)) {
            count++;
            const name = `${method.toUpperCase()} ${layer.route.path}`;
            if (!OPEN.has(name) && !layer.route.stack.some((entry) => entry.handle.authorizes)) missing.push(name);
        }
    }
    assert.ok(count >= 15, `found ${count} routes`);
    assert.deepEqual(missing, []);
});

test('the plugin routes are checked by the roles of their plugin', () => {
    const plugins = require('../services/pluginService/pluginService').createRouter();
    assert.ok(plugins.stack.some((layer) => layer.handle?.authorizes), 'the dispatcher is marked');
});

// The DS record at the parent is per zone like the zone itself (review of AES-36): a zone the user may not read is not found
httpTest('the parent DS check answers 404 for a zone the user may not read, without asking anything', async () => {
    for (const [who, zoneId] of [['granted', 'b'.repeat(24)], ['nobody', 'a'.repeat(24)], ['nobody', undefined]]) {
        const response = await fetch(`${baseUrl}/api/service/dnssec-parent${zoneId ? `?zoneId=${zoneId}` : ''}`, { headers: { authorization: `Bearer ${token(who)}` } });
        assert.equal(response.status, 404, `${who} ${zoneId}`);
    }
});
