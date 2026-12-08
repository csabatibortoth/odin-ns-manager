// AES-103: no publicly known signing key. Without ODIN_SECRET (or with the old default "Test") a random one is made at every start.
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const os = require('node:os');

const read = (secret) => {
    const env = { ...process.env, ODIN_SETTINGS_FILE: path.join(os.tmpdir(), 'odin-no-settings-file.json') };
    delete env.ODIN_SECRET;
    if (secret !== undefined) env.ODIN_SECRET = secret;
    const code = 'const c = require("./config/config"); console.log(JSON.stringify([c.secret, c.secretIsPrivate]))';
    return JSON.parse(execFileSync(process.execPath, ['-e', code], { cwd: path.join(__dirname, '..'), env, encoding: 'utf8' }));
};

test('without a key of its own the server signs with a random one', () => {
    for (const unset of [undefined, 'Test']) {
        const [secret, isPrivate] = read(unset);
        assert.match(secret, /^[0-9a-f]{64}$/, `ODIN_SECRET=${unset}`);
        assert.equal(isPrivate, false);
    }
    assert.notEqual(read()[0], read()[0], 'another one at every start');
});

test('a key that is set is used', () => {
    assert.deepEqual(read('a-key-of-this-test'), ['a-key-of-this-test', true]);
});
