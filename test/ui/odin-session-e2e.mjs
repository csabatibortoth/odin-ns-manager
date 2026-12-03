// The browser session as an HttpOnly cookie (AES-17), in a real browser against a running Odin with signing in on.
// node test/ui/odin-session-e2e.mjs <port> <admin password>. Signs in with the form, and checks that no script of the
// page can read the session, that a change without the CSRF header is refused, and that signing out ends it.
import assert from "node:assert/strict";
import { launch } from "./cdp.mjs";

const port = process.argv[2] ?? "45461";
const adminPassword = process.argv[3];
const base = `http://127.0.0.1:${port}`;
const stamp = Date.now().toString(36);
const results = [];
const step = async (name, fn) => {
    try {
        await fn();
        results.push(`ok - ${name}`);
    } catch (err) {
        results.push(`not ok - ${name}\n  ${String(err.message).split("\n").join("\n  ")}`);
    }
};
const inPage = (page, method, path, { csrf = true, body } = {}) => page.eval(`fetch(${JSON.stringify(`/api${path}`)}, { method: ${JSON.stringify(method)}, credentials: "same-origin", headers: { "content-type": "application/json"${csrf ? ', "x-csrf-protection": "1"' : ""} }${body ? `, body: ${JSON.stringify(JSON.stringify(body))}` : ""} }).then((res) => res.status)`);

const browser = await launch();
try {
    const page = await browser.newPage({ front: true });
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });

    await step("the sign-in form signs in; the session is a cookie no script can read", async () => {
        await page.goto(`${base}/#/zones`);
        await page.waitFor(`document.querySelector("#loginForm")`, { timeout: 60000 });
        await page.fill("#loginForm-username-control", "admin");
        await page.fill("#loginForm-password-control", adminPassword);
        await page.click("#loginForm-submit-login");
        await page.waitFor(`document.querySelector(".page-head h2")?.textContent === "Zones"`, { timeout: 30000 });
        assert.equal(await page.eval(`sessionStorage.length + localStorage.length`), 0, "nothing in the storage of the page");
        assert.doesNotMatch(await page.eval("document.cookie"), /odin_session/, "the cookie is HttpOnly");
        const { cookies } = await page.send("Network.getCookies", { urls: [base] });
        const session = cookies.find((cookie) => cookie.name === "odin_session");
        assert.ok(session, "the browser holds it");
        assert.deepEqual([session.httpOnly, session.sameSite, session.path], [true, "Strict", "/"]);
    });

    await step("after a reload the user is still signed in (the cookie, not the tab)", async () => {
        await page.eval("location.reload()");
        await page.waitFor(`document.querySelector(".page-head h2")?.textContent === "Zones"`, { timeout: 30000 });
        assert.equal(await inPage(page, "GET", "/auth/me"), 200);
    });

    await step("a change from the page works with the header and is refused without it", async () => {
        assert.equal(await inPage(page, "POST", "/zones", { csrf: false, body: { name: `s-${stamp}.test`, soa: { host: `ns1.s-${stamp}.test` } } }), 403);
        assert.equal(await inPage(page, "POST", "/zones", { body: { name: `s-${stamp}.test`, soa: { host: `ns1.s-${stamp}.test` } } }), 201);
        assert.equal(await inPage(page, "PATCH", "/service/config", { csrf: false, body: { companyName: "x" } }), 403, "Odin's own routes too");
    });

    await step("the interface itself changes things (it sends the header): add a zone with the dialog", async () => {
        await page.clickText("Add zone");
        await page.waitFor(`document.querySelector("dialog.dialog[open] [name=name]")`, { timeout: 10000 });
        await page.click(`dialog.dialog[open] [name="name"]`);
        await page.type(`ui-${stamp}.test`);
        await page.click(`dialog.dialog[open] [name="soa.host"]`);
        await page.type(`ns1.ui-${stamp}.test`);
        await page.clickText("Save", "dialog.dialog[open]");
        await page.waitFor(`!document.querySelector("dialog.dialog")`, { timeout: 15000 });
        await page.waitFor(`[...document.querySelectorAll("td")].some((cell) => cell.textContent.includes("ui-${stamp}.test"))`, { timeout: 15000 });
    });

    await step("signing out ends the session; the page shows the sign-in again", async () => {
        await page.eval(`[...document.querySelectorAll("#header_menu .menu-sub-control")].find((item) => item.textContent === "Sign out").click()`);
        await page.waitFor(`location.hash === "#/login"`, { timeout: 15000 });
        assert.equal(await inPage(page, "GET", "/auth/me"), 401);
        await page.eval("location.reload()");
        await page.waitFor(`document.querySelector("#loginForm")`, { timeout: 30000 });
    });
} finally {
    await browser.close();
}

console.log(results.join("\n"));
const failed = results.filter((line) => line.startsWith("not ok")).length;
console.log(`\n${results.length - failed} of ${results.length} passed`);
process.exit(failed ? 1 : 0);
