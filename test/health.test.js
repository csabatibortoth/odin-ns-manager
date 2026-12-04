// GET /health (AES-57): the DNS sockets, the database and the HTTPS certificate; 200 for ok and warn, 503 for fail,
// nothing about the server in the answer, and the checks are kept for 5 seconds.
// The database part needs MongoDB on 127.0.0.1:27017 (or ODIN_TEST_MONGO); without it those tests are skipped.
process.env.FREYA_LOGGING_ENABLED = 'false';
const assert = require('node:assert/strict');
const { after, before, beforeEach, test } = require('node:test');
const express = require('express');
const mongoose = require('mongoose');

const health = require('../services/serverService/healthService');
const certificateService = require('freya-ns-api/services/certificateService/certificateService');

const MONGO = process.env.ODIN_TEST_MONGO || 'mongodb://127.0.0.1:27017';
const DB = `odin_test_health_${process.pid}`;
const realStatus = certificateService.status;
let certificate = null; // what the certificate service says in a test
let up = false;

before(async () => {
    certificateService.status = () => (certificate ? { enabled: true, certificate } : { enabled: false, certificate: null });
});
after(async () => {
    certificateService.status = realStatus;
    if (up) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
});
beforeEach(() => {
    certificate = null;
    health.setListening('udp', true);
    health.setListening('tcp', true);
    health.reset();
});

async function connect() {
    if (up) return true;
    try {
        await mongoose.connect(`${MONGO}/${DB}`, { serverSelectionTimeoutMS: 1500 });
        up = true;
    } catch {
        up = false;
    }
    return up;
}

async function ask(config = { nsTcpEnabled: true }) {
    const app = express();
    app.get('/health', health.handler(config));
    const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
    try {
        const res = await fetch(`http://127.0.0.1:${server.address().port}/health`);
        return { status: res.status, cache: res.headers.get('cache-control'), body: await res.json() };
    } finally {
        server.closeAllConnections();
        await new Promise((resolve) => server.close(resolve));
    }
}

test('without the database: fail, 503', async () => {
    await mongoose.disconnect();
    up = false;
    const res = await ask();
    assert.equal(res.status, 503);
    assert.deepEqual(res.body, { status: 'fail', checks: { dns: { udp: true, tcp: true }, database: false, certificate: null } });
    assert.equal(res.cache, 'no-store');
});

test('everything up: ok, 200, and nothing about the server in the answer', async (t) => {
    if (!(await connect())) return t.skip('no MongoDB');
    const res = await ask();
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, { status: 'ok', checks: { dns: { udp: true, tcp: true }, database: true, certificate: null } });
    assert.deepEqual(Object.keys(res.body).sort(), ['checks', 'status'], 'no version, name or address');
});

test('a DNS socket down is a fail; TCP switched off is not checked', async (t) => {
    if (!(await connect())) return t.skip('no MongoDB');
    health.setListening('tcp', false);
    assert.equal((await ask()).status, 503);
    health.reset();
    const off = await ask({ nsTcpEnabled: false });
    assert.equal(off.status, 200);
    assert.equal(off.body.checks.dns.tcp, null);
    health.setListening('udp', false);
    assert.equal((await ask({ nsTcpEnabled: false })).status, 503);
});

test('the certificate: warn within 14 days (still 200), fail once expired', async (t) => {
    if (!(await connect())) return t.skip('no MongoDB');
    certificate = { daysLeft: 60 };
    assert.equal((await ask()).body.status, 'ok');
    health.reset();
    certificate = { daysLeft: health.CERTIFICATE_WARN_DAYS - 1 };
    const warn = await ask();
    assert.deepEqual([warn.status, warn.body.status, warn.body.checks.certificate], [200, 'warn', { daysLeft: 13 }]);
    health.reset();
    certificate = { daysLeft: -1 };
    const expired = await ask();
    assert.deepEqual([expired.status, expired.body.status], [503, 'fail']);
});

test('the checks are kept for 5 seconds; a socket that closes is told at once', async (t) => {
    if (!(await connect())) return t.skip('no MongoDB');
    assert.equal((await ask()).status, 200);
    certificate = { daysLeft: -1 }; // not seen yet: the answer is kept
    assert.equal((await ask()).status, 200);
    health.setListening('udp', false); // clears the kept answer
    assert.equal((await ask()).status, 503);
});

// AES-57 review: one probe at a time, and a probe that a socket change overtook is not published
test('requests during a probe share it: one database ping for many requests', async (t) => {
    if (!(await connect())) return t.skip('no MongoDB');
    health.setListening('udp', true);
    const db = mongoose.connection.db;
    const original = db.admin;
    let pings = 0;
    db.admin = () => ({ ping: async () => { pings++; await new Promise((resolve) => setTimeout(resolve, 100)); return { ok: 1 }; } });
    try {
        health.reset();
        const results = await Promise.all(Array.from({ length: 20 }, () => health.check({ tcpEnabled: false })));
        assert.equal(pings, 1);
        assert.ok(results.every((result) => result.status === 'ok'));
    } finally {
        db.admin = original;
    }
});

test('a socket that closes during a probe: the probe is not published, the answer is fail', async (t) => {
    if (!(await connect())) return t.skip('no MongoDB');
    health.setListening('udp', true);
    const db = mongoose.connection.db;
    const original = db.admin;
    let release;
    let pings = 0;
    db.admin = () => ({ ping: () => { pings++; return pings === 1 ? new Promise((resolve) => { release = () => resolve({ ok: 1 }); }) : Promise.resolve({ ok: 1 }); } });
    try {
        health.reset();
        const pending = health.check({ tcpEnabled: false });
        await new Promise((resolve) => setImmediate(resolve));
        health.setListening('udp', false); // while the first probe waits for the database
        release();
        assert.equal((await pending).status, 'fail', 'the waiting request gets the new state');
        assert.equal((await health.check({ tcpEnabled: false })).status, 'fail', 'and no stale ok was kept');
    } finally {
        db.admin = original;
        health.setListening('udp', true);
    }
});
