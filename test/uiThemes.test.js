// Every theme of the interface is complete (AES-124: the Console theme showed the raw key "od.theme.console" on the Account page):
// it has a name and a description in every language, a light and a dark block of colours, and theme-boot.js knows its default mode.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const UI = path.join(__dirname, '..', 'ui');
const read = (...parts) => fs.readFileSync(path.join(UI, ...parts), 'utf8');
const themes = [...read('js', 'theme.js').matchAll(/\{ id: '([a-z]+)', name: '[^']+', description: '[^']+'(, defaultMode: '(dark|light)')? \}/g)]
    .map((m) => ({ id: m[1], defaultMode: m[3] || null }));

test('the themes are found in theme.js', () => {
    assert.ok(themes.length >= 5, 'default, aesir, norse, bridge and console');
    assert.ok(themes.some((theme) => theme.id === 'console'));
});

test('every theme has a light and a dark block in themes.css', () => {
    const css = read('css', 'themes.css');
    for (const { id } of themes) {
        if (id === 'default') continue; // the default is :root and :root[data-theme="default"]
        for (const mode of ['light', 'dark']) assert.ok(css.includes(`:root[data-theme="${id}"][data-mode="${mode}"]`), `${id} ${mode}`);
    }
});

test('every theme has a name and a description in every language', () => {
    const folder = path.join(UI, 'js', 'lang');
    for (const file of fs.readdirSync(folder).filter((name) => name.endsWith('.js'))) {
        const text = fs.readFileSync(path.join(folder, file), 'utf8');
        for (const { id } of themes) {
            assert.ok(new RegExp(`"od\\.theme\\.${id}": "[^"]+"`).test(text), `${file}: od.theme.${id}`);
            assert.ok(new RegExp(`"od\\.theme\\.${id}-about": "[^"]+"`).test(text), `${file}: od.theme.${id}-about`);
        }
    }
});

test('theme-boot.js knows the themes that are dark until a mode is chosen', () => {
    const boot = read('js', 'theme-boot.js');
    for (const { id, defaultMode } of themes.filter((theme) => theme.defaultMode === 'dark')) assert.ok(boot.includes(`theme === '${id}'`), id);
});
