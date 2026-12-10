// The list pages on a phone, a tablet and a laptop (AES-114, after AES-113): no table scrolls sideways inside its box, the buttons of
// every row stay in view, and no page is wider than the screen. Long but realistic data: host names, user names, e-mail addresses.
//   node test/ui/odin-tables-layout-e2e.mjs <port> <server log>      (a throwaway database; it adds zones, users, rules and records)
// LANGS=en,el,lt (the default): long languages make the tables wider than English does; a table that would not fit becomes cards (AES-116)
// CONTROL=1 makes every table 1500 px wide first: the run must then fail, which shows that the check can.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { launch } from "./cdp.mjs";

const [port, logFile] = process.argv.slice(2);
const password = /Created default admin "admin" with password: (\S+)/.exec(readFileSync(logFile, "utf8"))?.[1];
assert.ok(password, "no admin password in the server log");
const browser = await launch();
const results = [];
try {
    const page = await browser.newPage({ front: true });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
    const size = (width) => page.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 700 });
    await size(1280);
    await page.goto(`http://127.0.0.1:${port}/#/dashboard`);
    await page.waitFor(`document.querySelector("#loginForm")`, { timeout: 60000 });
    await page.fill("#loginForm-username-control", "admin");
    await page.fill("#loginForm-password-control", password);
    await page.click("#loginForm-submit-login");
    await page.waitFor(`document.querySelector("#header_menu .menu-item")`, { timeout: 30000 });
    const long = "a-rather-long-host-name-for-a-home-network-device.example.org";
    await page.eval(`(async () => {
        const call = (method, path, body) => fetch("/api" + path, { method, headers: { "X-CSRF-Protection": "1", "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json());
        const zone = await call("POST", "/zones", { name: ${JSON.stringify(long)}, soa: { host: "ns1." + ${JSON.stringify(long)}, admin: "hostmaster." + ${JSON.stringify(long)} }, ttl: 3600, active: true });
        await call("POST", "/zones/" + zone.id + "/records", { name: "www", type: "A", data: { target: "192.0.2.10" }, active: true });
        await call("POST", "/zones/" + zone.id + "/records", { name: "alias", type: "CNAME", data: { target: "mail." + ${JSON.stringify(long)} }, active: true });
        await call("POST", "/records", { name: "nas." + ${JSON.stringify(long)}, type: "A", data: { target: "192.168.1.20" }, active: true });
        await call("POST", "/blocking/rules", { domain: "tracking." + ${JSON.stringify(long)}, action: "block", includeSubdomains: true, comment: "Blocked on every device in the house because it tracks", active: true });
        for (const name of ["anna", "bela-with-a-long-name-x"]) await call("POST", "/users", { username: name, displayName: name + " Longname Person", email: name + "@example.com", password: "Odin-layout-Test-1!x", role: "editor" });
    })()`);
    const pages = [["zones", "Edit"], ["records", "Edit"], ["blocking", "Edit"], ["users", "Edit"], ["audit", null]];
    for (const lang of (process.env.LANGS || "en,el,lt").split(",")) {
        await page.eval(`localStorage.setItem("odin.language", ${JSON.stringify(lang)})`);
        for (const [route, button] of pages) {
            for (const width of [320, 375, 641, 768, 860, 861, 900, 901, 1024, 1152, 1280, 1920]) {
                await size(width);
                await page.goto(`http://127.0.0.1:${port}/#/${route}`);
                await page.eval(`location.reload()`);
                await page.waitFor(`document.querySelectorAll(".page table tbody tr").length > 0`, { timeout: 30000 });
                await new Promise((resolve) => setTimeout(resolve, 500));
                const r = await page.eval(`(() => {
                    if (${process.env.CONTROL ? "true" : "false"}) document.querySelectorAll(".page table").forEach((table) => { table.style.minWidth = "1500px"; });
                    const boxes = [...document.querySelectorAll(".page .athena-table-wrapper")].filter((box) => box.scrollWidth - box.clientWidth > 1);
                    const buttons = [...document.querySelectorAll(".page table button")].filter((b) => { const x = b.getBoundingClientRect(); return x.width > 0 && (x.right > innerWidth + 0.5 || x.left < -0.5); });
                    return { scroll: boxes.map((box) => box.scrollWidth - box.clientWidth), out: buttons.length, rows: document.querySelectorAll(".page table tbody tr").length,
                             page: document.documentElement.scrollWidth - document.documentElement.clientWidth };
                })()`);
                try {
                    assert.ok(r.rows > 0, "no rows");
                    assert.equal(r.scroll.length, 0, `a table scrolls sideways by ${r.scroll.join(", ")}px`);
                    assert.equal(r.out, 0, `${r.out} buttons out of view`);
                    assert.equal(r.page, 0, `the page is ${r.page}px wider than the screen`);
                    results.push(`ok    ${lang} ${route} ${width}px`);
                } catch (error) { results.push(`FAIL  ${lang} ${route} ${width}px: ${error.message}`); }
            }
        }
    }
} finally {
    await browser.close();
}
console.log(results.filter((line) => !line.startsWith("ok")).join("\n") || `all ${results.length} checks ok`);
process.exitCode = results.some((line) => line.startsWith("FAIL")) ? 1 : 0;
