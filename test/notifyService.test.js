'use strict';

// AES-28 review #2: a NOTIFY answer completes only the NOTIFY it answers: the same id, address and port, and the same
// question (RFC 1996 3.6). Two zones notified at once with the same id: the answer for one does not stop the retries
// of the other.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const dgram = require('node:dgram');
const { after, test } = require('node:test');

const config = require('../config/config');
const notifyService = require('../services/serverService/notifyService');

const logged = [];
const log = {
    addInfoLogBasicInfoEntry: (...parts) => logged.push(['info', parts.join('')]),
    addErrorLogErrorEntry: (...parts) => logged.push(['error', parts.join('')]),
};
notifyService.configure({ retries: [100, 100, 100], log });
after(() => notifyService.stop());

const nameOf = (message) => {
    const labels = [];
    for (let at = 12; message[at] !== 0; at += message[at] + 1) labels.push(message.toString('ascii', at + 1, at + 1 + message[at]));
    return labels.join('.');
};

test('the answer for one zone does not complete the NOTIFY of another zone with the same id', async () => {
    const secondary = dgram.createSocket('udp4');
    const received = [];
    secondary.on('message', (message, from) => {
        received.push(nameOf(message));
        // answers only b.test; its id is the one a.test has too
        if (nameOf(message) !== 'b.test') return;
        const reply = Buffer.from(message);
        reply[2] |= 0x80;
        secondary.send(reply, from.port, from.address);
    });
    await new Promise((resolve) => secondary.bind(0, '127.0.0.1', resolve));
    config.nsNotifyTargets = [`127.0.0.1:${secondary.address().port}`];

    const randomInt = crypto.randomInt;
    crypto.randomInt = () => 7; // the same id for both
    try {
        const results = await notifyService.notify(['a.test', 'b.test']);
        assert.deepEqual(results, ['failed', 'answered']);
    } finally {
        crypto.randomInt = randomInt;
        secondary.close();
    }
    // a.test was sent four times (the answers of b.test did not stop it), b.test once
    assert.equal(received.filter((zone) => zone === 'a.test').length, 4);
    assert.equal(received.filter((zone) => zone === 'b.test').length, 1);
    assert.ok(logged.some(([level, text]) => level === 'error' && /NOTIFY a\.test .*no answer after 4 tries/.test(text)));
    assert.ok(logged.some(([level, text]) => level === 'info' && /NOTIFY b\.test .*answered/.test(text)));
});

test('the targets: an address, address:port, [IPv6]:port; nothing else', () => {
    assert.deepEqual(notifyService.parseTarget('192.0.2.1'), { address: '192.0.2.1', port: 53, family: 4 });
    assert.deepEqual(notifyService.parseTarget('192.0.2.1:5353'), { address: '192.0.2.1', port: 5353, family: 4 });
    assert.deepEqual(notifyService.parseTarget('[2001:db8::1]:5353'), { address: '2001:db8::1', port: 5353, family: 6 });
    assert.deepEqual(notifyService.parseTarget('2001:db8::1'), { address: '2001:db8::1', port: 53, family: 6 });
    assert.deepEqual(notifyService.parseTarget('[2001:db8::1]'), { address: '2001:db8::1', port: 53, family: 6 });
    for (const bad of ['ns1.example.test', '192.0.2.1:0', '192.0.2.1:70000', '[ns1.example.test]:53', '']) assert.equal(notifyService.parseTarget(bad), null, bad);
});
