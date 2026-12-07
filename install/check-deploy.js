// After an automatic deployment: Odin answers, runs the expected commit, and an admin can still read the users (an update
// that loses the roles only shows here). ODIN_URL, ODIN_CHECK_COMMIT, ODIN_CHECK_USER, ODIN_CHECK_PASSWORD.
// The password is never printed.
const { ODIN_URL: url, ODIN_CHECK_COMMIT: commit, ODIN_CHECK_USER: username, ODIN_CHECK_PASSWORD: password } = process.env;

async function call(path, options = {}) {
    const res = await fetch(`${url}${path}`, { ...options, signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(`${path} answered ${res.status}`);
    return res.json();
}

(async () => {
    if (!url || !commit || !username || !password) throw new Error('ODIN_URL, ODIN_CHECK_COMMIT, ODIN_CHECK_USER and ODIN_CHECK_PASSWORD are needed');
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
    if (!info.build?.commit || !commit.startsWith(info.build.commit)) throw new Error(`it runs build ${info.build?.commit}, not ${commit}`);
    console.log(`ok  version ${info.version}, build ${info.build.commit}`);
    const { token } = await call('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ username, password }) });
    if (!token) throw new Error('the check account could not sign in with its password alone');
    await call('/api/users', { headers: { authorization: `Bearer ${token}` } });
    console.log('ok  the check account signs in and reads the users');
})().catch((err) => {
    console.error(`deployment check failed: ${err.message}`);
    process.exit(1);
});
