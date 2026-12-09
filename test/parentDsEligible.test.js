// AES-44 review: the DS question of the DNSSEC card names the zone, so it is only asked for a zone that is listed as public.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { after, test } = require('node:test');

for (const name of Object.keys(process.env)) if (name.startsWith('ODIN_')) delete process.env[name];
const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'odin-ds-'));
fs.writeFileSync(path.join(folder, 'settings.json'), '{}');
process.env.ODIN_SETTINGS_FILE = path.join(folder, 'settings.json');
const config = require('../config/config');
const parentDs = require('../services/serverService/parentDsService');

after(() => fs.rmSync(folder, { recursive: true, force: true }));

test('nothing is asked by default; a listed zone and the zones below it; * for all but the private endings and the forwarded domains', async () => {
    assert.equal(parentDs.eligible('example.org'), false, 'nothing is asked by default');
    const refused = await parentDs.check('example.org', []);
    assert.equal(refused.state, 'unknown');
    assert.equal(refused.error, 'ENOTPUBLIC');
    config.update({ nsParentDsZones: ['example.org'] });
    assert.equal(parentDs.eligible('example.org'), true);
    assert.equal(parentDs.eligible('shop.example.org'), true);
    assert.equal(parentDs.eligible('notexample.org'), false);
    assert.equal(parentDs.eligible('corp.example.net'), false);
    config.update({ nsParentDsZones: ['*'], nsForwardRules: ['fwd.example.net=127.0.0.1:9'] });
    assert.equal(parentDs.eligible('example.net'), true);
    assert.equal(parentDs.eligible('shop.lan'), false, 'a private ending');
    assert.equal(parentDs.eligible('1.168.192.in-addr.arpa'), false);
    assert.equal(parentDs.eligible('fwd.example.net'), false, 'the domain of a forwarding rule');
    assert.equal(parentDs.eligible('www.fwd.example.net'), false);
});

test('the setting refuses what is not a zone name', () => {
    assert.throws(() => config.update({ nsParentDsZones: ['not a zone'] }), (err) => /zone names/.test(err.details.nsParentDsZones));
});
