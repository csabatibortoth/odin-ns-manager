// "Restart now" (AES-61): settings that are not live wait for the next start; an admin can restart the service from the
// Settings page. The server does not start itself again: it stops in order and exits, and the service manager starts it
// again. So it is offered only where one does that for certain: systemd (the unit of the installer has Restart=always;
// systemd sets INVOCATION_ID) and OpenRC's supervise-daemon (it respawns; OpenRC sets RC_SVCNAME). Not on Windows (the
// scheduled task restarts only after a failure) and not for a server started by hand: it would simply stop.

let shutDown = null; // set by server.js: stops everything in order and exits
let restarting = false;

function supervisor(env = process.env) {
    if (env.INVOCATION_ID) return 'systemd';
    if (env.RC_SVCNAME) return 'openrc';
    return null;
}

const available = () => Boolean(shutDown && supervisor());

function setShutDown(fn) {
    shutDown = fn;
}

// Stops and exits (after the answer is sent and the audit event is written); the service manager starts it again
async function restart({ before = async () => {} } = {}) {
    if (!available() || restarting) return false;
    restarting = true;
    await before().catch(() => {});
    await shutDown('restart');
    return true;
}

module.exports = { supervisor, available, setShutDown, restart, state: () => ({ available: available(), supervisor: supervisor(), restarting }) };
