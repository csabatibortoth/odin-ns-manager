// After an automatic deployment: Odin answers, runs the expected commit, and an admin can still read the users (an update
// that loses the roles only shows here). Run by odin-deploy from the copy setup-ci-deploy.sh installed:
//   node check-deploy.js <address> <full commit> <file: user name and password, one per line>
// The password is never printed.
const [url, commit, account] = process.argv.slice(2);
const [username, password] = account ? require('node:fs').readFileSync(account, 'utf8').split('\n') : [];

async function call(path, options = {}) {
    const res = await fetch(`${url}${path}`, { redirect: 'error', ...options, signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`${path} answered ${res.status}`);
    return res.json();
}

(async () => {
    if (!url || !commit || !username || !password) throw new Error('the address, the commit and the account file are needed');
    const until = Date.now() + 60000;
    for (;;) {
        try {
            await call('/health');
            break;
        } catch (err) {
            if (Date.now() > until) throw err;
            await new Promise((resolve) => setTimeout(resolve, 2000));
        }
    }
    const info = await call('/api/service/info');
    if (info.build?.commit !== commit) throw new Error(`it runs build ${info.build?.commit}, not ${commit}`);
    console.log(`ok  version ${info.version}, build ${info.build.commit}`);
    const { token } = await call('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
    if (!token) throw new Error('the check account could not sign in with its password alone');
    await call('/api/users', { headers: { authorization: `Bearer ${token}` } });
    console.log('ok  the check account signs in and reads the users');
})().catch((err) => {
    console.error(`deployment check failed: ${err.message}`);
    process.exit(1);
});
