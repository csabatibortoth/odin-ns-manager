// CSV import of records into a zone (AES-40) in a real browser: the dialog of the zone page, Preview (writes nothing,
// shows the rows read and the problems by line), Import (the records are there, checked through the API), and the
// message when no file is chosen.
//   node test/ui/odin-csv-e2e.mjs <port> <server log>      (a throwaway database; it adds a zone)
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { launch } from "./cdp.mjs";

const [port, logFile] = process.argv.slice(2);
const password = /Created default admin "admin" with password: (\S+)/.exec(readFileSync(logFile, "utf8"))?.[1];
assert.ok(password, "no admin password in the server log");
const CSV = 'name,type,value,ttl\nwww,A,192.0.2.10,3600\n@,MX,10 mail.csv-ui.example,\n_dmarc,TXT,"v=DMARC1; p=none",\nbad,MX,ten mail,\n';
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
        headers: { "X-CSRF-Protection": "1", "Content-Type": "application/json" }, body: ${body === undefined ? "undefined" : JSON.stringify(JSON.stringify(body))} }).then((r) => r.json())`);
    const zone = await api("POST", "/zones", { name: "csv-ui.example", soa: { host: "ns1.csv-ui.example" }, ttl: 3600, active: true });
    const records = async () => (await api("GET", `/zones/${zone.id}/records?limit=100`)).items;
    const dialogText = () => page.eval(`document.querySelector("dialog[open]")?.innerText ?? ""`);

    await page.goto(`http://127.0.0.1:${port}/#/zones/${zone.id}`);
    await page.eval(`location.reload()`);
    await page.waitFor(`[...document.querySelectorAll(".page button")].some((b) => b.textContent.trim() === "Import CSV")`, { timeout: 30000 });

    await step("the dialog opens from the zone page and says what is needed without a file", async () => {
        await page.clickText("Import CSV", ".page");
        await page.waitFor(`document.querySelector("dialog[open] #csv_file")`, { timeout: 15000 });
        assert.match(await dialogText(), /csv-ui\.example/);
        await page.clickText("Preview", "dialog[open]");
        await page.waitFor(`document.querySelector("dialog[open]")?.innerText.includes("Choose the CSV file first")`, { timeout: 15000 });
    });

    await step("preview: rows read, the problem by its line, nothing written", async () => {
        await page.eval(`(() => {
            const input = document.querySelector("dialog[open] #csv_file");
            const files = new DataTransfer();
            files.items.add(new File([${JSON.stringify(CSV)}], "records.csv", { type: "text/csv" }));
            input.files = files.files;
            input.dispatchEvent(new Event("change", { bubbles: true }));
        })()`);
        await page.clickText("Preview", "dialog[open]");
        await page.waitFor(`document.querySelector("dialog[open]")?.innerText.includes("nothing was written")`, { timeout: 15000 });
        const text = await dialogText();
        assert.match(text, /Rows read from the file\s*4/);
        assert.match(text, /Line 5: MX bad/);
        assert.equal(/Zones/.test(text.split("Rows read")[1] ?? ""), false, "no zone count for a CSV import");
        assert.equal((await records()).length, 0);
    });

    await step("import: the records are there, the dialog says so and stays open", async () => {
        await page.clickText("Import", "dialog[open]");
        await page.waitFor(`document.querySelector("dialog[open]")?.innerText.includes("Records imported into csv-ui.example.")`, { timeout: 15000 });
        const names = (await records()).map((r) => `${r.type} ${r.name}`).sort();
        assert.deepEqual(names, ["A www.csv-ui.example", "MX csv-ui.example", "TXT _dmarc.csv-ui.example"]);
        assert.equal((await records()).find((r) => r.type === "TXT").data.target, "v=DMARC1; p=none");
    });

    await step("closed: the zone page lists the imported records", async () => {
        await page.clickText("Close", "dialog[open]");
        await page.waitFor(`!document.querySelector("dialog[open]")`, { timeout: 15000 });
        await page.waitFor(`document.querySelectorAll(".page table tbody tr").length === 3`, { timeout: 15000 });
    });
} finally {
    await browser.close();
}
console.log(results.join("\n"));
process.exitCode = results.some((line) => line.startsWith("FAIL")) ? 1 : 0;
