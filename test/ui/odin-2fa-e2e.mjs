// Two-factor sign-in (AES-19) in a real browser against a running Odin with signing in on and FREYA_TOTP_KEY set.
// node test/ui/odin-2fa-e2e.mjs <port> <admin password>         the setup, the two-step sign-in, a recovery code,
//                                                               the reset by an admin, switching off
// node test/ui/odin-2fa-e2e.mjs <port> <admin password> required  (Odin started with ODIN_TOTP_REQUIRED_FOR_ADMINS=true)
//                                                               an admin without it can only set it up
// The codes are computed here with the TOTP of freya-ns-api, from the setup key the page shows.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { launch } from "./cdp.mjs";

const require = createRequire(import.meta.url);
const totp = require("freya-ns-api/services/totpService/totp");

const port = process.argv[2] ?? "45461";
const adminPassword = process.argv[3];
const requiredMode = process.argv[4] === "required";
const base = `http://127.0.0.1:${port}`;
const stamp = Date.now().toString(36);
const PASSWORD = "twofactor-e2e-pass-1";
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
const raw = async (token, method, path) => (await fetch(`${base}/api${path}`, { method, headers: token ? { authorization: `Bearer ${token}` } : {} })).status;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const codeAt = (secret, steps = 0) => totp.totp(secret, Date.now() + steps * 30_000);

