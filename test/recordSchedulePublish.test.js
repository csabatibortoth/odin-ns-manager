// A scheduled switch (AES-42) is published by the name server even when it reads the zone in the middle of the switch:
// freya-ns-api's schedule changes the record first, then raises the serial, then clears the time. Odin's zone loader is
// made to read the zone between the change and the serial (a refresh forced inside the serial step): it keeps the copy
// of the old serial, which is the same as what a secondary holds at that serial; after the serial it serves the change
// under the new serial and reports it (NOTIFY to the secondaries). With a serial step that fails once, nothing is
// published until the next run publishes it. Needs MongoDB (ODIN_TEST_MONGO); skipped without it. In-process.
process.env.FREYA_LOGGING_ENABLED = 'false';
const assert = require('node:assert/strict');
const { after, before, test } = require('node:test');
const mongoose = require('mongoose');

const MONGO = process.env.ODIN_TEST_MONGO || 'mongodb://127.0.0.1:27017';
const DB = `odin_test_schedule_publish_${process.pid}`;
let up = false;
let zones, Zone, Record, freyaZones, schedule;

before(async () => {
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
    schedule = require('freya-ns-api/services/recordScheduleService/recordScheduleService');
    await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
});

after(async () => {
    if (up) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
});

const served = (name) => {
    const copy = zones.transferZone(name);
    return { serial: copy.serial, a: copy.records.filter(({ record }) => record.constructor?.name === 'A' || record.type === 'A' || record.address).length };
};

test('a refresh between the change and the serial keeps the old copy; the serial publishes the change; a failed serial is published by the next run', async (t) => {
    if (!up) return t.skip('no MongoDB');
    const name = 'publish.example';
    const zone = await Zone.create({ name, ttl: 3600, active: true, soa: { host: `ns1.${name}`, admin: `hostmaster.${name}`, serial: 1, refresh: 3600, retry: 600, expire: 604800, ttl: 3600 } });
    await Record.create({ zone: zone._id, name, type: 'NS', data: { target: `ns1.${name}` } });
    const record = await Record.create({ zone: zone._id, name: `www.${name}`, type: 'A', data: { target: '192.0.2.90' }, activeUntil: new Date(Date.now() + 60000) });
    const changed = [];
    zones.onSerialChange((names) => changed.push(...names));
    await zones.refresh();
    const before = served(name);
    assert.equal(before.a, 1, 'served before the end');

    const original = freyaZones.bumpSerial;
    const between = [];
    let fail = true;
    freyaZones.bumpSerial = async (id) => {
        // the name server reads the zone now: the record is off already, the serial not yet raised
        await zones.refresh();
        between.push({ ...served(name), stored: (await Record.findById(record._id).lean()).active });
        if (fail) {
            fail = false;
            throw new Error('injected failure');
        }
        return original(id);
    };
    const at = new Date(Date.now() + 5 * 60000);
    try {
        assert.equal((await schedule.applyDue(at)).failed, 1);
        await zones.refresh();
        assert.deepEqual(served(name), before, 'not published: the old copy at the old serial, the same as a secondary has');
        assert.ok((await Record.findById(record._id).lean()).activeUntil, 'the time stays for the next run');
        changed.length = 0;
        assert.equal((await schedule.applyDue(at)).count, 1);
    } finally {
        freyaZones.bumpSerial = original;
    }
    assert.deepEqual(between, [{ ...before, stored: false }, { ...before, stored: false }], 'between the change and the serial: the old copy');
    await zones.refresh();
    const now = served(name);
    assert.ok(now.serial > before.serial, 'a new serial');
    assert.equal(now.a, 0, 'the record is not served any more');
    assert.ok(changed.includes(name), 'the new serial is reported: the secondaries are told (NOTIFY) and transfer the change');
});
