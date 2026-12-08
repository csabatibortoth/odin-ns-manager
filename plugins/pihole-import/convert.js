// Only the DNS records of Pi-hole are taken over (local A / AAAA records and CNAMEs); nothing else of it.
// A CONVERTER, not a second importer: a Pi-hole Teleporter backup becomes a document of the import of the API
// (POST /api/backup/import), which checks every item as it checks a hand-made one. Nothing is written here, and
// nothing of the file is logged (names of a person's devices are personal data).

// Both generations of backups, told apart by their first bytes
const KINDS = [
    { id: 'pihole5', label: 'Pi-hole 5 (tar.gz)', magic: Buffer.from([0x1f, 0x8b]) },
    { id: 'pihole6', label: 'Pi-hole 6 (zip)', magic: Buffer.from([0x50, 0x4b, 0x03, 0x04]) },
];

const kindOf = (file) => KINDS.find(({ magic }) => file.subarray(0, magic.length).equals(magic)) ?? null;

// null: not a Pi-hole backup. The readers of the two formats come with AES-8: until then nothing is converted.
function convert(file) {
    const kind = kindOf(file);
    if (!kind) return null;
    return {
        document: { format: 'freya-ns-api-export', formatVersion: 1, data: {} },
        report: { kind: kind.id, label: kind.label, recognized: [], notes: ['This version of the plugin recognizes the backup, but does not read its content yet.'] },
    };
}

module.exports = { convert };
