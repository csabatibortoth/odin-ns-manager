// API tokens (AES-20) in a real browser against a running Odin with signing in on.
// node test/ui/odin-tokens-e2e.mjs <port> <admin password>. Makes a token on the Account page, checks it is shown
// once and works where its scope allows (and nowhere on Odin's own routes), revokes it; an admin revokes a user's
// tokens on the Users page; a secondary synchronizes with a token (this server is its own primary).
import assert from "node:assert/strict";
import { launch } from "./cdp.mjs";

const port = process.argv[2] ?? "45461";
const adminPassword = process.argv[3];
const base = `http://127.0.0.1:${port}`;
const stamp = Date.now().toString(36);
const PASSWORD = "tokens-e2e-pass-1";
// signs the browser in by cookie (AES-17), as the sign-in form does
const pageSignIn = (page, username, password) => page.eval(`fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json", "x-csrf-protection": "1" }, body: JSON.stringify(${JSON.stringify({ username, password, session: "cookie" })}) }).then((res) => res.status)`);
const results = [];
const step = async (name, fn) => {
    try {
        await fn();
        results.push(`ok - ${name}`);
    } catch (err) {
        results.push(`not ok - ${name}\n  ${String(err.message).split("\n").join("\n  ")}`);
    }
};
const raw = async (token, method, path, body) => {
    const res = await fetch(`${base}/api${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
};
const api = async (token, method, path, body) => {
    const res = await raw(token, method, path, body);
    if (res.status >= 400) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(res.body)}`);
    return res.body;
};
const signIn = async (username, password = PASSWORD) => (await api(null, "POST", "/auth/login", { username, password })).token;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const admin = await signIn("admin", adminPassword);
await api(admin, "POST", "/zones", { name: `t-${stamp}.test`, soa: { host: `ns1.t-${stamp}.test` } });
const rita = await api(admin, "POST", "/users", { username: `rita-${stamp}`, email: `rita-${stamp}@example.com`, password: PASSWORD, role: "reader", allZones: "read" });
const ritaSession = await signIn(rita.username);
const ritaToken = (await api(ritaSession, "POST", "/tokens", { name: "rita script", scopes: ["zones:read"], expiresAt: new Date(Date.now() + 7 * 86_400_000).toISOString() })).token;

