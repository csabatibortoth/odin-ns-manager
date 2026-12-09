// Conditional forwarding (AES-44): a domain that is asked of its own servers instead of the default upstream.
//
// A rule is one entry of the setting nsForwardRules: `corp.example=10.0.0.53;10.0.0.54` (the servers are tried in turn,
// as the default upstream is) or `10.in-addr.arpa=192.168.1.1`. The rule of the most specific domain that holds the
// name decides; the zones of this server itself come first and are never forwarded.
const { domainToASCII } = require('url');
const { Resolver } = require('dns');

const MAX_RULES = 100;
const MAX_SERVERS = 8;
const LABEL = '[a-z0-9_](?:[a-z0-9_-]{0,61}[a-z0-9_])?';
const DOMAIN = new RegExp(`^(?=.{1,253}$)${LABEL}(?:\\.${LABEL})*$`, 'i');

const isServer = (value) => {
    try {
        new Resolver().setServers([value]);
        return true;
    } catch {
        return false;
    }
};

// A name as the queries carry it: lower case, without the final dot, an international name (büro.example) in its xn-- form
const ascii = (name) => domainToASCII(String(name).trim().replace(/\.$/, '')).toLowerCase();

// { domain, servers } for an entry, or { error } saying what is wrong with it
function parse(entry) {
    const at = String(entry).indexOf('=');
    if (at < 0) return { error: `"${entry}" must be domain=server, e.g. corp.example=10.0.0.53` };
    const domain = ascii(entry.slice(0, at));
    const servers = entry.slice(at + 1).split(';').map((server) => server.trim()).filter(Boolean);
    if (!DOMAIN.test(domain)) return { error: `"${domain}" is not a domain name` };
    if (!servers.length) return { error: `${domain} has no server` };
    if (servers.length > MAX_SERVERS) return { error: `${domain} has more than ${MAX_SERVERS} servers` };
    const bad = servers.find((server) => !isServer(server));
    if (bad) return { error: `"${bad}" is not an IP address (with an optional port) in the rule of ${domain}` };
    return { domain, servers };
}

// The check of the setting: true, or the reason
function check(entries) {
    if (entries.length > MAX_RULES) return `at most ${MAX_RULES} rules`;
    const seen = new Set();
    if (!Array.isArray(entries)) return 'must be a list of rules';
    for (const entry of entries) {
        const rule = typeof entry === 'string' ? parse(entry) : { error: 'an entry is not text' };
        if (rule.error) return rule.error;
        if (seen.has(rule.domain)) return `${rule.domain} has two rules: put its servers into one, separated by ;`;
        seen.add(rule.domain);
    }
    return true;
}

// The rules of a list of entries as a Map domain -> servers. Only for a list that check() accepts: a list with ANY wrong entry is
// not used at all (the setting is unreadable and every forwarded name fails, AES-44 review). Salvaging what can be read of a wrong
// entry kept leaving a way for a private name to reach the default upstream, so nothing is salvaged.
function toMap(entries) {
    const rules = new Map();
    for (const entry of entries) {
        const rule = typeof entry === 'string' ? parse(entry) : { error: 'not text' };
        if (!rule.error && !rules.has(rule.domain)) rules.set(rule.domain, rule.servers);
    }
    return rules;
}

// The domain of the rules that holds the name, the longest one; undefined when none does. A domain holds itself and
// everything below it, at a label border (corp.example does not hold notcorp.example).
function match(rules, name) {
    let rest = String(name).toLowerCase().replace(/\.$/, '');
    while (rest) {
        if (rules.has(rest)) return rest;
        const dot = rest.indexOf('.');
        if (dot < 0) break;
        rest = rest.slice(dot + 1);
    }
    return undefined;
}

module.exports = { parse, check, toMap, match, MAX_RULES };
