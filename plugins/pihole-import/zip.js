// Reads ONE named entry of a zip, in memory. Nothing is extracted and no name of the archive is used as a path.
const zlib = require('node:zlib');

const MAX_ENTRIES = 1000;
const END = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;

class BadBackup extends Error {}

function readEntry(zip, wanted, maxSize) {
    // the end record is at the end, before a comment of at most 64 KiB
    let end = zip.length - 22;
    while (end >= 0 && end > zip.length - 22 - 65536 && zip.readUInt32LE(end) !== END) end -= 1;
    if (end < 0 || zip.readUInt32LE(end) !== END) throw new BadBackup('The zip file is damaged');
    const entries = zip.readUInt16LE(end + 10);
    if (entries > MAX_ENTRIES) throw new BadBackup('The zip file has too many entries');

    let at = zip.readUInt32LE(end + 16);
    for (let i = 0; i < entries; i += 1) {
        if (zip.readUInt32LE(at) !== CENTRAL) throw new BadBackup('The zip file is damaged');
        const flags = zip.readUInt16LE(at + 8);
        const method = zip.readUInt16LE(at + 10);
        const packed = zip.readUInt32LE(at + 20);
        const size = zip.readUInt32LE(at + 24);
        const nameLength = zip.readUInt16LE(at + 28);
        const local = zip.readUInt32LE(at + 42);
        const name = zip.toString('utf8', at + 46, at + 46 + nameLength);
        at += 46 + nameLength + zip.readUInt16LE(at + 30) + zip.readUInt16LE(at + 32);
        if (name !== wanted) continue;

        if (flags & 1) throw new BadBackup('The zip file is encrypted');
        if (size > maxSize) throw new BadBackup(`${wanted} in the backup is too large`);
        if (zip.readUInt32LE(local) !== LOCAL) throw new BadBackup('The zip file is damaged');
        const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
        const data = zip.subarray(start, start + packed);
        if (method === 0) return data.subarray(0, maxSize);
        // the limit holds for what comes out, whatever the archive says its size is
        if (method === 8) return zlib.inflateRawSync(data, { maxOutputLength: maxSize });
        throw new BadBackup('The zip file uses a compression that is not supported');
    }
    return null;
}

module.exports = { readEntry, BadBackup };
