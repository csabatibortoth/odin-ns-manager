// What the UI offers by role and zone grants (AES-21), in a real browser against a running Odin with signing in on.
// node test/ui/odin-access-e2e.mjs <port> <admin password>. The server decides; this checks that the UI does not
// offer what the user may not do, and does not show what they may not see.
import assert from "node:assert/strict";
import { launch } from "./cdp.mjs";

const port = process.argv[2] ?? "45461";
const adminPassword = process.argv[3];
const base = `http://127.0.0.1:${port}`;
const stamp = Date.now().toString(36);
const PASSWORD = "access-e2e-pass-1";
// signs the browser in by cookie (AES-17), as the sign-in form does
const pageSignIn = (page, username, password) => page.eval(`fetch("/api/auth/login", { method: "POST", headers: { "content-type": "application/json", "x-csrf-protection": "1" }, body: JSON.stringify(${JSON.stringify({ username, password, session: "cookie" })}) }).then((res) => res.status)`);
const results = [];
const step = async (name, fn) => {
    try {
        await fn();
        results.push(`ok - ${name}`);
    } catch (err) {
        results.push(`not ok - ${name}\n  ${String(err.message).split("\n").join("\n  ")}`);
    }
};
const api = async (token, method, path, body) => {
    const res = await fetch(`${base}/api${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    if (res.status >= 400) throw new Error(`${method} ${path}: ${res.status} ${text}`);
    return text ? JSON.parse(text) : null;
};
const signIn = async (username, password = PASSWORD) => (await api(null, "POST", "/auth/login", { username, password })).token;

const admin = await signIn("admin", adminPassword);
const zone = {};
for (const name of ["a", "b"]) zone[name] = await api(admin, "POST", "/zones", { name: `${name}-${stamp}.test`, soa: { host: `ns1.${name}-${stamp}.test` } });
const users = {
    lena: { role: "editor", zones: [{ zone: zone.a.id, rights: "edit" }] },
    nora: { role: "reader" },
    rita: { role: "reader", allZones: "read" },
};
for (const [name, fields] of Object.entries(users)) {
    users[name].user = await api(admin, "POST", "/users", { username: `${name}-${stamp}`, email: `${name}-${stamp}@example.com`, password: PASSWORD, ...fields });
}

const browser = await launch();
try {
    const page = await browser.newPage({ front: true });
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    const as = async ([username, password], route) => {
        // the sign-in first (the session cookie), then a fresh load as that user, then the page (a hash change with
        // the previous user's session still loaded would be judged by that user)
        await page.goto(`${base}/#/dashboard`);
        assert.equal(await pageSignIn(page, username, password), 200, `sign-in of ${username}`);
        await page.eval("location.reload()");
        await page.waitFor(`document.querySelector("#header_menu .menu-item") && document.querySelector(".page-head h2")`, { timeout: 60000 });
        await page.eval(`location.hash = "#/${route}"`);
        await page.waitFor(`document.querySelector(".page-head h2")?.textContent !== "Dashboard"`, { timeout: 15000 });
        await page.waitFor(`!document.querySelector(".loading, .spinner")`, { timeout: 10000 }).catch(() => {});
        await new Promise((resolve) => setTimeout(resolve, 800));
    };
    const menu = () => page.eval(`[...document.querySelectorAll("#header_menu .menu-item")].map(node => node.textContent.trim())`);
    const buttons = () => page.eval(`[...document.querySelectorAll("main button, .page button")].map(node => node.textContent.trim())`);
    const cells = () => page.eval(`[...document.querySelectorAll("td")].map(node => node.textContent.trim()).join(" | ")`);

    await step("a limited editor sees only their zone, may edit it but not delete or add zones; no Records, Blocking, Users", async () => {
        await as([`lena-${stamp}`, PASSWORD], "zones");
        const text = await cells();
        assert.match(text, new RegExp(zone.a.name.replace(/\./g, "\\.")));
        assert.doesNotMatch(text, new RegExp(zone.b.name.replace(/\./g, "\\.")));
        const shown = await buttons();
        assert.ok(shown.includes("Edit"), `buttons: ${shown}`);
        assert.ok(!shown.includes("Delete") && !shown.includes("Add zone"), `buttons: ${shown}`);
        const items = (await menu()).join(" ");
        assert.ok(!/Records|Blocking|Users/.test(items), `menu: ${items}`);
    });

    await step("the limited editor may add records in their zone", async () => {
        await page.goto(`${base}/#/zones/${zone.a.id}`);
        await page.waitFor(`document.querySelector(".page-head h2")?.textContent.includes(${JSON.stringify(zone.a.name)})`, { timeout: 15000 });
        await new Promise((resolve) => setTimeout(resolve, 500));
        assert.ok((await buttons()).includes("Add record"));
    });

    await step("a new reader without grants sees no zone and no Records or Blocking", async () => {
        await as([`nora-${stamp}`, PASSWORD], "zones");
        const text = await cells();
        assert.ok(!text.includes(zone.a.name) && !text.includes(zone.b.name), text);
        const items = (await menu()).join(" ");
        assert.ok(!/Records|Blocking/.test(items), `menu: ${items}`);
    });

    await step("a reader of every zone sees both zones, Records and Blocking, and no button that changes", async () => {
        await as([`rita-${stamp}`, PASSWORD], "zones");
        const text = await cells();
        assert.ok(text.includes(zone.a.name) && text.includes(zone.b.name), text);
        const shown = await buttons();
        assert.ok(!shown.includes("Edit") && !shown.includes("Add zone"), `buttons: ${shown}`);
        const items = (await menu()).join(" ");
        assert.ok(/Records/.test(items) && /Blocking/.test(items), `menu: ${items}`);
    });

    await step("the admin grants a zone in the user dialog, and the Users page shows it", async () => {
        await as(["admin", adminPassword], "users");
        await page.waitFor(`[...document.querySelectorAll("td")].some(cell => cell.textContent.includes("nora-${stamp}"))`, { timeout: 15000 })
            .catch(async (err) => { throw new Error(`${err.message}\nthe page: ${String(await page.eval(`(document.querySelector("main") || document.body).innerText`)).slice(0, 600)}`); });
        await page.eval(`[...document.querySelectorAll("tr")].find(row => row.textContent.includes("nora-${stamp}")).querySelector("button").click()`);
        await page.waitFor(`document.querySelector("dialog.dialog[open] [name='grant_${zone.a.id}']")`, { timeout: 10000 });
        await page.eval(`(() => { const s = document.querySelector("dialog.dialog[open] [name='grant_${zone.a.id}']"); s.value = "read"; s.dispatchEvent(new Event("input", { bubbles: true })); s.dispatchEvent(new Event("change", { bubbles: true })); })()`);
        await page.clickText("Save", "dialog.dialog[open]");
        await page.waitFor(`!document.querySelector("dialog.dialog")`, { timeout: 15000 });
        const saved = await api(admin, "GET", `/users/${users.nora.user.id}`);
        assert.deepEqual(saved.zones.map((grant) => [grant.zone, grant.rights]), [[zone.a.id, "read"]]);
        await page.waitFor(`[...document.querySelectorAll("tr")].find(row => row.textContent.includes("nora-${stamp}"))?.textContent.includes("1 zone")`, { timeout: 10000 });
        await page.screenshot?.("/tmp/claude-1000/-mnt-Apps--dev--agents--fullstack-devops-agent/87fab4d5-f56e-4938-b3f6-2dc868ac2dc7/scratchpad/access-users.png");
    });

    await step("the admin's own role can not be changed in the dialog", async () => {
        await page.eval(`[...document.querySelectorAll("tr")].find(row => row.textContent.includes("(you)")).querySelector("button").click()`);
        await page.waitFor(`document.querySelector("dialog.dialog[open] [name='role']")`, { timeout: 10000 });
        assert.equal(await page.eval(`document.querySelector("dialog.dialog[open] [name='role']").disabled`), true);
        await page.press("Escape", "Escape", 27);
    });
} finally {
    await browser.close();
    for (const { user } of Object.values(users)) await api(admin, "DELETE", `/users/${user.id}`).catch(() => {});
    for (const { id } of Object.values(zone)) await api(admin, "DELETE", `/zones/${id}`).catch(() => {});
}
console.log(results.join("\n"));
process.exit(results.some((line) => line.startsWith("not ok")) ? 1 : 0);
