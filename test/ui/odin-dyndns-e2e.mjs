// Dynamic DNS (AES-38) in a real browser and over DNS: the zone page's Dynamic DNS card (admins), enrolling a name
// (the key shown once), a dyndns2 update through Odin as from an HTTPS proxy, the new address answered by the name
// server, and revoking. Needs a throwaway Odin with ODIN_DYNDNS_ENABLED=true, ODIN_TRUSTED_PROXIES=127.0.0.1 and a
// MongoDB replica set.
//   node test/ui/odin-dyndns-e2e.mjs <http port> <server log> <dns port>
import assert from "node:assert/strict";
import { promises as dns } from "node:dns";
import { readFileSync } from "node:fs";
import { launch } from "./cdp.mjs";

const [port, logFile, dnsPort] = process.argv.slice(2);
const password = /Created default admin "admin" with password: (\S+)/.exec(readFileSync(logFile, "utf8"))?.[1];
assert.ok(password, "no admin password in the server log");
const ZONE = "dyn-ui.example";
const base = `http://127.0.0.1:${port}`;
const browser = await launch();
const results = [];
const step = async (title, fn) => {
    try { await fn(); results.push(`ok    ${title}`); } catch (error) { results.push(`FAIL  ${title}: ${error.message}`); }
};
const until = async (what, fn, ms = 15000) => {
    const end = Date.now() + ms;
    for (;;) {
        const value = await fn();
        if (value) return value;
        if (Date.now() > end) throw new Error(`timed out: ${what}`);
        await new Promise((resolve) => setTimeout(resolve, 250));
    }
};
// a dyndns2 request as an HTTPS proxy on this machine would pass it on
const nic = async (credential, query) => {
    const res = await fetch(`${base}/nic/update?${new URLSearchParams(query)}`, {
        headers: { "x-forwarded-proto": "https", authorization: `Basic ${Buffer.from(`${credential.username}:${credential.key}`).toString("base64")}` },
    });
    return `${res.status} ${await res.text()}`;
};
// the answer of Odin's name server: the addresses, or "" (none, or an error)
const resolver = new dns.Resolver({ timeout: 2000, tries: 1 });
resolver.setServers([`127.0.0.1:${dnsPort}`]);
const dig = (name, type) => (type === "AAAA" ? resolver.resolve6(name) : resolver.resolve4(name)).then((list) => list.join(","), () => "");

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
    const zone = await api("POST", "/zones", { name: ZONE, soa: { host: `ns1.${ZONE}` }, ttl: 3600, active: true });
    const card = () => page.eval(`document.querySelector(".zone-dyndns")?.innerText ?? ""`);
    const openZone = async () => {
        await page.goto(`${base}/#/zones/${zone.id}`);
        await page.eval(`location.reload()`);
        await page.waitFor(`document.querySelector(".zone-dyndns")`, { timeout: 30000 });
    };
    let credential;

    await step("the zone page has the Dynamic DNS card, ready, with nothing enrolled", async () => {
        await openZone();
        assert.match(await card(), /Dynamic DNS/);
        assert.match(await card(), /No name is updated dynamically yet/);
    });

    await step("enroll: a name with both families; the username and the key are shown once, with ddclient lines", async () => {
        await page.clickText("Enroll a name", ".zone-dyndns");
        await page.waitFor(`document.querySelector("dialog[open] [name='name']")`, { timeout: 15000 });
        await page.fill("dialog[open] [name='name']", "home");
        await page.fill("dialog[open] select[name='types']", "both");
        await page.fill("dialog[open] [name='label']", "router at home");
        await page.clickText("Enroll a name", "dialog[open]");
        await page.waitFor(`document.querySelector("dialog[open]")?.innerText.includes("Copy the key now")`, { timeout: 15000 });
        const [username, key] = await page.eval(`[...document.querySelectorAll("dialog[open] .secret-value")].map((box) => box.textContent)`);
        assert.match(username, /^dyn-/);
        assert.match(key, /^[A-Za-z0-9_-]{43}$/);
        const text = await page.eval(`document.querySelector("dialog[open]").innerText`);
        assert.match(text, /protocol=dyndns2/);
        assert.match(text, new RegExp(`login=${username}`));
        credential = { username, key };
        await page.clickText("Close", "dialog[open]");
        await until("the card lists the name", async () => /home/.test(await card()) && /AAAA/.test(await card()));
        const listed = await api("GET", `/dyndns/credentials?zone=${zone.id}`);
        assert.ok(!JSON.stringify(listed).includes(key), "the key is never listed");
    });

    await step("an update through Odin: good; the name server answers the new addresses", async () => {
        assert.equal(await nic(credential, { hostname: `home.${ZONE}`, myip: "192.0.2.77,2001:db8::77" }), "200 good 192.0.2.77,2001:db8::77");
        await until("the A record over DNS", async () => (await dig(`home.${ZONE}`, "A")) === "192.0.2.77");
        await until("the AAAA record over DNS", async () => (await dig(`home.${ZONE}`, "AAAA")) === "2001:db8::77");
        assert.equal(await nic(credential, { hostname: `home.${ZONE}`, myip: "192.0.2.77,2001:db8::77" }), "200 nochg 192.0.2.77,2001:db8::77");
        assert.equal(await nic(credential, { hostname: `home.${ZONE}`, myip: "192.0.2.78" }), "429 abuse");
    });

    await step("the card shows the last change; revoke asks first, then the client is refused and the records stay", async () => {
        await openZone();
        assert.match(await card(), /last change/);
        await page.clickText("Revoke", ".zone-dyndns");
        await page.waitFor(`document.querySelector("dialog[open]")?.innerText.includes("Revoke the credential")`, { timeout: 15000 });
        await page.clickText("Revoke", "dialog[open]");
        await until("the card is empty again", async () => /No name is updated dynamically yet/.test(await card()));
        assert.equal(await nic(credential, { hostname: `home.${ZONE}`, myip: "192.0.2.79" }), "401 badauth");
        assert.equal(await dig(`home.${ZONE}`, "A"), "192.0.2.77");
    });

    await step("plain HTTP is refused", async () => {
        const res = await fetch(`${base}/nic/update?hostname=home.${ZONE}`, { headers: { authorization: `Basic ${Buffer.from("x:y").toString("base64")}` } });
        assert.equal(res.status, 403);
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
