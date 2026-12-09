// The language of the interface (AES-99). The translate() of Athena UI does the work: its own texts come from athena-ui-js, ours from
// lang/<code>.js (keys start with "od."; a text that is missing in a language shows in English). Choosing a language reloads the page.
// What the server sends (error messages, log lines, names, the pages of plugins) is shown as it came. No t() at import time: the
// language is set at the start.
import { addMessages, getLocale, setLocale, translate } from '../vendor/athena-ui/i18n.js';
import en from './lang/en.js';

// The codes that have a catalogue in lang/, with the name each language has for itself
export const LANGUAGES = { en: 'English', hu: 'Magyar', de: 'Deutsch', fr: 'Français', es: 'Español', it: 'Italiano', pt: 'Português', nl: 'Nederlands', sv: 'Svenska', da: 'Dansk', nb: 'Norsk bokmål', pl: 'Polski', cs: 'Čeština', sk: 'Slovenčina', hr: 'Hrvatski', bs: 'Bosanski', cnr: 'Crnogorski', sr: 'Srpski', sl: 'Slovenščina', bg: 'Български', ru: 'Русский', uk: 'Українська', lt: 'Lietuvių', et: 'Eesti', fi: 'Suomi', ro: 'Română', ca: 'Català', tr: 'Türkçe', gl: 'Galego', mk: 'Македонски', el: 'Ελληνικά', lv: 'Latviešu', be: 'Беларуская', is: 'Íslenska', sq: 'Shqip', eu: 'Euskara', ga: 'Gaeilge', mt: 'Malti', cy: 'Cymraeg' };
const KEY = 'odin.language';

addMessages('en', en);
export const t = translate;
export const language = getLocale;

// The chosen language, else the first language of the browser that there is, else English. Only a code of the list, whatever is stored.
export function preferred(storage = globalThis.localStorage, wanted = globalThis.navigator?.languages ?? []) {
    try {
        const saved = storage.getItem(KEY);
        if (Object.hasOwn(LANGUAGES, saved ?? '')) return saved;
    } catch {
        // no storage: the language of the browser
    }
    return wanted.map((code) => String(code).toLowerCase().split('-')[0]).find((code) => Object.hasOwn(LANGUAGES, code)) ?? 'en';
}

export async function useLanguage(code = preferred()) {
    const use = Object.hasOwn(LANGUAGES, code) ? code : 'en';
    if (use !== 'en') {
        // English and Hungarian are built into Athena UI
        if (use !== 'hu') addMessages(use, (await import(`../vendor/athena-ui/locales/${use}.js`)).default);
        addMessages(use, (await import(`./lang/${use}.js`)).default);
    }
    setLocale(use);
    document.documentElement.lang = use;
}

export function chooseLanguage(code) {
    if (!Object.hasOwn(LANGUAGES, code)) return;
    try {
        localStorage.setItem(KEY, code);
    } catch {
        return; // it can not be remembered, so a reload would not change anything
    }
    location.reload();
}
