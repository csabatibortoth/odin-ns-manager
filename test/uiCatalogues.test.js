const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

// A catalogue that does not load leaves its language in English without any visible error
test('every language catalogue loads and matches the English keys and placeholders', async () => {
    const dir = path.join(__dirname, '..', 'ui', 'js', 'lang');
    const load = async (file) => (await import(pathToFileURL(path.join(dir, file)).href)).default;
    const en = await load('en.js');
    const names = (value) => [...new Set(JSON.stringify(value).match(/\{[a-zA-Z]+\}/g) || [])].sort();
    for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.js'))) {
        const catalogue = await load(file);
        assert.deepEqual(Object.keys(catalogue).sort(), Object.keys(en).sort(), file);
        for (const key of Object.keys(en)) assert.deepEqual(names(catalogue[key]), names(en[key]), `${file} ${key}`);
    }
});
