// AES-22 review: the download of a block list that is due (Odin's own schedule) is audited before it starts, and
// does not start when its event can not be written. No database: freya's models and services are stubbed.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, test } = require('node:test');

for (const name of Object.keys(process.env)) if (name.startsWith('ODIN_')) delete process.env[name];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-block-audit-'));
process.env.ODIN_SETTINGS_FILE = path.join(folder, 'settings.json');

const stub = (request, exports) => {
    const file = require.resolve(request);
    require.cache[file] = { id: file, filename: file, loaded: true, exports };
};
const quiet = new Proxy({}, { get: () => () => {} });
stub('../services/apiService/apiService', { logService: quiet });

const LIST = { _id: 'list1', name: 'Ads', status: 'pending', refreshedAt: null, entryCount: 0, updatedAt: null };
const query = (result) => ({ select: () => ({ lean: async () => result, cursor: () => [][Symbol.iterator]() }) });
stub('freya-ns-api/model/mongoDB/manager', {
    BlockSettings: { ID: 'settings', findById: () => ({ lean: async () => ({ enabled: true, mode: 'NULL_IP' }) }) },
    BlockList: { find: () => query([LIST]) },
    BlockRule: { find: () => query([]) },
    BlockEntry: { find: () => ({ select: () => ({ lean: () => ({ cursor: () => (async function* none() {})() }) }) }) },
});
const downloads = [];
let downloadFails = false;
stub('freya-ns-api/services/blockingService/blockListService', {
    refreshList: async (id) => {
        downloads.push(id);
        if (downloadFails) {
            // as the real download does: the error is recorded with the list, and the list is answered
            Object.assign(LIST, { status: 'error', updatedAt: new Date(Date.now()) });
            return { id, status: 'error', lastError: 'getaddrinfo ENOTFOUND lists.example.invalid' };
        }
        // as the real download does: the list is not due any more
        Object.assign(LIST, { status: 'ok', refreshedAt: new Date(Date.now()), updatedAt: new Date(Date.now()), entryCount: 1 });
        return { id, status: 'ok' };
    },
});
const auditEvents = [];
stub('freya-ns-api/model/mongoDB/auditEventModel', {
    create: async (event) => {
        auditEvents.tries = (auditEvents.tries ?? 0) + 1;
        if (auditEvents.down) throw new Error('the audit store is down');
        const stored = { _id: String(auditEvents.length), ...event };
        auditEvents.push(stored);
        return stored;
    },
    updateOne: async ({ _id }, { $set }) => Object.assign(auditEvents[Number(_id)], $set),
});

const blockService = require('../services/serverService/blockService');
after(() => fs.rmSync(folder, { recursive: true, force: true }));
const auditService = require('freya-ns-api/services/auditService/auditService');
const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
    await auditService.settled();
};

test('a list that is due is downloaded only after its audit event is written', async () => {
    auditEvents.down = true;
    await blockService.sync();
    await settle();
    assert.deepEqual(downloads, [], 'no download without its event');
    const tries = auditEvents.tries;
    await blockService.sync();
    await settle();
    assert.equal(auditEvents.tries, tries, 'and no new try at once: it waits as after a failed download');

    auditEvents.down = false;
    const realNow = Date.now;
    Date.now = () => realNow() + 16 * 60_000; // after the pause of 15 minutes
    try {
        await blockService.sync();
        await settle();
    } finally {
        Date.now = realNow;
    }
    assert.deepEqual(downloads, ['list1']);
    const [event] = auditEvents;
    assert.deepEqual([event.action, event.outcome, event.actor.via, event.target.id, event.target.name, event.details.trigger], ['blocklist.refresh', 'ok', 'system', 'list1', 'Ads', 'schedule']);
});

test('a scheduled download that fails is audited as failed, without its error', async () => {
    auditEvents.length = 0;
    downloadFails = true;
    Object.assign(LIST, { status: 'pending', refreshedAt: null, updatedAt: null });
    const realNow = Date.now;
    Date.now = () => realNow() + 40 * 60_000; // past the pause of the first test
    try {
        await blockService.sync();
        await settle();
    } finally {
        Date.now = realNow;
    }
    const [event] = auditEvents;
    assert.deepEqual([event.action, event.outcome, event.target.id], ['blocklist.refresh', 'failed', 'list1']);
    assert.ok(!JSON.stringify(auditEvents).includes('ENOTFOUND'), 'the error stays with the list');
});
