// Conditional forwarding (AES-44): a domain that is asked of its own servers instead of the default upstream.
//
// A rule is one entry of the setting nsForwardRules: `corp.example=10.0.0.53;10.0.0.54` (the servers are tried in turn,
// as the default upstream is) or `10.in-addr.arpa=192.168.1.1`. The rule of the most specific domain that holds the
// name decides; the zones of this server itself come first and are never forwarded.
const net = require('net');
const { domainToASCII } = require('url');
const { Resolver } = require('dns');

const MAX_RULES = 100;
const MAX_SERVERS = 8;
const MAX_CLAIMED = 4; // names a wrong entry may hold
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
    for (const entry of entries) {
        const rule = parse(entry);
        if (rule.error) return rule.error;
        if (seen.has(rule.domain)) return `${rule.domain} has two rules: put its servers into one, separated by ;`;
        seen.add(rule.domain);
    }
    return true;
}

// The rules of a list of entries as { rules, problems }: rules is a Map domain -> servers. Values that come from the environment or
// the settings file are not checked when they are read (only a change through the API is), so this fails CLOSED (AES-44 review):
// an entry whose domain can be read still claims it, with the servers that are valid and none when no server is, and a name under it
// then fails instead of going to the default upstream, where a private name must never go. Only an entry whose domain can not be
// read at all (it has no name in it) is left out; problems says so, and what to fix.
function toMap(entries) {
    const rules = new Map();
    const problems = [];
    for (const entry of entries) {
        if (typeof entry !== 'string') {
            problems.push(`an entry that is not text (${entry === null ? 'null' : typeof entry}) is left out`);
            continue;
        }
        const parsed = parse(entry);
        if (!parsed.error) {
            if (rules.has(parsed.domain)) problems.push(`${parsed.domain} has two rules: the first is used`);
            else rules.set(parsed.domain, parsed.servers);
            continue;
        }
        const at = String(entry).indexOf('=');
        // The domains of a wrong entry: every name in the part before the = (all of the entry when there is none), so that quotes, a
        // scheme, an international name or a mistyped separator ("\"corp.example\"=...", "büro.example=...", "corp.example 10.0.0.53")
        // still hold the suffix. Addresses are not names. An entry with no name in it can not hold anything and is left out.
        const lead = at < 0 ? String(entry) : String(entry).slice(0, at);
        const names = [...new Set(lead.split(/[\s"'`<>()[\]{}=,;:/\\|]+/).map((piece) => ascii(piece.replace(/^(\*\.)+/, ''))).filter((name) => DOMAIN.test(name) && !net.isIP(name)))].slice(0, MAX_CLAIMED);
        if (!names.length) {
            problems.push(`${parsed.error}: left out (it has no domain name)`);
            continue;
        }
        const valid = at < 0 ? [] : String(entry).slice(at + 1).split(';').map((server) => server.trim()).filter(isServer).slice(0, MAX_SERVERS);
        problems.push(`${parsed.error}: ${valid.length ? 'only its valid servers are used' : 'the names below it fail until it is fixed'}`);
        for (const domain of names) if (!rules.has(domain)) rules.set(domain, valid);
    }
    return { rules, problems };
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
