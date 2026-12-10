// Record templates (AES-40) in a real browser: the zone page's "Add from a template", the web setup (preview, then
// add), the same again (nothing new: only Close), the mail setup with its own fields, a field error from the API at
// its field, and the records it adds, checked through the API.
//   node test/ui/odin-template-e2e.mjs <port> <server log>      (a throwaway database; it adds a zone)
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { launch } from "./cdp.mjs";

const [port, logFile] = process.argv.slice(2);
const password = /Created default admin "admin" with password: (\S+)/.exec(readFileSync(logFile, "utf8"))?.[1];
assert.ok(password, "no admin password in the server log");
// a real public key: the dialog checks it as the record editor does (AES-41), a truncated one is refused
const KEY = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "der" }).toString("base64");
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
    const zone = await api("POST", "/zones", { name: "tpl-ui.example", soa: { host: "ns1.tpl-ui.example" }, ttl: 3600, active: true });
    const records = async () => (await api("GET", `/zones/${zone.id}/records?limit=100`)).items.map((r) => `${r.type} ${r.name}`).sort();
    const dialogText = () => page.eval(`document.querySelector("dialog[open]")?.innerText ?? ""`);
    const shown = (name) => page.eval(`(() => { const c = document.querySelector("dialog[open] [name='${name}']"); return Boolean(c && !c.closest("[hidden]") && c.getClientRects().length); })()`);
    const openForm = async () => {
        await page.goto(`http://127.0.0.1:${port}/#/zones/${zone.id}`);
        await page.eval(`location.reload()`);
        await page.waitFor(`[...document.querySelectorAll(".page button")].some((b) => b.textContent.trim() === "Add from a template")`, { timeout: 30000 });
        await page.clickText("Add from a template", ".page");
        await page.waitFor(`document.querySelector("dialog[open] select[name='template']")`, { timeout: 15000 });
    };
    const preview = async () => {
        await page.clickText("Preview", "dialog[open]");
        await page.waitFor(`document.querySelector("dialog[open]")?.innerText.includes("These records would be added")`, { timeout: 15000 });
    };

    await step("web: only its fields are shown; the preview lists A and www; Add writes them", async () => {
        await openForm();
        assert.equal(await shown("values.www"), true);
        assert.equal(await shown("values.dkimKey"), false, "a mail field on the web setup");
        await page.fill("dialog[open] [name='values.ipv4']", "192.0.2.10");
        await preview();
        const text = await dialogText();
        assert.match(text, /2 created/);
        assert.match(text, /www/);
        assert.deepEqual(await records(), [], "the preview writes nothing");
        await page.clickText("Add the records", "dialog[open]");
        await page.waitFor(`!document.querySelector("dialog[open]")`, { timeout: 15000 });
        assert.deepEqual(await records(), ["A tpl-ui.example", "CNAME www.tpl-ui.example"]);
    });

    await step("the same again: nothing new, so only Close", async () => {
        await openForm();
        await page.fill("dialog[open] [name='values.ipv4']", "192.0.2.10");
        await preview();
        assert.match(await dialogText(), /0 created/);
        const buttons = await page.eval(`[...document.querySelectorAll("dialog[open] button")].map((b) => b.textContent.trim()).filter(Boolean)`);
        assert.ok(!buttons.includes("Add the records"), buttons.join("|"));
        await page.clickText("Close", "dialog[open]");
        await page.waitFor(`!document.querySelector("dialog[open]")`, { timeout: 15000 });
    });

    await step("mail: its fields; a selector without a key is refused at its field and nothing is written", async () => {
        await openForm();
        await page.fill("dialog[open] select[name='template']", "mail");
        await page.waitFor(`document.querySelector("dialog[open] [name='values.dkimKey']")?.getClientRects().length > 0`, { timeout: 15000 });
        assert.equal(await shown("values.www"), false);
        await page.fill("dialog[open] [name='values.ipv4']", "192.0.2.25");
        await page.fill("dialog[open] [name='values.report']", "dmarc@tpl-ui.example");
        await page.fill("dialog[open] [name='values.dkimSelector']", "mail2026");
        await page.clickText("Preview", "dialog[open]");
        await page.waitFor(`document.querySelector("dialog[open]")?.innerText.includes("DKIM needs both")`, { timeout: 15000 });
        assert.equal((await records()).length, 2);
    });

    await step("mail: a private key (base64 without PEM lines) is refused at its field and never sent (AES-40 review)", async () => {
        const secret = generateKeyPairSync("rsa", { modulusLength: 1024 }).privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
        const sent = () => page.networkRequests.filter((r) => r.method === "POST" && r.url.includes("/records/template")).length;
        const before = sent();
        await page.fill("dialog[open] [name='values.dkimKey']", secret);
        await page.clickText("Preview", "dialog[open]");
        await page.waitFor(`document.querySelector("dialog[open]")?.innerText.includes("This is a private key")`, { timeout: 15000 });
        assert.equal(sent(), before, "no request with the key");
        assert.equal((await records()).length, 2);
    });

    await step("mail: with the key, the preview lists MX, the address, SPF, DMARC, DKIM; Add writes them", async () => {
        await page.fill("dialog[open] [name='values.dkimKey']", KEY);
        await preview();
        assert.match(await dialogText(), /5 created/);
        await page.clickText("Add the records", "dialog[open]");
        await page.waitFor(`!document.querySelector("dialog[open]")`, { timeout: 15000 });
        assert.deepEqual(await records(), [
            "A mail.tpl-ui.example", "A tpl-ui.example", "CNAME www.tpl-ui.example", "MX tpl-ui.example",
            "TXT _dmarc.tpl-ui.example", "TXT mail2026._domainkey.tpl-ui.example", "TXT tpl-ui.example",
        ]);
    });
} finally {
    await browser.close();
}
console.log(results.join("\n"));
process.exitCode = results.some((line) => line.startsWith("FAIL")) ? 1 : 0;
