// CAA records on the Certificate page (AES-3), against an Odin with signing in off. HTTPS is not switched on here (that would
// order a certificate): GET /certificate and GET /certificate/caa are answered by the script, the record is added for real.
//   node test/ui/odin-caa-e2e.mjs <port>
import assert from "node:assert/strict";
import { launch } from "./cdp.mjs";

const base = `http://127.0.0.1:${process.argv[2] ?? "45461"}`;
const post = async (path, body) => (await fetch(`${base}/api${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();
const zone = await post("/zones", { name: "caa.test", soa: { host: "ns1.caa.test" }, ttl: 600, active: true });

const browser = await launch();
const page = await browser.newPage({ front: true });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(expression) {
    for (let i = 0; i < 150; i++) {
        if (await page.eval(expression).catch(() => false)) return;
        await wait(100);
    }
    throw new Error(`Timed out waiting for ${expression}`);
}
const dialog = `document.querySelector("dialog[open]")`;
const record = (value) => ({ name: "dns.caa.test", type: "CAA", data: { flags: 0, tag: "issue", value } });
const certificate = { enabled: true, source: "letsencrypt", domains: ["dns.caa.test", "dns.elsewhere.test"], automaticRenewal: true, certificate: null, challenge: null, lastCheckAt: null, lastError: null };
const caa = {
    available: true, reason: null, accountUri: "https://acme.example/acct/42",
    items: [
        { domain: "dns.caa.test", name: "dns.caa.test", zone: { id: zone.id, name: "caa.test" }, state: "open", existing: [], record: record("letsencrypt.org; accounturi=https://acme.example/acct/42"), anyAccount: record("letsencrypt.org") },
        { domain: "dns.elsewhere.test", name: "dns.elsewhere.test", zone: null, state: "outside", existing: [], record: null, anyAccount: null },
    ],
};
let failed = 0;
async function check(name, run) {
    try {
        await run();
        console.log(`ok    ${name}`);
    } catch (err) {
        failed++;
        console.log(`not ok - ${name}\n  ${err.message}`);
    }
}

try {
    await page.goto(`${base}/#/dashboard`);
    await until(`Boolean(document.querySelector("#header_menu .menu-item"))`);
    await page.eval(`(() => { const real = window.fetch; const answers = ${JSON.stringify({ "/api/certificate": certificate, "/api/certificate/caa": caa })};
        window.fetch = (input, init) => { const path = new URL(input.url ?? input, location.origin).pathname;
            return answers[path] && (init?.method ?? "GET") === "GET" ? Promise.resolve(new Response(JSON.stringify(answers[path]), { headers: { "content-type": "application/json" } })) : real(input, init); };
        location.hash = "#/certificate"; })()`);
    await check("each name shows what holds; only an open name offers a record", async () => {
        await until(`document.querySelector("#wrapper .page").innerText.includes("CAA records")`);
        const text = await page.eval(`document.querySelector("#wrapper .page").innerText`);
        assert.match(text, /Any authority may issue/);
        assert.match(text, /Not in a zone of this server/);
        assert.equal(await page.eval(`[...document.querySelectorAll("#wrapper button")].filter((b) => b.textContent.trim() === "Add record").length`), 1);
    });
    await check("the record is added when confirmed; the account of this server is ticked at first", async () => {
        await page.eval(`[...document.querySelectorAll("#wrapper button")].find((b) => b.textContent.trim() === "Add record").click()`);
        await until(`${dialog}?.querySelector('[name="account"]')`);
        assert.equal(await page.eval(`${dialog}.querySelector('[name="account"]').checked`), true);
        await page.eval(`${dialog}.querySelector('[type="submit"]').click()`);
        await until(`!${dialog}`);
        const records = await (await fetch(`${base}/api/zones/${zone.id}/records`)).json();
        assert.deepEqual((records.items ?? records).filter((r) => r.type === "CAA").map((r) => r.data.value), ["letsencrypt.org; accounturi=https://acme.example/acct/42"]);
    });
    await check("the page reported no problems", async () => assert.deepEqual(page.problems, []));
} finally {
    await browser.close();
}
process.exit(failed ? 1 : 0);
