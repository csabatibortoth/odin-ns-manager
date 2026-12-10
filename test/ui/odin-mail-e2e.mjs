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

    await step("Build SPF: a form over the record dialog; +all is replaced only when asked; it writes the value back, checked OK", async () => {
        await page.clickText("SPF", "dialog[open] .mail-help");
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 2`, { timeout: 10000 });
        assert.equal(await page.eval(`Boolean(${TOP}.querySelector("[name='replace']"))`), true, "+all can not be shown: replace, asked");
        assert.equal(await page.eval(`${TOP}.querySelector("[name='mx']").checked`), true, "afresh: the mail servers");
        assert.equal(await page.eval(`${TOP}.querySelector("[name='all']").value`), "-all", "+all is not offered");
        await page.eval(`${TOP}.querySelector("[name='replace']").click()`);
        await page.eval(`${TOP}.querySelector("[name='a']").click()`);
        await page.eval(`(() => { const box = ${TOP}.querySelector("[name='ips']"); box.value = "192.0.2.10 2001:db8::/48"; box.dispatchEvent(new Event("input", { bubbles: true })); })()`);
        await page.eval(`[...${TOP}.querySelectorAll("button")].find((b) => b.textContent.trim() === "Use this value").click()`);
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 1`, { timeout: 10000 });
        assert.equal(await value(), "v=spf1 mx a ip4:192.0.2.10 ip6:2001:db8::/48 -all");
        await waitCheck(/A valid SPF record: about 2 of the 10 DNS lookups/);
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

    const useValue = () => page.eval(`[...${TOP}.querySelectorAll("button")].find((b) => b.textContent.trim() === "Use this value").click()`);
    const cancelTop = () => page.eval(`[...${TOP}.querySelectorAll("button")].find((b) => b.textContent.trim() === "Cancel").click()`);
    const cancel = () => page.eval(`[...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent.trim() === "Cancel").click()`);
    const checks = () => page.networkRequests.filter((request) => request.url.includes("/mail-check")).length;

    await step("SPF builder: a value whose meaning depends on the order is replaced only when asked; otherwise it stays", async () => {
        const original = "v=spf1 -include:bad.example ip4:192.0.2.0/24 -all";
        await newTxt("spf2");
        await page.fill("dialog[open] [name='data.target']", original);
        await page.clickText("SPF", "dialog[open] .mail-help");
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 2`, { timeout: 10000 });
        assert.match(await page.eval(`${TOP}.innerText`), /terms whose place matters/);
        assert.equal(await page.eval(`${TOP}.querySelector("[name='ips']").value`), "", "starts afresh");
        await useValue();
        await page.waitFor(`/Tick this to replace/.test(${TOP}.innerText)`, { timeout: 5000 });
        await cancelTop();
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 1`, { timeout: 5000 });
        assert.equal(await value(), original, "cancelled: the value is as it was");
        await page.clickText("SPF", "dialog[open] .mail-help");
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 2`, { timeout: 10000 });
        await page.eval(`${TOP}.querySelector("[name='replace']").click()`);
        await useValue();
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 1`, { timeout: 5000 });
        assert.equal(await value(), "v=spf1 mx -all", "replaced, as asked");
        // a redirect alone: taken apart it would get an all and lose its redirect
        await page.fill("dialog[open] [name='data.target']", "v=spf1 redirect=_spf.example.net");
        await page.clickText("SPF", "dialog[open] .mail-help");
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 2`, { timeout: 10000 });
        assert.equal(await page.eval(`Boolean(${TOP}.querySelector("[name='replace']"))`), true);
        await cancelTop();
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 1`, { timeout: 5000 });
        await cancel();
        await page.waitFor(`!document.querySelector("dialog[open]")`, { timeout: 10000 });
    });

    await step("a private key typed as a value is never sent (not to the check, not saved); the DKIM builder refuses it", async () => {
        const pair = generateKeyPairSync("rsa", { modulusLength: 2048 });
        const secret = pair.privateKey.export({ type: "pkcs8", format: "pem" });
        await newTxt("leak");
        await new Promise((resolve) => setTimeout(resolve, 800)); // the check of the empty value is done
        const before = checks();
        await page.fill("dialog[open] [name='data.target']", secret);
        await waitCheck(/looks like a private key/);
        await new Promise((resolve) => setTimeout(resolve, 800));
        assert.equal(checks(), before, "no check request with the key");
        await page.eval(`[...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent.trim() === "Save").click()`);
        await page.waitFor(`/looks like a private key/.test(document.querySelector("dialog[open]")?.innerText ?? "")`, { timeout: 5000 });
        assert.equal(await page.eval(`Boolean(document.querySelector("dialog[open]"))`), true, "not saved");
        await page.fill("dialog[open] [name='data.target']", "");
        await page.waitFor(`document.querySelector("dialog[open] .mail-check").innerText.trim() === ""`, { timeout: 5000 }); // the empty value: nothing to show
        // the save error under the value goes when the field loses the focus, and moves the buttons: blur it first, as a
        // click elsewhere would (a mouse press that blurs it would be released next to the button)
        await page.eval(`document.activeElement?.blur()`);
        await new Promise((resolve) => setTimeout(resolve, 300));
        await page.clickText("DKIM", "dialog[open] .mail-help");
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 2`, { timeout: 10000 });
        await page.eval(`(() => { const s = ${TOP}.querySelector("[name='selector']"); s.value = "leak"; s.dispatchEvent(new Event("input", { bubbles: true }));
            const k = ${TOP}.querySelector("[name='key']"); k.value = ${JSON.stringify(secret)}; k.dispatchEvent(new Event("input", { bubbles: true })); })()`);
        await useValue();
        await page.waitFor(`/This is a private key/.test(${TOP}.innerText)`, { timeout: 5000 });
        const ec = generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ type: "spki", format: "pem" });
        await page.eval(`(() => { const k = ${TOP}.querySelector("[name='key']"); k.value = ${JSON.stringify(ec)}; k.dispatchEvent(new Event("input", { bubbles: true })); })()`);
        await useValue();
        await page.waitFor(`/not of the chosen type/.test(${TOP}.innerText)`, { timeout: 5000 });
        await cancelTop();
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 1`, { timeout: 5000 });
        await cancel();
        await page.waitFor(`!document.querySelector("dialog[open]")`, { timeout: 10000 });
        // the same key in DER, without its PEM lines: typed as p= it is not checked nor saved; the builder refuses it
        const der = pair.privateKey.export({ type: "pkcs8", format: "der" }).toString("base64");
        const head = der.slice(0, 40);
        await newTxt("leak2");
        await new Promise((resolve) => setTimeout(resolve, 800)); // the check of the empty value is done
        const sent = checks();
        await page.fill("dialog[open] [name='data.target']", `v=DKIM1; k=rsa; p=${der}`);
        await waitCheck(/looks like a private key/);
        await new Promise((resolve) => setTimeout(resolve, 800));
        assert.equal(checks(), sent, "no check request with the DER key");
        await page.eval(`[...document.querySelectorAll("dialog[open] button")].find((b) => b.textContent.trim() === "Save").click()`);
        await page.waitFor(`/looks like a private key/.test(document.querySelector("dialog[open]")?.innerText ?? "")`, { timeout: 5000 });
        await page.fill("dialog[open] [name='data.target']", "");
        await page.waitFor(`document.querySelector("dialog[open] .mail-check").innerText.trim() === ""`, { timeout: 5000 });
        await page.eval(`document.activeElement?.blur()`);
        await new Promise((resolve) => setTimeout(resolve, 300));
        await page.clickText("DKIM", "dialog[open] .mail-help");
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 2`, { timeout: 10000 });
        await page.eval(`(() => { const s = ${TOP}.querySelector("[name='selector']"); s.value = "leak"; s.dispatchEvent(new Event("input", { bubbles: true }));
            const k = ${TOP}.querySelector("[name='key']"); k.value = ${JSON.stringify(der)}; k.dispatchEvent(new Event("input", { bubbles: true })); })()`);
        await useValue();
        await page.waitFor(`/This is a private key/.test(${TOP}.innerText)`, { timeout: 5000 });
        await cancelTop();
        await page.waitFor(`document.querySelectorAll("dialog[open]").length === 1`, { timeout: 5000 });
        await cancel();
        await page.waitFor(`!document.querySelector("dialog[open]")`, { timeout: 10000 });
        assert.ok(!(await records()).some((item) => /PRIVATE|BEGIN/.test(item) || item.includes(head)), "nothing of the key was saved");
        assert.ok(page.networkRequests.every((request) => !request.url.includes(encodeURIComponent(head)) && !request.url.includes(head)), "nor put in a URL");
        assert.ok(page.networkRequests.every((request) => !/PRIVATE|BEGIN/.test(decodeURIComponent(request.url))), "nor put in a URL");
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
        assert.ok(page.networkRequests.filter((request) => request.url.includes("/mail-check")).every((request) => request.method === "POST" && !request.url.includes("value=")), "the check is a POST, the value not in the URL");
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
