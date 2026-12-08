// Import from Pi-hole (todo 1A). See docs/plugins.md for the api of a plugin.
const express = require('express');

const { convert } = require('./convert');

exports.activate = (api) => {
    const limit = `${require('freya-ns-api/config/config').importMaxSizeMb}mb`; // the limit of an import
    // The backup itself is the body. It is read in memory and forgotten.
    api.router.post('/preview', express.raw({ type: 'application/octet-stream', limit }), (req, res) => {
        if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Send the backup file of Pi-hole as application/octet-stream' });
        const result = convert(req.body);
        if (!result) return res.status(400).json({ error: 'This is not a Pi-hole backup: expected the .tar.gz or .zip that Settings, Teleporter, Backup makes' });
        return res.json(result);
    });
};
