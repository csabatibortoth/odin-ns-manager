// Bulk work on chosen records (AES-40) in a real browser: the bar shows only while records are chosen; switch off,
// set the TTL, move to another zone (only the zones that can hold every name are offered), delete, choose all;
// the standalone records page has the same bar. Each result is checked through the API, not only on the page.
//   node test/ui/odin-bulk-e2e.mjs <port> <server log>      (a throwaway database; it adds two zones and some records)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { launch } from "./cdp.mjs";

const [port, logFile] = process.argv.slice(2);
const password = /Created default admin "admin" with password: (\S+)/.exec(readFileSync(logFile, "utf8"))?.[1];
assert.ok(password, "no admin password in the server log");
const browser = await launch();
const results = [];
const step = async (title, fn) => {
    try { await fn(); results.push(`ok    ${title}`); } catch (error) { results.push(`FAIL  ${title}: ${error.message}`); }
};
try {
    const page = await browser.newPage({ front: true });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.goto(`http://127.0.0.1:${port}/#/dashboard`);
    await page.waitFor(`document.querySelector("#loginForm")`, { timeout: 60000 });
    await page.fill("#loginForm-username-control", "admin");
    await page.fill("#loginForm-password-control", password);
    await page.click("#loginForm-submit-login");
    await page.waitFor(`document.querySelector("#header_menu .menu-item")`, { timeout: 30000 });

    const api = (method, path, body) => page.eval(`fetch("/api" + ${JSON.stringify(path)}, { method: ${JSON.stringify(method)},
        headers: { "X-CSRF-Protection": "1", "Content-Type": "application/json" }, body: ${body === undefined ? "undefined" : JSON.stringify(JSON.stringify(body))} })
        .then((r) => r.status === 204 ? null : r.json())`);
    const zone = await api("POST", "/zones", { name: "bulk.example", soa: { host: "ns1.bulk.example" }, ttl: 3600, active: true });
    const lan = await api("POST", "/zones", { name: "lan.bulk.example", soa: { host: "ns1.bulk.example" }, ttl: 3600, active: true });
    for (const [name, target] of [["pc1.lan", "192.168.1.10"], ["pc2.lan", "192.168.1.11"], ["www", "192.0.2.10"], ["mail", "192.0.2.25"]]) {
        await api("POST", `/zones/${zone.id}/records`, { name, type: "A", data: { target }, active: true });
    }
    await api("POST", "/records", { name: "nas.home.arpa", type: "A", data: { target: "192.168.1.20" }, active: true });
    const records = async (zoneId) => (await api("GET", `/zones/${zoneId}/records?limit=100`)).items;
    const byName = async (zoneId, name) => (await records(zoneId)).find((r) => r.name === name);

    const open = async (hash) => {
        await page.goto(`http://127.0.0.1:${port}/${hash}`);
        await page.eval(`location.reload()`);
        await page.waitFor(`document.querySelectorAll(".page table tbody tr").length > 0`, { timeout: 30000 });
    };
    const barShown = () => page.eval(`(() => { const bar = document.querySelector(".bulk-bar"); return Boolean(bar && !bar.hidden && bar.getClientRects().length); })()`);
    // ticks the box of the row whose name cell is exactly `label`
    const choose = (label) => page.eval(`(() => {
        const row = [...document.querySelectorAll(".page table tbody tr")].find((tr) => [...tr.querySelectorAll(".mono")].some((cell) => cell.textContent.trim() === ${JSON.stringify(label)}));
        if (!row) throw new Error("no row " + ${JSON.stringify(label)});
        row.querySelector("td.athena-table-select input").click();
        return true;
    })()`);
    const inBar = (text) => page.clickText(text, ".bulk-bar");
    const dialogOpen = `document.querySelector("dialog[open]")`;
    const settled = () => page.waitFor(`!${dialogOpen}`, { timeout: 15000 });
    // waits until check() (through the API) is true: the page keeps connections open, so the network is never idle
    const until = async (check, what) => {
        for (const end = Date.now() + 15000; Date.now() < end; await new Promise((resolve) => setTimeout(resolve, 250))) {
            if (await check()) return;
        }
        throw new Error(`timed out waiting for ${what}`);
    };

    await step("the bar is hidden until records are chosen, then shows their count", async () => {
        await open(`#/zones/${zone.id}`);
        assert.equal(await barShown(), false, "shown with nothing chosen");
        await choose("pc1.lan");
        await choose("pc2.lan");
        assert.equal(await barShown(), true, "hidden with two chosen");
        assert.match(await page.eval(`document.querySelector(".bulk-count").textContent`), /2/);
        await choose("pc2.lan");
        assert.match(await page.eval(`document.querySelector(".bulk-count").textContent`), /1/);
    });

    await step("switch off: the chosen records are off, the others not; the bar hides after the reload", async () => {
        await open(`#/zones/${zone.id}`);
        await choose("pc1.lan");
        await choose("pc2.lan");
        await inBar("Switch off");
        await until(async () => (await byName(zone.id, "pc1.lan.bulk.example")).active === false, "pc1 off");
        await page.waitFor(`!document.querySelector(".bulk-bar") || document.querySelector(".bulk-bar").hidden`, { timeout: 15000 });
        assert.equal((await byName(zone.id, "pc1.lan.bulk.example")).active, false);
        assert.equal((await byName(zone.id, "pc2.lan.bulk.example")).active, false);
        assert.equal((await byName(zone.id, "www.bulk.example")).active, true);
    });

    await step("set TTL through the dialog", async () => {
        await open(`#/zones/${zone.id}`);
        await choose("www");
        await choose("mail");
        await inBar("Set TTL");
        await page.waitFor(`document.querySelector("dialog[open] [name='ttl']")`, { timeout: 15000 });
        await page.fill("dialog[open] [name='ttl']", "120");
        await page.clickText("Save", "dialog[open]");
        await settled();
        await until(async () => (await byName(zone.id, "www.bulk.example")).ttl === 120, "TTL 120");
        assert.equal((await byName(zone.id, "www.bulk.example")).ttl, 120);
        assert.equal((await byName(zone.id, "mail.bulk.example")).ttl, 120);
        assert.equal((await byName(zone.id, "pc1.lan.bulk.example")).ttl, null);
    });

    await step("move: only the zones that hold every name are offered; the records land there", async () => {
        await open(`#/zones/${zone.id}`);
        await choose("pc1.lan");
        await choose("pc2.lan");
        await inBar("Move");
        await page.waitFor(`document.querySelector("dialog[open] select[name='zone']")`, { timeout: 15000 });
        const offered = await page.eval(`[...document.querySelectorAll("dialog[open] select[name='zone'] option")].map((o) => o.textContent)`);
        assert.deepEqual(offered, ["lan.bulk.example"]);
        await page.clickText("Move", "dialog[open]");
        await settled();
        await until(async () => (await records(lan.id)).length === 2, "the moved records");
        const moved = (await records(lan.id)).map((r) => r.name).sort();
        assert.deepEqual(moved, ["pc1.lan.bulk.example", "pc2.lan.bulk.example"]);
        assert.equal(await byName(zone.id, "pc1.lan.bulk.example"), undefined);
    });

    await step("move with no zone that can hold the names: a notice, no dialog", async () => {
        await open(`#/zones/${zone.id}`);
        await choose("mail");
        await inBar("Move");
        await page.waitFor(`document.body.innerText.includes("No other zone that you may change can hold every chosen name.")`, { timeout: 15000 });
        assert.equal(await page.eval(`Boolean(${dialogOpen})`), false);
    });

    await step("delete asks first, then deletes only the chosen record", async () => {
        await open(`#/zones/${zone.id}`);
        await choose("www");
        await inBar("Delete");
        await page.waitFor(`${dialogOpen} && document.querySelector("dialog[open]").innerText.includes("www.bulk.example")`, { timeout: 15000 });
        await page.clickText("Delete", "dialog[open]");
        await settled();
        await until(async () => (await byName(zone.id, "www.bulk.example")) === undefined, "www deleted");
        assert.ok(await byName(zone.id, "mail.bulk.example"), "the other record stays");
    });

    await step("the box in the head chooses every row of the page", async () => {
        await open(`#/zones/${zone.id}`);
        await page.eval(`document.querySelector(".page table thead th.athena-table-select input").click()`);
        const rows = await page.eval(`document.querySelectorAll(".page table tbody tr").length`);
        assert.match(await page.eval(`document.querySelector(".bulk-count").textContent`), new RegExp(`\\b${rows}\\b`));
    });

    await step("the standalone records page has the bar too", async () => {
        await open("#/records");
        assert.equal(await barShown(), false);
        await choose("nas.home.arpa");
        assert.equal(await barShown(), true);
        await inBar("Switch off");
        await until(async () => (await api("GET", "/records?limit=100")).items.find((r) => r.name === "nas.home.arpa").active === false, "nas off");
        await page.waitFor(`!document.querySelector(".bulk-bar") || document.querySelector(".bulk-bar").hidden`, { timeout: 15000 });
    });

    await step("the pages around still work: the zones list shows its zones and no bar", async () => {
        await open("#/zones");
        const text = await page.eval(`document.querySelector(".page").innerText`);
        assert.ok(text.includes("lan.bulk.example"), "the zones list is shown");
        assert.equal(await page.eval(`document.querySelectorAll(".bulk-bar").length`), 0);
    });

    await step("no page problems: the column classes still sit on their heads", async () => {
        await open(`#/zones/${zone.id}`);
        const heads = await page.eval(`[...document.querySelectorAll(".page table thead th")].map((th) => th.className)`);
        assert.ok(heads[0].includes("athena-table-select"), heads.join("|"));
        assert.ok(heads.some((name) => name.includes("num")), `the TTL head keeps "num": ${heads.join("|")}`);
    });
} finally {
    await browser.close();
}
console.log(results.join("\n"));
process.exitCode = results.some((line) => line.startsWith("FAIL")) ? 1 : 0;
