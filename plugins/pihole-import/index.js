// Import from Pi-hole (todo 1A). See docs/plugins.md for the api of a plugin.
const express = require('express');

const { convert, BadBackup } = require('./convert');

exports.activate = (api) => {
    const limit = `${require('freya-ns-api/config/config').importMaxSizeMb}mb`; // the limit of an import
    // The backup itself is the body. It is read in memory and forgotten.
    api.router.post('/preview', express.raw({ type: 'application/octet-stream', limit }), (req, res) => {
        if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Send the backup file of Pi-hole as application/octet-stream' });
        let result;
        try {
            result = convert(req.body);
        } catch (err) {
            // a damaged archive makes the reading fail in many ways; none of them is the server's fault
            return res.status(400).json({ error: err instanceof BadBackup ? err.message : 'The backup can not be read: the file is damaged' });
        }
        if (!result) return res.status(400).json({ error: 'This is not a Pi-hole backup: expected the .zip that Settings, Teleporter, Backup makes' });
        return res.json(result);
    });
};
