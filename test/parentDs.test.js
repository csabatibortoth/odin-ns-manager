// The DS record at the parent against the keys of the zone (review of AES-34/36). The lookup is stubbed.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { check } = require('../services/serverService/parentDsService');

const ds = (tag, digest) => Buffer.concat([Buffer.from([tag >> 8, tag & 255, 13, 2]), Buffer.from(digest, 'hex')]);
const D1 = 'ab'.repeat(32);
const D2 = 'cd'.repeat(32);
const answer = (...records) => async () => ({ records: records.map((rdata) => ({ rdata })) });
const denied = (code) => async () => { throw Object.assign(new Error(code), { code }); };
const ours = [`100 13 2 ${D1.toUpperCase()}`, `200 13 2 ${D2.toUpperCase()}`];

test('every key has its DS record: ok; some: partial; none: missing', async () => {
    assert.equal((await check('a.test', ours, answer(ds(100, D1), ds(200, D2)))).state, 'ok');
    assert.equal((await check('a.test', ours, answer(ds(100, D1)))).state, 'partial');
    assert.equal((await check('a.test', ours, denied('ENODATA'))).state, 'missing');
});

test('a DS record that is none of ours is reported: the zone is broken for validating resolvers', async () => {
    const result = await check('a.test', ours, answer(ds(300, 'ef'.repeat(32))));
    assert.equal(result.state, 'other');
    assert.deepEqual(result.extra, [`300 13 2 ${'EF'.repeat(32)}`]);
    assert.equal((await check('a.test', ours, answer(ds(100, D1), ds(300, 'ef'.repeat(32))))).state, 'partial');
});

test('a parent that could not be asked is unknown, not missing', async () => {
    assert.equal((await check('a.test', ours, denied('ETIMEOUT'))).state, 'unknown');
});