const browser = await launch();
try {
    const page = await browser.newPage({ front: true });
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.goto(`${base}/#/dashboard`);
    assert.equal(await pageSignIn(page, "admin", adminPassword), 200);
    await page.eval("location.reload()");
    await page.waitFor(`document.querySelector("#header_menu .menu-item") && document.querySelector(".page-head h2")`, { timeout: 60000 });
    const open = async (route, heading) => {
        await page.eval(`location.hash = "#/${route}"`);
        await page.waitFor(`document.querySelector(".page-head h2")?.textContent === ${JSON.stringify(heading)}`, { timeout: 15000 });
        await sleep(800);
    };
    const click = (text, scope = "document") => page.eval(`(() => { const b = [...${scope}.querySelectorAll("button")].find((node) => node.textContent.trim() === ${JSON.stringify(text)} && node.offsetParent !== null); if (!b) throw new Error("no button " + ${JSON.stringify(text)}); b.click(); return true; })()`);
    const dialog = `document.querySelector("dialog[open], .athena-dialog[open], [role=dialog]")`;

    let made;
    await step("Account: make a token; it is shown once, with a copy button", async () => {
        await open("account", "Account");
        const text = await page.eval(`document.body.innerText`);
        assert.match(text, /API tokens/);
        await click("New token");
        await page.waitFor(`${dialog}?.querySelector("input[name=name]")`, { timeout: 10000 });
        await page.eval(`(() => {
            const d = ${dialog};
            const name = d.querySelector("input[name=name]"); name.value = "e2e reader"; name.dispatchEvent(new Event("input", { bubbles: true }));
            const box = d.querySelector('input[name="scope_zones:read"]'); box.click();
            return true;
        })()`);
        await click("Make token", dialog);
        await page.waitFor(`document.querySelector(".secret-row .secret-value")`, { timeout: 10000 });
        made = await page.eval(`document.querySelector(".secret-row .secret-value").textContent`);
        assert.match(made, /^odin_[0-9a-f]{24}_[A-Za-z0-9_-]{43}$/);
        const copy = await page.eval(`!!document.querySelector(".secret-row .copy-button")`);
        assert.ok(copy, "a copy button");
        await click("Done");
        await sleep(600);
        const list = await page.eval(`document.body.innerText`);
        assert.match(list, /e2e reader/);
        assert.ok(!list.includes(made), "the list does not show the token again");
    });

    await step("a token for one zone is not offered what belongs to no zone, and the API refuses it", async () => {
        await click("New token");
        await page.waitFor(`${dialog}?.querySelector("input[name=name]")`, { timeout: 10000 });
        const visible = (name) => page.eval(`!!${dialog}.querySelector(${JSON.stringify(`[name="${name}"]`)})?.offsetParent`);
        const change = (js) => page.eval(`(() => { const d = ${dialog}; ${js}; return true; })()`);
        await change(`d.querySelector('input[name="scope_zones:read"]').click()`);
        await sleep(200);
        assert.ok(await visible("zone"), "the zone is offered");
        const zoneId = await page.eval(`[...${dialog}.querySelector("select[name=zone]").options].find((o) => o.text === "Only t-${stamp}.test").value`);
        await change(`const s = d.querySelector("select[name=zone]"); s.value = ${JSON.stringify(zoneId)}; s.dispatchEvent(new Event("change", { bubbles: true }))`);
        await sleep(200);
        for (const scope of ["blocking:read", "blocking:write", "monitoring:read", "backup:export", "users:export"]) assert.equal(await visible(`scope_${scope}`), false, `${scope} hidden for one zone`);
        assert.ok(await visible("scope_zones:write"), "zones:write still offered");
        await change(`const s = d.querySelector("select[name=zone]"); s.value = ""; s.dispatchEvent(new Event("change", { bubbles: true }))`);
        await sleep(200);
        assert.ok(await visible("scope_backup:export"), "every zone: the export is offered again");
        await change(`d.querySelector('input[name="scope_backup:export"]').click()`);
        await sleep(200);
        assert.equal(await visible("zone"), false, "with the export, no zone to choose");
        await click("Cancel", dialog);
        await sleep(400);
        const refused = await raw(admin, "POST", "/tokens", { name: "mixed", scopes: ["zones:read", "backup:export"], zones: [zoneId], expiresAt: new Date(Date.now() + 86_400_000).toISOString() });
        assert.equal(refused.status, 400, JSON.stringify(refused.body));
    });

    await step("the token reads the zones, and is refused on Odin's own routes and admin routes", async () => {
        assert.equal((await raw(made, "GET", "/zones")).status, 200);
        assert.equal((await raw(made, "GET", "/service/status")).status, 403);
        assert.equal((await raw(made, "GET", "/service/config")).status, 403);
        assert.equal((await raw(made, "GET", "/users")).status, 403);
        assert.equal((await raw(made, "PATCH", "/service/config", { companyName: "x" })).status, 403);
    });

    await step("Account: revoke it; it stops working", async () => {
        await page.eval(`(() => { const row = [...document.querySelectorAll("tr")].find((tr) => tr.textContent.includes("e2e reader")); [...row.querySelectorAll("button")].find((b) => b.textContent.trim() === "Revoke").click(); return true; })()`);
        await page.waitFor(`[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Revoke" && b.closest("dialog, [role=dialog]"))`, { timeout: 10000 });
        await page.eval(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Revoke" && b.closest("dialog, [role=dialog]")).click()`);
        await sleep(1200);
        assert.equal((await raw(made, "GET", "/zones")).status, 401);
        const text = await page.eval(`[...document.querySelectorAll("tr")].find((tr) => tr.textContent.includes("e2e reader"))?.textContent ?? ""`);
        assert.match(text, /Revoked/);
    });

    await step("Users: an admin sees a user's tokens and revokes all", async () => {
        assert.equal((await raw(ritaToken, "GET", "/zones")).status, 200);
        await open("users", "Users");
        await page.eval(`(() => { const row = [...document.querySelectorAll("tr")].find((tr) => tr.textContent.includes(${JSON.stringify(rita.username)})); [...row.querySelectorAll("button")].find((b) => b.textContent.trim() === "Tokens").click(); return true; })()`);
        await page.waitFor(`[...document.querySelectorAll("dialog, [role=dialog]")].some((d) => d.textContent.includes("rita script"))`, { timeout: 10000 });
        await click("Revoke all");
        await sleep(1200);
        assert.equal((await raw(ritaToken, "GET", "/zones")).status, 401);
        const text = await page.eval(`[...document.querySelectorAll("dialog, [role=dialog]")].map((d) => d.textContent).join(" ")`);
        assert.match(text, /No active token/);
        await click("Close");
    });

    await step("Synchronization with an API token: no admin password stored, the expiry is shown", async () => {
        const sync = (await api(admin, "POST", "/tokens", { name: "sync", scopes: ["backup:export"], expiresAt: new Date(Date.now() + 10 * 86_400_000).toISOString() })).token;
        await api(admin, "PATCH", "/service/config", { syncEnabled: true, syncUrl: base, syncToken: sync, syncUser: null, syncPassword: null, syncInterval: 10080 });
        const state = await api(admin, "POST", "/service/sync/run");
        assert.equal(state.signIn, "token");
        assert.equal(state.lastError, null);
        await open("sync", "Synchronization");
        const text = await page.eval(`document.body.innerText`);
        assert.match(text, /API token/);
        assert.match(text, /ends in (9|10) days/, "warned: under 14 days");
        await api(admin, "PATCH", "/service/config", { syncEnabled: false, syncToken: null });
    });

    await step("Account: sign out everywhere ends the sessions and the tokens", async () => {
        const kept = (await api(admin, "POST", "/tokens", { name: "kept", scopes: ["zones:read"], expiresAt: new Date(Date.now() + 86_400_000).toISOString() })).token;
        await open("account", "Account");
        await click("Sign out everywhere");
        await page.waitFor(`[...document.querySelectorAll("dialog, [role=dialog]")].some((d) => d.textContent.includes("Sign out everywhere?"))`, { timeout: 10000 });
        await page.eval(`[...document.querySelectorAll("button")].filter((b) => b.textContent.trim() === "Sign out everywhere").at(-1).click()`);
        await page.waitFor(`location.hash === "#/login"`, { timeout: 10000 });
        assert.equal((await raw(kept, "GET", "/zones")).status, 401);
        assert.equal((await raw(admin, "GET", "/zones")).status, 401);
    });
} finally {
    await browser.close();
}

console.log(results.join("\n"));
const failed = results.filter((line) => line.startsWith("not ok")).length;
console.log(`\n${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
