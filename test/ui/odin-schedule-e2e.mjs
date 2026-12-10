// Records on a schedule and TTL presets (AES-42) in a real browser, down to the DNS answer: the record dialog fills the
// TTL from its presets, refuses a time that has passed and an end before the start at their fields, saves a record
// that is switched off at a time; editing it keeps the time; the server switches it off then, and the name server
// stops answering it. Needs a throwaway Odin (any MongoDB) with a short zone refresh (ODIN_NS_ZONE_REFRESH=1).
//   node test/ui/odin-schedule-e2e.mjs <http port> <server log> <dns port>
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { Resolver } from "node:dns/promises";
import { launch } from "./cdp.mjs";

const [port, logFile, dnsPort] = process.argv.slice(2);
const password = /Created default admin "admin" with password: (\S+)/.exec(readFileSync(logFile, "utf8"))?.[1];
assert.ok(password, "no admin password in the server log");
const ZONE = `plan-ui-${Date.now() % 100000}.example`;
const NAME = `web.${ZONE}`;
const base = `http://127.0.0.1:${port}`;
const browser = await launch();
const results = [];
const step = async (title, fn) => {
    try { await fn(); results.push(`ok    ${title}`); } catch (error) { results.push(`FAIL  ${title}: ${error.message}`); }
};
const resolver = new Resolver({ timeout: 2000, tries: 1 });
resolver.setServers([`127.0.0.1:${dnsPort}`]);
const answer = () => resolver.resolve4(NAME).catch((error) => error.code);

