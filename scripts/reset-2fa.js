#!/usr/bin/env node
// Switches off the two-factor sign-in of a user on this server (AES-19): for the last admin who lost the authenticator
// app and the recovery codes. Run it on the server, as the user of Odin, with its environment (odin.env):
//   sudo -u odin env $(cat /etc/odin-ns-manager/odin.env | xargs) node scripts/reset-2fa.js <user name or e-mail>
// Their sessions end; their API tokens stay valid (revoke them under Users). Audited as the server's command line.
require('../services/apiService/freyaEnv');
require('freya-ns-api/scripts/reset-2fa').main().then(() => process.exit(0), (err) => {
    console.error(err.message);
    process.exit(1);
});
