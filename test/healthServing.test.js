// Health checks (AES-43): what the name server answers. freya-ns-api's health check service writes the state of an address
// and raises the serial when the answers change; Odin builds the zone with the `down` addresses left out, all of them
// answered when all are down (fail open), and a state that names another address (DynDNS replaced it) ignored. Needs
// MongoDB (ODIN_TEST_MONGO) and freya-ns-api 2.20.0 or later; skipped otherwise. In-process.
process.env.FREYA_LOGGING_ENABLED = 'false';
const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const mongoose = require('mongoose');

const MONGO = process.env.ODIN_TEST_MONGO || 'mongodb://127.0.0.1:27017';
const DB = `odin_test_health_serving_${process.pid}`;
let up = false;
let hasHealth = true;
let zones, Zone, Record, freyaZones;

before(async () => {
    try {
        require.resolve('freya-ns-api/services/healthCheckService/serving');
    } catch {
        hasHealth = false;
        return;
    }
    try {
        await mongoose.connect(`${MONGO}/${DB}`, { serverSelectionTimeoutMS: 1500 });
        up = true;
    } catch {
        return;
    }
    zones = require('../services/serverService/zoneService');
    Zone = require('freya-ns-api/model/mongoDB/zoneModel');
    Record = require('freya-ns-api/model/mongoDB/recordModel');
    freyaZones = require('freya-ns-api/services/dnsService/zoneService');
    await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
});

after(async () => {
    if (up) await mongoose.connection.dropDatabase();
    if (mongoose.connection.readyState) await mongoose.disconnect();
});

const addresses = (name, owner) => zones.transferZone(name).records
    .filter(({ name: recordName, record }) => recordName === owner && record.constructor?.name === 'A')
    .map(({ record }) => record.address ?? record.target)
    .sort();

test('a down address is left out; all down: all are answered; a state about another address is ignored', async (t) => {
    if (!hasHealth) return t.skip('freya-ns-api without health checks');
    if (!up) return t.skip('no MongoDB');
    const name = 'health.example';
    const www = `www.${name}`;
    const zone = await Zone.create({ name, ttl: 3600, active: true, soa: { host: `ns1.${name}`, admin: `hostmaster.${name}`, serial: 1, refresh: 3600, retry: 600, expire: 604800, ttl: 3600 } });
    await Record.create({ zone: zone._id, name, type: 'NS', data: { target: `ns1.${name}` } });
    const a = await Record.create({ zone: zone._id, name: www, type: 'A', data: { target: '192.0.2.1' } });
    const b = await Record.create({ zone: zone._id, name: www, type: 'A', data: { target: '192.0.2.2' } });
    await zones.refresh();
    assert.deepEqual(addresses(name, www), ['192.0.2.1', '192.0.2.2']);

    const down = (record, address = record.data.target) => Record.updateOne({ _id: record._id }, { $set: { health: { state: 'down', address, reason: 'timeout', since: new Date(), checkedAt: new Date() } } });
    await down(a);
    await freyaZones.bumpSerial(zone._id);
    await zones.refresh();
    assert.deepEqual(addresses(name, www), ['192.0.2.2'], 'the down address is not answered');

    await down(b);
    await freyaZones.bumpSerial(zone._id);
    await zones.refresh();
    assert.deepEqual(addresses(name, www), ['192.0.2.1', '192.0.2.2'], 'all down: all are answered (fail open)');

    // DynDNS replaced the address of a: its old state is about 192.0.2.1, not about the new address
    await Record.updateOne({ _id: a._id }, { $set: { 'data.target': '192.0.2.3' } });
    await freyaZones.bumpSerial(zone._id);
    await zones.refresh();
    assert.deepEqual(addresses(name, www), ['192.0.2.3'], 'the new address is unknown (served); b stays down');
});

test('a secondary zone (a copy of another server) is answered as transferred: a health state in it filters nothing', async (t) => {
    if (!hasHealth) return t.skip('freya-ns-api without health checks');
    if (!up) return t.skip('no MongoDB');
    const name = 'copy-health.example';
    const www = `www.${name}`;
    const zone = await Zone.create({ name, ttl: 3600, active: true, secondary: { primary: '192.0.2.53' }, soa: { host: `ns1.${name}`, admin: `hostmaster.${name}`, serial: 1, refresh: 3600, retry: 600, expire: 604800, ttl: 3600 } });
    await Record.create({ zone: zone._id, name, type: 'NS', data: { target: `ns1.${name}` } });
    const a = await Record.create({ zone: zone._id, name: www, type: 'A', data: { target: '192.0.2.1' } });
    await Record.create({ zone: zone._id, name: www, type: 'A', data: { target: '192.0.2.2' } });
    await Record.updateOne({ _id: a._id }, { $set: { health: { state: 'down', address: '192.0.2.1', reason: 'timeout', since: new Date(), checkedAt: new Date() } } });
    await zones.refresh();
    assert.deepEqual(addresses(name, www), ['192.0.2.1', '192.0.2.2']);
});
