// The TXT records of mail (AES-41) in a real browser: the record dialog checks an SPF, DMARC or DKIM value while it
// is typed, and builds one in a form of its own (on top of the record dialog); a second SPF record is reported, the
// record being edited is not; the zone checks stay clean. Needs a throwaway Odin (any MongoDB).
//   node test/ui/odin-mail-e2e.mjs <http port> <server log>
import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { launch } from "./cdp.mjs";

const [port, logFile] = process.argv.slice(2);
const password = /Created default admin "admin" with password: (\S+)/.exec(readFileSync(logFile, "utf8"))?.[1];
assert.ok(password, "no admin password in the server log");
const ZONE = `mail-ui-${Date.now() % 100000}.example`;
const base = `http://127.0.0.1:${port}`;
const browser = await launch();
const results = [];
const step = async (title, fn) => {
    try { await fn(); results.push(`ok    ${title}`); } catch (error) { results.push(`FAIL  ${title}: ${error.message}`); }
};
// the dialog on top: the builder over the record dialog
const TOP = `[...document.querySelectorAll("dialog[open]")].at(-1)`;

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

    const value = () => page.eval(`document.querySelector("dialog[open] [name='data.target']").value`);
    const checkText = () => page.eval(`document.querySelector("dialog[open] .mail-check")?.innerText ?? ""`);
    const waitCheck = (pattern) => page.waitFor(`${pattern}.test(document.querySelector("dialog[open] .mail-check")?.innerText ?? "")`, { timeout: 10000 });
    const newTxt = async (name = "") => {
        await page.clickText("Add record");
        await page.waitFor(`document.querySelector("dialog[open] select[name='type']")`, { timeout: 15000 });
        await page.fill("dialog[open] select[name='type']", "TXT");
        await page.fill("dialog[open] [name='name']", name);
        await page.waitFor(`!document.querySelector("dialog[open] .mail-help")?.hidden`, { timeout: 5000 });
    };
    const save = async () => {
        await page.eval(`[...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent.trim() === "Save").click()`);
        await page.waitFor(`!document.querySelector("dialog[open]")`, { timeout: 15000 });
    };
    const records = async () => (await api("GET", `/zones/${zone.id}/records?limit=100&type=TXT`)).items.map((r) => `${r.name} ${r.data.target}`);

    await step("a TXT value is checked while it is typed: +all is an error, with the reason", async () => {
        await newTxt("@");
        await page.fill("dialog[open] [name='data.target']", "v=spf1 a +all");
        await waitCheck(/\+all lets every server/);
        assert.match(await checkText(), /Error/);
    });

    await step("Build SPF: a form over the record dialog, filled from the value; it writes the value back, checked OK", async () => {
        await page.clickText("SPF", "dialog[open] .mail-help");
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 2`, { timeout: 10000 });
        assert.equal(await page.eval(`${TOP}.querySelector("[name='a']").checked`), true, "a was in the value");
        assert.equal(await page.eval(`${TOP}.querySelector("[name='mx']").checked`), false);
        assert.equal(await page.eval(`${TOP}.querySelector("[name='all']").value`), "-all", "+all is not offered");
        await page.eval(`${TOP}.querySelector("[name='mx']").click()`);
        await page.eval(`(() => { const box = ${TOP}.querySelector("[name='ips']"); box.value = "192.0.2.10 2001:db8::/48"; box.dispatchEvent(new Event("input", { bubbles: true })); })()`);
        await page.eval(`[...${TOP}.querySelectorAll("button")].find((b) => b.textContent.trim() === "Use this value").click()`);
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 1`, { timeout: 10000 });
        assert.equal(await value(), "v=spf1 mx a ip4:192.0.2.10 ip6:2001:db8::/48 -all");
        await waitCheck(/A valid SPF record, 2 of the 10 DNS lookups/);
        await save();
        assert.deepEqual(await records(), [`${ZONE} v=spf1 mx a ip4:192.0.2.10 ip6:2001:db8::/48 -all`]);
    });

    await step("a second SPF record at the name is reported before it is saved; the record being edited is not", async () => {
        await newTxt("@");
        await page.fill("dialog[open] [name='data.target']", "v=spf1 -all");
        await waitCheck(/has an SPF record already/);
        await page.eval(`[...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent.trim() === "Cancel").click()`);
        await page.waitFor(`!document.querySelector("dialog[open]")`, { timeout: 10000 });
        await page.waitFor(`[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Edit" && b.closest("tr, .athena-table-row, [role=row]")?.innerText.includes("v=spf1"))`, { timeout: 15000 });
        await page.eval(`[...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Edit" && b.closest("tr, .athena-table-row, [role=row]")?.innerText.includes("v=spf1")).click()`);
        await page.waitFor(`document.querySelector("dialog[open] .mail-check")`, { timeout: 15000 });
        await waitCheck(/A valid SPF record/);
        await page.eval(`[...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent.trim() === "Cancel").click()`);
        await page.waitFor(`!document.querySelector("dialog[open]")`, { timeout: 10000 });
    });

    await step("Build DMARC: the name becomes _dmarc, the value is valid", async () => {
        await newTxt("@");
        await page.clickText("DMARC", "dialog[open] .mail-help");
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 2`, { timeout: 10000 });
        await page.eval(`(() => { const p = ${TOP}.querySelector("[name='p']"); p.value = "reject"; p.dispatchEvent(new Event("change", { bubbles: true })); const r = ${TOP}.querySelector("[name='rua']"); r.value = "dmarc@${ZONE}"; r.dispatchEvent(new Event("input", { bubbles: true })); })()`);
        await page.eval(`[...${TOP}.querySelectorAll("button")].find((b) => b.textContent.trim() === "Use this value").click()`);
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 1`, { timeout: 10000 });
        assert.equal(await page.eval(`document.querySelector("dialog[open] [name='name']").value`), "_dmarc");
        assert.equal(await value(), `v=DMARC1; p=reject; rua=mailto:dmarc@${ZONE}`);
        await waitCheck(/A valid DMARC record/);
        await save();
    });

    await step("Build DKIM: a PEM key is taken; the name is <selector>._domainkey; a 2048 bit key is OK", async () => {
        const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" });
        await newTxt("");
        await page.clickText("DKIM", "dialog[open] .mail-help");
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 2`, { timeout: 10000 });
        await page.eval(`(() => { const s = ${TOP}.querySelector("[name='selector']"); s.value = "mail2026"; s.dispatchEvent(new Event("input", { bubbles: true }));
            const k = ${TOP}.querySelector("[name='key']"); k.value = ${JSON.stringify(pem)}; k.dispatchEvent(new Event("input", { bubbles: true })); })()`);
        await page.eval(`[...${TOP}.querySelectorAll("button")].find((b) => b.textContent.trim() === "Use this value").click()`);
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 1`, { timeout: 10000 });
        assert.equal(await page.eval(`document.querySelector("dialog[open] [name='name']").value`), "mail2026._domainkey");
        assert.match(await value(), /^v=DKIM1; k=rsa; p=MIIBIjAN[A-Za-z0-9+/=]+$/);
        await waitCheck(/A valid DKIM record/);
        await save();
    });

    await step("the zone checks have no mail problems; the three records are there", async () => {
        const problems = (await api("GET", `/zones/${zone.id}/checks`)).items.filter((item) => /^(spf|dmarc|dkim)-/.test(item.code));
        assert.deepEqual(problems, []);
        const saved = await records();
        assert.equal(saved.length, 3, saved.join("\n"));
    });

    await step("other record types do not show the mail help", async () => {
        await page.clickText("Add record");
        await page.waitFor(`document.querySelector("dialog[open] select[name='type']")`, { timeout: 15000 });
        await page.fill("dialog[open] select[name='type']", "A");
        await page.waitFor(`document.querySelector("dialog[open] .mail-help")?.hidden === true`, { timeout: 5000 });
        await page.eval(`[...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent.trim() === "Cancel").click()`);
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
