// Only what is needed of pihole.toml: a list of texts of one table, e.g. dns.hosts. Not a TOML parser.
const { BadBackup } = require('./zip');

const ESCAPES = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', '"': '"', '\\': '\\' };
// a comment, a text in double or single quotes, a separator; anything else is not expected in such a list
const TOKEN = /\s+|#[^\n]*|"((?:[^"\\\n]|\\.)*)"|'([^'\n]*)'|,|(\])/y;

const unescape = (text) => text.replace(/\\(u[0-9a-fA-F]{4}|.)/g, (all, code) => (code.length > 1 ? String.fromCharCode(parseInt(code.slice(1), 16)) : ESCAPES[code] ?? all));

// The texts of `key = [ ... ]` in [table]; [] when it is not there.
function stringList(toml, table, key, max = Infinity) {
    const header = /^[ \t]*\[([^\]\n]+)\][ \t]*(?:#.*)?$/gm;
    let match;
    while ((match = header.exec(toml)) && match[1].trim() !== table);
    if (!match) return [];
    const start = header.lastIndex;
    // up to the next table; a line of a list never looks like a header
    const next = header.exec(toml);
    const body = toml.slice(start, next ? next.index : toml.length);

    const found = new RegExp(`^[ \\t]*${key}[ \\t]*=[ \\t]*\\[`, 'm').exec(body);
    if (!found) return [];
    const values = [];
    TOKEN.lastIndex = found.index + found[0].length;
    let token;
    while ((token = TOKEN.exec(body))) {
        if (token[3]) return values;
        if (token[1] !== undefined) values.push(unescape(token[1]));
        else if (token[2] !== undefined) values.push(token[2]);
        if (values.length > max) throw new BadBackup(`The list ${table}.${key} of pihole.toml has more than ${max} entries`);
    }
    throw new BadBackup(`The list ${table}.${key} of pihole.toml can not be read`);
}

module.exports = { stringList };
