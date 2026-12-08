// Restart now (AES-61) in a real browser, against an Odin that runs as a systemd service (so it is started again), e.g.
//   systemd-run --user --unit=odin-restart-test -p Restart=always -p RestartSec=1 --working-directory=$PWD \
//     --setenv=ODIN_HTTP_PORT=45462 --setenv=ODIN_AUTH_ENABLED=true --setenv=ODIN_SECRET=<any private key> ... node server.js
//     (without ODIN_SECRET the key is new at every start, AES-103, and the sign-in of this script would end at the restart)
//   node test/ui/odin-restart-e2e.mjs 45462 <admin password>
// A setting that waits for a restart is saved; the Settings page offers "Restart now"; after it the server answers
// again, as a new process, and the setting is in effect (nothing waits for a restart any more).
import assert from "node:assert/strict";
import { launch } from "./cdp.mjs";

const port = process.argv[2] ?? "45462";
const adminPassword = process.argv[3];
const base = `http://127.0.0.1:${port}`;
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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const api = async (token, method, path, body) => {
    const res = await fetch(`${base}/api${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    if (res.status >= 400) throw new Error(`${method} ${path}: ${res.status} ${text}`);
    return text ? JSON.parse(text) : null;
};

const admin = (await api(null, "POST", "/auth/login", { username: "admin", password: adminPassword })).token;
const before = await api(admin, "GET", "/service/status");
const config = await api(admin, "GET", "/service/config");
assert.equal(config.restart?.available, true, "the server must run as a systemd or OpenRC service");
const retention = config.groups.flatMap((group) => group.settings).find((setting) => setting.key === "queryLogRetentionDays");
assert.equal(retention.live, false, "queryLogRetentionDays waits for a restart");
const newValue = retention.value === 31 ? 32 : 31;
const saved = await api(admin, "PATCH", "/service/config", { queryLogRetentionDays: newValue });
assert.equal(saved.restartNeeded, true, "the saved setting waits for a restart");

const browser = await launch();
try {
    const page = await browser.newPage({ front: true });
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.goto(`${base}/#/dashboard`);
    assert.equal(await pageSignIn(page, "admin", adminPassword), 200);
    await page.eval("location.reload()");
    await page.waitFor(`document.querySelector("#header_menu .menu-item") && document.querySelector(".page-head h2")`, { timeout: 60000 });
    const click = (text, scope = "document") => page.eval(`(() => { const b = [...${scope}.querySelectorAll("button")].find((node) => node.textContent.trim() === ${JSON.stringify(text)} && node.offsetParent !== null); if (!b) throw new Error("no button " + ${JSON.stringify(text)}); b.click(); return true; })()`);
    const dialog = `document.querySelector("dialog[open], .athena-dialog[open], [role=dialog]")`;

    await step("Settings: a setting waits for a restart, and Restart now is offered", async () => {
        await page.eval(`location.hash = "#/settings"`);
        await page.waitFor(`document.querySelector(".page-head h2")?.textContent === "Settings"`, { timeout: 15000 });
        await page.waitFor(`[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Restart now")`, { timeout: 10000 });
        assert.match(await page.eval(`document.body.innerText`), /wait for a restart/);
    });

    await step("Restart now: confirmed, the server restarts as a new process, the page says so and nothing waits any more", async () => {
        await click("Restart now");
        await page.waitFor(`${dialog}?.innerText.includes("Restart the server now?")`, { timeout: 10000 });
        await click("Restart now", dialog);
        await page.waitFor(`document.body.innerText.includes("running again")`, { timeout: 120000 });
        await sleep(1500);
        assert.ok(!(await page.eval(`[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Restart now")`)), "no more Restart now");
        const after = await api(admin, "GET", "/service/status");
        assert.notEqual(after.startedAt, before.startedAt, "a new process");
        const now = await api(admin, "GET", "/service/config");
        assert.equal(now.restartNeeded, false, "nothing waits for a restart");
        assert.equal(now.groups.flatMap((group) => group.settings).find((setting) => setting.key === "queryLogRetentionDays").value, newValue, "the setting is in effect");
        const events = await api(admin, "GET", "/audit?action=service.restart");
        assert.ok(JSON.stringify(events).includes("service.restart"), "audited");
    });
} finally {
    await browser.close();
}
console.log(results.join("\n"));
process.exitCode = results.some((line) => line.startsWith("not ok")) ? 1 : 0;
