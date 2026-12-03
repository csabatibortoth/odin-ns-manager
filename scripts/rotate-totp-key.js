#!/usr/bin/env node
// Encrypts the secrets of two-factor sign-in again with a new key (AES-19). Stop Odin first, then:
//   FREYA_TOTP_KEY_OLD=<old> FREYA_TOTP_KEY_NEW=<new> node scripts/rotate-totp-key.js   (with the rest of odin.env)
// then put the new key into odin.env as FREYA_TOTP_KEY and start Odin. A run that was cut short is run again.
require('../services/apiService/freyaEnv');
require('freya-ns-api/scripts/rotate-totp-key').main().then((counts) => process.exit(counts.failed ? 2 : 0), (err) => {
    console.error(err.message);
    process.exit(1);
});