const browser = await launch();
try {
    const page = await browser.newPage({ front: true });
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    const heading = () => page.eval(`document.querySelector(".page-head h2, .login-page h2")?.textContent ?? ""`);
    const text = () => page.eval(`document.body.innerText`);
    const clickButton = (label, scope = "document") => page.eval(`(() => { const b = [...${scope}.querySelectorAll("button")].filter((node) => node.textContent.trim() === ${JSON.stringify(label)} && node.offsetParent !== null).at(-1); if (!b) throw new Error("no button " + ${JSON.stringify(label)}); b.click(); return true; })()`);
    const fillIn = (selector, value) => page.eval(`(() => { const input = document.querySelector(${JSON.stringify(selector)}); if (!input) throw new Error("no field ${selector.replace(/"/g, "'")}"); input.value = ${JSON.stringify(value)}; input.dispatchEvent(new Event("input", { bubbles: true })); input.dispatchEvent(new Event("change", { bubbles: true })); return true; })()`);
    const dialog = `[...document.querySelectorAll("dialog[open]")].at(-1)`;
    const signInWithForm = async (username, password) => {
        await page.goto(`${base}/#/dashboard`);
        await page.waitFor(`document.querySelector("#loginForm")`, { timeout: 60000 });
        await page.fill("#loginForm-username-control", username);
        await page.fill("#loginForm-password-control", password);
        await page.click("#loginForm-submit-login");
    };
    const signOut = async () => {
        await page.eval(`[...document.querySelectorAll("#header_menu .menu-sub-control")].find((item) => item.textContent === "Sign out").click()`);
        await page.waitFor(`location.hash === "#/login"`, { timeout: 15000 });
    };
    const openAccount = async () => {
        await page.eval(`location.hash = "#/account"`);
        await page.waitFor(`document.querySelector(".two-factor-card h3")`, { timeout: 15000 });
        await sleep(500);
    };
    // the setup through the Account page: the secret and the recovery codes
    const setUpInPage = async (password) => {
        await clickButton("Set up two-factor sign-in");
        await page.waitFor(`${dialog}?.querySelector("input[name=password]")`, { timeout: 10000 });
        await fillIn("dialog[open] input[name=password]", password);
        await clickButton("Next", dialog);
        await page.waitFor(`${dialog}?.querySelector("svg.qr-code path")`, { timeout: 10000 });
        const key = await page.eval(`document.querySelector("dialog[open] .setup-key").textContent`);
        assert.match(key, /^[A-Z2-7 ]{32,}$/, `the setup key: ${key}`);
        const secret = totp.base32Decode(key);
        await fillIn("dialog[open] input[name=code]", codeAt(secret));
        await clickButton("Switch on", dialog);
        await page.waitFor(`${dialog}?.querySelectorAll(".recovery-codes li").length === 10`, { timeout: 10000 });
        const codes = await page.eval(`[...document.querySelectorAll("dialog[open] .recovery-codes li")].map((li) => li.textContent)`);
        assert.equal(codes.length, 10);
        assert.match(codes[0], /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
        await clickButton("I saved them", dialog);
        await sleep(600);
        return { secret, codes };
    };

    if (requiredMode) {
        // the default admin, without two-factor sign-in: with "required" on, a limited session can create nobody, so
        // the admin itself is the one who has to set it up
        const first = await api(null, "POST", "/auth/login", { username: "admin", password: adminPassword });
        assert.equal(first.twoFactorSetupRequired, true, "the API says so too");

        await step("required: an admin without it lands on Account, with only the setup, and the menu holds nothing else", async () => {
            await signInWithForm("admin", adminPassword);
            await page.waitFor(`location.hash === "#/account" && document.querySelector(".two-factor-card .actions button")`, { timeout: 30000 });
            const page1 = await text();
            assert.match(page1, /Admins of this server must use two-factor sign-in/);
            assert.doesNotMatch(page1, /API tokens|Profile/, "nothing else of the Account page");
            const menu = await page.eval(`[...document.querySelectorAll("#header_menu a, #header_menu .menu-sub-control")].map((node) => node.textContent.trim()).filter(Boolean).join("|")`);
            assert.doesNotMatch(menu, /Zones|Records|Users|Settings/, `menu: ${menu}`);
            await page.eval(`location.hash = "#/zones"`);
            await sleep(800);
            assert.equal(await page.eval("location.hash"), "#/account", "every other page leads back here");
        });

        await step("required: after the setup the session is a full one and the menu is back", async () => {
            await setUpInPage(adminPassword);
            await page.waitFor(`[...document.querySelectorAll("#header_menu a, #header_menu .menu-item")].some((node) => node.textContent.includes("Zones"))`, { timeout: 15000 });
            await page.eval(`location.hash = "#/zones"`);
            await page.waitFor(`document.querySelector(".page-head h2")?.textContent === "Zones"`, { timeout: 15000 });
            assert.equal(await page.eval(`fetch("/api/zones", { credentials: "same-origin" }).then((res) => res.status)`), 200);
        });
    } else {
        let mine;
        await step("Account: set it up with the QR code dialog; the recovery codes are shown once", async () => {
            await signInWithForm("admin", adminPassword);
            await page.waitFor(`document.querySelector("#header_menu .menu-item")`, { timeout: 30000 });
            await openAccount();
            assert.match(await text(), /This server's clock/);
            assert.match(await text(), /on this server only/);
            mine = await setUpInPage(adminPassword);
            await page.waitFor(`document.querySelector(".two-factor-card")?.textContent.includes("since")`, { timeout: 10000 });
            assert.match(await page.eval(`document.querySelector(".two-factor-card").textContent`), /10 recovery codes left/);
            assert.equal(await page.eval(`fetch("/api/auth/me", { credentials: "same-origin" }).then((res) => res.status)`), 200, "still signed in (the session was issued again)");
        });

        await step("signing in: the password leads to the code; a wrong code is told at the field; the right one signs in", async () => {
            await signOut();
            await signInWithForm("admin", adminPassword);
            await page.waitFor(`document.querySelector(".two-factor input[name=code]")`, { timeout: 15000 });
            assert.equal(await heading(), "Two-factor sign-in");
            assert.equal(await page.eval(`fetch("/api/auth/me", { credentials: "same-origin" }).then((res) => res.status)`), 401, "no session after the password");
            await fillIn(".two-factor input[name=code]", "000000");
            await clickButton("Sign in");
            await page.waitFor(`document.querySelector(".two-factor")?.textContent.includes("not right")`, { timeout: 10000 });
            await fillIn(".two-factor input[name=code]", codeAt(mine.secret, 1));
            await clickButton("Sign in");
            await page.waitFor(`document.querySelector("#header_menu .menu-item") && document.querySelector(".page-head h2")`, { timeout: 30000 });
            assert.doesNotMatch(await page.eval("document.cookie"), /odin_session/);
        });

        await step("a recovery code signs in once, and the page says how many are left", async () => {
            await signOut();
            await signInWithForm("admin", adminPassword);
            await page.waitFor(`document.querySelector(".two-factor input[name=code]")`, { timeout: 15000 });
            await page.eval(`[...document.querySelectorAll(".two-factor a")].find((a) => a.textContent === "Use a recovery code").click()`);
            await page.waitFor(`document.querySelector(".two-factor input[name=recoveryCode]")`, { timeout: 5000 });
            await fillIn(".two-factor input[name=recoveryCode]", mine.codes[0].toLowerCase());
            await clickButton("Sign in");
            await page.waitFor(`document.querySelector("#header_menu .menu-item") && document.querySelector(".page-head h2")`, { timeout: 30000 });
            assert.match(await text(), /recovery code: 9 left/);
        });

        await step("Users: an admin resets another user's; the dialog says their API token stays valid and offers to revoke it", async () => {
            const adminToken = (await api(null, "POST", "/auth/login/2fa", {
                challenge: (await api(null, "POST", "/auth/login", { username: "admin", password: adminPassword })).challenge,
                recoveryCode: mine.codes[1],
            })).token;
            const name = `tf-${stamp}`;
            const created = await api(adminToken, "POST", "/users", { username: name, email: `${name}@example.com`, password: PASSWORD, role: "reader", allZones: "read" });
            const own = (await api(null, "POST", "/auth/login", { username: name, password: PASSWORD })).token;
            const started = await api(own, "POST", "/auth/2fa/enrol", { password: PASSWORD });
            const confirmed = await api(own, "POST", "/auth/2fa/enrol/confirm", { code: codeAt(totp.base32Decode(started.key)) });
            const apiToken = (await api(confirmed.token, "POST", "/tokens", { name: "script", scopes: ["zones:read"], expiresAt: new Date(Date.now() + 86_400_000).toISOString() })).token;

            await page.eval(`location.hash = "#/users"`);
            await page.waitFor(`[...document.querySelectorAll("tr")].some((tr) => tr.textContent.includes(${JSON.stringify(name)}) && tr.textContent.includes("2FA"))`, { timeout: 15000 });
            await page.eval(`(() => { const row = [...document.querySelectorAll("tr")].find((tr) => tr.textContent.includes(${JSON.stringify(name)})); [...row.querySelectorAll("button")].find((b) => b.textContent.trim() === "Reset 2FA").click(); return true; })()`);
            await page.waitFor(`${dialog}?.textContent.includes("stays valid")`, { timeout: 10000 });
            const said = await page.eval(`${dialog}.textContent`);
            assert.match(said, /1 active API token stays valid/);
            await clickButton("Reset and revoke the tokens", dialog);
            await sleep(1500);
            assert.equal(await raw(confirmed.token, "GET", "/auth/me"), 401, "their session ended");
            assert.equal(await raw(apiToken, "GET", "/zones"), 401, "their token is revoked, as chosen");
            assert.ok((await api(null, "POST", "/auth/login", { username: name, password: PASSWORD })).token, "the password alone again");
            assert.equal((await api(adminToken, "GET", `/users/${created.id}`)).twoFactor, false);
        });

        await step("Account: switch it off with the password and a recovery code", async () => {
            await openAccount();
            await clickButton("Switch off");
            await page.waitFor(`${dialog}?.querySelector("input[name=proof]")`, { timeout: 10000 });
            await fillIn("dialog[open] input[name=password]", adminPassword);
            await fillIn("dialog[open] input[name=proof]", "000000");
            await clickButton("Switch off", dialog);
            await page.waitFor(`${dialog}?.textContent.includes("not right")`, { timeout: 10000 });
            await fillIn("dialog[open] input[name=proof]", mine.codes[2]);
            await clickButton("Switch off", dialog);
            await page.waitFor(`document.querySelector(".two-factor-card")?.textContent.includes("Off.")`, { timeout: 10000 });
            assert.equal(await page.eval(`fetch("/api/auth/me", { credentials: "same-origin" }).then((res) => res.status)`), 200, "still signed in here");
            assert.ok((await api(null, "POST", "/auth/login", { username: "admin", password: adminPassword })).token, "the password alone signs in again");
        });
    }
} finally {
    await browser.close();
}

console.log(results.join("\n"));
const failed = results.filter((line) => line.startsWith("not ok")).length;
console.log(`\n${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
