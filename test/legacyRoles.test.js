// AES-21 review: a role setting of an older version that names "user" (from the settings file or the environment)
// keeps its meaning: it is read as reader, by Odin's own checks too (/service/refused uses monitoringRoles).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const jwt = require('jsonwebtoken');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { after, test } = require('node:test');

for (const name of Object.keys(process.env)) if (name.startsWith('ODIN_') || name.startsWith('FREYA_')) delete process.env[name];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-legacy-roles-'));
const settingsFile = path.join(folder, 'settings.json');
fs.writeFileSync(settingsFile, JSON.stringify({ monitoringRoles: ['admin', 'user'], auditRoles: ['user'], dnsWriteRoles: ['admin', 'user'] }));
const signingKey = 'odin-legacy-roles-test-signing-key-not-used-elsewhere';
process.env.ODIN_SETTINGS_FILE = settingsFile;
process.env.ODIN_SECRET = signingKey;
process.env.ODIN_AUTH_ENABLED = 'true';
process.env.FREYA_LOG_FOLDER = path.join(folder, 'logs');
after(() => fs.rmSync(folder, { recursive: true, force: true }));

const stub = (request, exports) => {
    const file = require.resolve(request);
    require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
const reader = { _id: 'reader', username: 'qa-reader', role: 'reader', allZones: 'read', active: true, tokenVersion: 0 };
stub('freya-ns-api/model/mongoDB/userModel', { findById: (id) => ({ select: () => ({ lean: async () => (id === 'reader' ? reader : null) }) }) });
stub('freya-ns-api/model/mongoDB/authGuardModel', { exists: async () => false });
stub('../services/apiService/apiService', { logService: new Proxy({}, { get: () => () => {} }) });

test('role settings naming "user" in the settings file are read as reader', () => {
    const config = require('../config/config');
    assert.deepEqual([config.monitoringRoles, config.auditRoles, config.dnsWriteRoles], [['admin', 'reader'], ['reader'], ['admin', 'reader']]);
});

test('and from the environment', () => {
    const out = execFileSync(process.execPath, ['-e', "process.stdout.write(JSON.stringify(require('./config/config').monitoringRoles))"], {
        cwd: path.join(__dirname, '..'),
        env: { ...process.env, ODIN_MONITORING_ROLES: 'user' },
    });
    assert.deepEqual(JSON.parse(String(out)), ['reader']);
});

test('a reader gets into /service/refused with monitoringRoles ["admin", "user"]', async () => {
    process.env.FREYA_SECRET = signingKey;
    process.env.FREYA_AUTH_ENABLED = 'true';
    const express = require('express');
    const app = express();
    app.use('/api/service', require('../services/apiService/serviceRoutes').createRouter());
    const server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
        const token = jwt.sign({ tv: 0 }, signingKey, { subject: 'reader', expiresIn: '5m' });
        const res = await fetch(`http://127.0.0.1:${server.address().port}/api/service/refused`, { headers: { authorization: `Bearer ${token}` } });
        assert.notEqual(res.status, 403);
        assert.notEqual(res.status, 401);
    } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    }
});
