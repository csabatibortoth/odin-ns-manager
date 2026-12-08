// Only the DNS records of Pi-hole are taken over (local A / AAAA records and CNAMEs); nothing else of it.
// A CONVERTER, not a second importer: a Pi-hole Teleporter backup becomes a document of the import of the API
// (POST /api/backup/import), which checks every item as it checks a hand-made one. Nothing is written here, and
// nothing of the file is logged (names of a person's devices are personal data).
const net = require('node:net');

const { readEntry, BadBackup } = require('./zip');
const { stringList } = require('./toml');

const SETTINGS = 'etc/pihole/pihole.toml';
const MAX_SETTINGS = 5 * 1024 * 1024;
const MAX_RECORDS = 10000;

const isZip = (file) => file.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
const isGzip = (file) => file.subarray(0, 2).equals(Buffer.from([0x1f, 0x8b]));
const name = (text) => text.trim().toLowerCase().replace(/\.$/, '');

// "192.168.1.5 nas nas.lan": the address, then one name or more
function hostRecords(entry) {
    // never more parts than the limit needs to notice: one line may be megabytes
    const [address, ...names] = entry.split('#', 1)[0].trim().split(/\s+/, MAX_RECORDS + 2);
    const type = { 4: 'A', 6: 'AAAA' }[net.isIP(address)];
    if (!type || !names.length) return null;
    return names.map((owner) => ({ name: name(owner), type, data: { target: address } }));
}

// "alias,target" or "alias,target,ttl"
function cnameRecords(entry) {
    const parts = entry.split(',', 4).map((part) => part.trim());
    const ttl = parts.length === 3 && /^\d+$/.test(parts[2]) ? Number(parts.pop()) : undefined;
    if (parts.length !== 2 || !parts.every(Boolean)) return null;
    return [{ name: name(parts[0]), type: 'CNAME', data: { target: name(parts[1]) }, ...(ttl ? { ttl } : {}) }];
}

// null: not a backup of Pi-hole. BadBackup: one that can not be read.
function convert(file) {
    if (isGzip(file)) throw new BadBackup('This looks like a Pi-hole 5 backup (.tar.gz), which is not supported: only the .zip of Pi-hole 6');
    if (!isZip(file)) return null;
    const settings = readEntry(file, SETTINGS, MAX_SETTINGS);
    if (!settings) return null;
    const toml = settings.toString('utf8');

    const records = [];
    const notes = [];
    const read = (key, label, parse) => {
        const entries = stringList(toml, 'dns', key, MAX_RECORDS);
        let count = 0;
        for (const entry of entries) {
            const found = parse(entry);
            if (!found) {
                if (notes.length < 100) notes.push(`Not understood, and left out (${label}): ${entry.slice(0, 200)}`);
                continue;
            }
            if (records.length + found.length > MAX_RECORDS) throw new BadBackup(`The backup has more than ${MAX_RECORDS} records`);
            count += found.length;
            records.push(...found);
        }
        return { label, count };
    };
    const recognized = [read('hosts', 'Local DNS records (A, AAAA)', hostRecords), read('cnameRecords', 'Aliases (CNAME)', cnameRecords)];

    return {
        document: { format: 'freya-ns-api-export', formatVersion: 1, data: records.length ? { records } : {} },
        report: { kind: 'pihole6', label: 'Pi-hole 6', recognized, notes },
    };
}

module.exports = { convert, BadBackup };
