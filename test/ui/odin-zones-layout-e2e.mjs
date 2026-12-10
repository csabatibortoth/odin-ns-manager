// The zone list on a phone, a tablet and a laptop (AES-113): the table never scrolls sideways inside its box (the Edit and Delete
// buttons of every row stay in view) and the page is never wider than the screen, also with long names that have no space in them.
//   node test/ui/odin-zones-layout-e2e.mjs <port> <server log>      (a throwaway database; it adds three zones)
// CONTROL=1 makes the table 1500 px wide first: the run must then fail, which shows that the check can.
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
    await page.goto(`http://127.0.0.1:${port}/#/zones`);
    await page.waitFor(`document.querySelector("#loginForm")`, { timeout: 60000 });
    await page.fill("#loginForm-username-control", "admin");
    await page.fill("#loginForm-password-control", password);
    await page.click("#loginForm-submit-login");
    await page.waitFor(`document.querySelector("#header_menu .menu-item")`, { timeout: 30000 });
    const long = "a-rather-long-zone-name-for-a-home-network.example.org";
    await page.eval(`(async () => { for (const name of ["short.test", ${JSON.stringify(long)}]) await fetch("/api/zones", { method: "POST", headers: { "X-CSRF-Protection": "1", "Content-Type": "application/json" }, body: JSON.stringify({ name, soa: { host: "ns1." + name, admin: "hostmaster." + name }, ttl: 3600, active: true }) }); })()`);
    for (const width of [320, 375, 641, 768, 860, 861, 1024, 1280, 1920]) {
        await size(width);
        await page.goto(`http://127.0.0.1:${port}/#/zones`);
        await page.eval(`location.reload()`);
        await page.waitFor(`document.querySelectorAll("table button").length > 0`, { timeout: 30000 });
        await new Promise((resolve) => setTimeout(resolve, 400));
        const r = await page.eval(`(() => {
            const table = document.querySelector("table"); if (${process.env.CONTROL ? "true" : "false"}) table.style.minWidth = "1500px";
            const box = table.closest(".athena-table-wrapper") || table.parentElement;
            const edits = [...document.querySelectorAll("table button")].filter((b) => b.innerText.trim() === "Edit");
            return { scroll: box.scrollWidth - box.clientWidth, edits: edits.length, out: edits.filter((b) => { const x = b.getBoundingClientRect(); return x.right > innerWidth + 0.5 || x.left < 0; }).length,
                     page: document.documentElement.scrollWidth - document.documentElement.clientWidth };
        })()`);
        try {
            assert.ok(r.edits > 0, "no Edit button found");
            assert.ok(r.scroll <= 1, `the table scrolls sideways by ${r.scroll}px`);
            assert.equal(r.out, 0, `${r.out} Edit buttons out of view`);
            assert.equal(r.page, 0, `the page is ${r.page}px wider than the screen`);
            results.push(`ok    ${width}px`);
        } catch (error) { results.push(`FAIL  ${width}px: ${error.message}`); }
    }
} finally {
    await browser.close();
}
console.log(results.join("\n"));
process.exitCode = results.some((line) => line.startsWith("FAIL")) ? 1 : 0;