try {
    const page = await browser.newPage({ front: true });
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.goto(`${base}/#/dashboard`);
    await page.waitFor(`document.querySelector("#loginForm")`, { timeout: 60000 });
    await page.fill("#loginForm-username-control", "admin");
    await page.fill("#loginForm-password-control", password);
    await page.click("#loginForm-submit-login");
    await page.waitFor(`document.querySelector("#header_menu .menu-item")`, { timeout: 30000 });
    const api = (method, path, body) => page.eval(`fetch("/api" + ${JSON.stringify(path)}, { method: ${JSON.stringify(method)},
        headers: { "X-CSRF-Protection": "1", "Content-Type": "application/json" }, body: ${body === undefined ? "undefined" : JSON.stringify(JSON.stringify(body))} }).then((r) => r.json())`);
    const zone = await api("POST", "/zones", { name: ZONE, soa: { host: "ns1.outside.example" }, ttl: 3600, active: true });
    await api("POST", `/zones/${zone.id}/records`, { name: ZONE, type: "NS", data: { target: "ns1.outside.example" } });
    await page.goto(`${base}/#/zones/${zone.id}`);
    await page.eval(`location.reload()`);
    await page.waitFor(`[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Add record")`, { timeout: 30000 });
    page.problems.length = 0;

    // a local time of the browser for a datetime-local field: now + minutes, to the minute
    const local = (minutes) => page.eval(`(() => { const at = new Date(Date.now() + ${minutes} * 60000); const two = (n) => String(n).padStart(2, "0");
        return at.getFullYear() + "-" + two(at.getMonth() + 1) + "-" + two(at.getDate()) + "T" + two(at.getHours()) + ":" + two(at.getMinutes()); })()`);
    const setField = (name, value) => page.eval(`(() => { const f = document.querySelector("dialog[open] [name='${name}']"); f.value = ${JSON.stringify(value)};
        f.dispatchEvent(new Event("input", { bubbles: true })); f.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    const press = (text) => page.eval(`[...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent.trim() === ${JSON.stringify(text)}).click()`);
    const fieldError = (name, pattern) => page.waitFor(`${pattern}.test(document.querySelector("dialog[open] [name='${name}']")?.closest(".field, .form-field, .form-group")?.innerText ?? "")`, { timeout: 8000 });
    const saved = async () => (await api("GET", `/zones/${zone.id}/records?limit=100&type=A`)).items.find((item) => item.name === NAME);
    let until;

    await step("the dialog: TTL presets fill the TTL; a past time and an end before the start are refused at their fields; saved with an end", async () => {
        await page.clickText("Add record");
        await page.waitFor(`document.querySelector("dialog[open] select[name='type']")`, { timeout: 15000 });
        await page.fill("dialog[open] select[name='type']", "A");
        await page.fill("dialog[open] [name='name']", "web");
        await page.fill("dialog[open] [name='data.target']", "192.0.2.80");
        await press("5 min");
        assert.equal(await page.eval(`document.querySelector("dialog[open] [name='ttl']").value`), "300");
        await press("Default");
        assert.equal(await page.eval(`document.querySelector("dialog[open] [name='ttl']").value`), "");
        await press("1 hour");
        await setField("activeFrom", await local(-10));
        await press("Save");
        await fieldError("activeFrom", /has passed/);
        await setField("activeFrom", await local(180));
        await setField("activeUntil", await local(120));
        await press("Save");
        await fieldError("activeUntil", /Switch off after/);
        await setField("activeFrom", "");
        until = await local(2);
        await setField("activeUntil", until);
        await press("Save");
        await page.waitFor(`!document.querySelector("dialog[open]")`, { timeout: 15000 });
        const record = await saved();
        assert.equal(record.ttl, 3600);
        assert.equal(record.active, true);
        assert.ok(record.activeUntil && record.activeFrom === null, JSON.stringify(record));
        await page.waitFor(`[...document.querySelectorAll(".record-state .planned")].some((node) => /^off at /.test(node.textContent))`, { timeout: 10000 });
    });

    await step("editing it with the times untouched keeps the planned end", async () => {
        const before = (await saved()).activeUntil;
        const edit = `[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Edit" && b.closest("tr, .athena-table-row, [role=row]")?.innerText.includes("192.0.2.80"))`;
        await page.waitFor(`Boolean(${edit})`, { timeout: 10000 });
        await page.eval(`${edit}.click()`);
        await page.waitFor(`document.querySelector("dialog[open] [name='activeUntil']")`, { timeout: 10000 });
        assert.equal(await page.eval(`document.querySelector("dialog[open] [name='activeUntil']").value`), until, "shown in local time");
        await setField("data.target", "192.0.2.81");
        await press("Save");
        await page.waitFor(`!document.querySelector("dialog[open]")`, { timeout: 15000 });
        const record = await saved();
        assert.equal(record.data.target, "192.0.2.81");
        assert.equal(record.activeUntil, before);
    });

    await step("the name server answers it until the end, then the server switches it off and the answer goes", async () => {
        await page.waitFor(`true`);
        const deadline = Date.now() + 20000;
        let first;
        while (Date.now() < deadline && !Array.isArray(first = await answer())) await new Promise((resolve) => setTimeout(resolve, 1000));
        assert.deepEqual(first, ["192.0.2.81"], "answered before the end");
        const end = new Date((await saved()).activeUntil).getTime();
        let after;
        while (Date.now() < end + 120000) {
            after = await answer();
            if (!Array.isArray(after)) break;
            await new Promise((resolve) => setTimeout(resolve, 2000));
        }
        assert.ok(!Array.isArray(after), `still answered: ${after}`);
        assert.ok(Date.now() >= end, "not before the end");
        const record = await saved();
        assert.deepEqual([record.active, record.activeUntil], [false, null]);
        await page.eval(`location.reload()`);
        await page.waitFor(`[...document.querySelectorAll("tr, .athena-table-row, [role=row]")].some((row) => row.innerText.includes("192.0.2.81") && /Inactive/.test(row.innerText))`, { timeout: 15000 });
        const audit = await api("GET", "/audit?action=record.schedule&limit=5");
        assert.ok((audit.items ?? []).some((event) => event.target?.name === ZONE && event.outcome === "ok"), JSON.stringify(audit).slice(0, 300));
    });

    await step("the page reported no problems since the zone page was opened (console errors, CSP, failed requests)", async () => {
        const problems = page.problems.filter((item) => !/favicon/.test(item));
        assert.deepEqual(problems, [], problems.join("\n"));
    });
} finally {
    await browser.close();
}
console.log(results.join("\n"));
process.exitCode = results.some((line) => line.startsWith("FAIL")) ? 1 : 0;
