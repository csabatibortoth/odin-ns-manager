// AES-21: Odin starts freya itself, so it must run freya's start-up preparation of the roles (counting the admins,
// "user" -> reader, the zone access of older users) before the first admin. 2.13.0 did not: on an upgraded server
// every admin acted as a reader. (The real upgrade was checked against a database as 2.12.0 left it.)
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

test('the start of the management API prepares the roles before the first admin', () => {
    const source = fs.readFileSync(path.join(__dirname, '../services/apiService/apiService.js'), 'utf8');
    const prepare = source.indexOf('await userService.prepareRoles()');
    const firstAdmin = source.indexOf('await userService.ensureDefaultAdmin()');
    assert.ok(prepare > 0, 'prepareRoles() is called');
    assert.ok(firstAdmin > prepare, 'before ensureDefaultAdmin()');
    assert.equal(typeof require('freya-ns-api/services/userService/userService').prepareRoles, 'function', 'the installed freya has it');
});
