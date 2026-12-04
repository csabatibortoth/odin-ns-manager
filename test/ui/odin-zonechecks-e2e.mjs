// Zone checks (AES-32) in a real browser against a running Odin with signing in on (freya-ns-api with GET
// /zones/:id/checks). node test/ui/odin-zonechecks-e2e.mjs <port> <admin password>. A new zone without NS and without
// the address of its name server: the Zones page counts 2 problems; the zone's page lists them; "Add NS" adds the
// record at once; "Add A record" opens the record dialog filled in; with the address saved, the checks are gone.
import assert from "node:assert/strict";
import { launch } from "./cdp.mjs";

const port = process.argv[2] ?? "45461";
const adminPassword = process.argv[3];
const base = `http://127.0.0.1:${port}`;
const stamp = Date.now().toString(36);
const zoneName = `checks-${stamp}.test`;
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
const zone = await api(admin, "POST", "/zones", { name: zoneName, soa: { host: `ns1.${zoneName}` } });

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
    const checksText = () => page.eval(`document.querySelector(".zone-checks")?.innerText ?? ""`);

    await step("Zones: the new zone shows 2 problems", async () => {
        await open("zones", "Zones");
        const row = await page.eval(`[...document.querySelectorAll("tr")].find((tr) => tr.innerText.includes(${JSON.stringify(zoneName)}))?.innerText ?? ""`);
        assert.match(row, /2 problems/);
    });

    await step("the zone's page lists them: no NS (error) and the name server without an address (warning)", async () => {
        await open(`zones/${zone.id}`, zoneName);
        const text = await checksText();
        assert.match(text, /Checks: 2 problems/);
        assert.match(text, /no NS record/);
        assert.match(text, /has no active A or AAAA record/);
        assert.match(text, /Error/);
        assert.match(text, /Warning/);
    });

    await step("Add NS: the record is added at once and the problem is gone", async () => {
        await click(`Add NS ns1.${zoneName}`);
        await page.waitFor(`document.querySelector(".zone-checks")?.innerText.includes("1 problem")`, { timeout: 10000 });
        const text = await page.eval(`document.body.innerText`);
        assert.ok(!/no NS record/.test(await checksText()));
        assert.match(text, /NS/);
    });

    await step("Add A record: the dialog is filled in with the name and the type; with the address the checks are gone", async () => {
        await click("Add A record");
        await page.waitFor(`${dialog}?.querySelector("input[name=name]")`, { timeout: 10000 });
        const filled = await page.eval(`(() => { const d = ${dialog}; return [d.querySelector("input[name=name]").value, d.querySelector("select[name=type]").value]; })()`);
        assert.deepEqual(filled, ["ns1", "A"]);
        await page.eval(`(() => { const i = ${dialog}.querySelector('input[name="data.target"]'); i.value = "192.0.2.53"; i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`);
        await click("Save", dialog);
        await page.waitFor(`!document.querySelector(".zone-checks")`, { timeout: 10000 });
        await open("zones", "Zones");
        const row = await page.eval(`[...document.querySelectorAll("tr")].find((tr) => tr.innerText.includes(${JSON.stringify(zoneName)}))?.innerText ?? ""`);
        assert.ok(!/problem/.test(row), row);
    });
} finally {
    await browser.close();
    await api(admin, "DELETE", `/zones/${zone.id}`).catch(() => {});
}
console.log(results.join("\n"));
process.exitCode = results.some((line) => line.startsWith("not ok")) ? 1 : 0;
