// The client of the API of the manager, and the session of the signed-in user.
//
// The session is an HttpOnly cookie that the server sets when signing in (AES-17): no script of the page can read
// it, so a script that got into the page can not take it elsewhere. Every request carries X-CSRF-Protection: 1; the
// server refuses a change that comes with the cookie without it (another site can not add such a header).

// a token of an older version, kept in the tab: no longer used
import { t } from './i18n.js';

try {
    sessionStorage.removeItem('odin.token');
} catch {
    // storage switched off
}
let sessionEnded = () => {};

const CSRF = { 'X-CSRF-Protection': '1' };

export const session = {
    info: null, // what the service tells about itself to anybody
    user: null, // the signed-in user
};

// Set by the application: the signed-in user changed, or has to sign in again
export const events = {
    userChanged: () => {},
    signedOut: () => {},
    // a limited session (an admin who had to set up two-factor sign-in, AES-19) became a full one
    setupDone: async () => {},
};
// A limited session: only the setup of two-factor sign-in (and signing out) until it is done
export const mustSetUpTwoFactor = () => Boolean(session.user?.twoFactorSetupRequired);

export const isAdmin = () => session.user?.role === 'admin';
// What the user may change (AES-21). The server decides; this is for what is offered.
const writer = () => Boolean(session.info?.dnsWriteRoles?.includes(session.user?.role));
// every zone, creating and deleting zones, the standalone records and the blocking
export const canWriteDns = () => isAdmin() || (writer() && session.user?.allZones === 'edit');
// one zone and its records: also by a grant of that zone
export const canEditZone = (zoneId) =>
    canWriteDns() || (writer() && Boolean(session.user?.zones?.some((grant) => String(grant.zone) === String(zoneId) && grant.rights === 'edit')));
// the standalone records and the blocking may be read with access to every zone
export const canReadGlobal = () => isAdmin() || ['read', 'edit'].includes(session.user?.allZones);
// May the user read the query log, the clients and the metrics?
export const canMonitor = () => Boolean((session.info?.monitoringRoles || ['admin']).includes(session.user?.role));
// May the user read the audit trail?
export const canAudit = () => Boolean((session.info?.auditRoles || ['admin']).includes(session.user?.role));
// For what is not JSON, such as a download: the headers of a request (the session cookie goes by itself)
export const authHeader = () => ({ ...CSRF });

export class ApiError extends Error {
    constructor(status, message, details) {
        super(message);
        this.status = status;
        this.details = details;
    }
}

// handler is called when the server no longer accepts the session
export function onSessionEnd(handler) {
    sessionEnded = handler;
}

// path is relative to /api. options: { query, body, quiet } - quiet: a 401 answer
// is an ordinary error for the caller, and does not end the session.
export async function api(method, path, { query = {}, body, quiet = false } = {}) {
    const url = new URL(`/api${path}`, location.origin);
    for (const [name, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== '') url.searchParams.set(name, value);
    }

    const headers = { Accept: 'application/json', ...CSRF };
    // a file (Blob) is sent as it is, everything else as JSON
    const binary = body instanceof Blob;
    if (body !== undefined) headers['Content-Type'] = binary ? 'application/octet-stream' : 'application/json';

    let response;
    try {
        response = await fetch(url, {
            method,
            headers,
            body: body === undefined || binary ? body : JSON.stringify(body),
            cache: 'no-store',
            credentials: 'same-origin',
        });
    } catch {
        throw new ApiError(0, t('od.shell.unreachable'));
    }

    if (response.status === 204) return null;
    const data = await response.json().catch(() => null);
    if (!response.ok) {
        const error = new ApiError(response.status, data?.error || t('od.api.failed', { status: response.status }), data?.details);
        if (response.status === 401 && !quiet) sessionEnded(error);
        throw error;
    }
    return data;
}
