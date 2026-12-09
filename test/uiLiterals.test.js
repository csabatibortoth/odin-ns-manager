const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

// Values the code depends on must stay literals: a translated one works in English only
test('no translated text is used as a code value in the UI', () => {
    const dir = path.join(__dirname, '..', 'ui', 'js');
    for (const name of fs.readdirSync(dir).filter((file) => file.endsWith('.js'))) {
        const source = fs.readFileSync(path.join(dir, name), 'utf8');
        assert.doesNotMatch(source, /\b(blank|class|type):\s*t\('/, name);
    }
});
