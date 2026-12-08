// What the move off jQuery (ATH-17) touches that no other script opens: the pages of the bundled plugins (they get a plain DOM
// element) and the download of the export. Against an Odin with signing in off
// and ODIN_PLUGINS_ENABLED=example,heimdall:  node test/ui/odin-plugins-e2e.mjs <port>
import assert from "node:assert/strict";
import { launch } from "./cdp.mjs";

const base = `http://127.0.0.1:${process.argv[2] ?? "45461"}/#/`;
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
const text = () => page.eval(`document.querySelector("#wrapper .page")?.innerText ?? ""`);
const press = (label, scope = "document") => page.eval(`[...${scope}.querySelectorAll("button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)}).click()`);
const dialog = `document.querySelector("dialog[open]")`;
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
    await check("the example plugin draws its page", async () => {
        await page.goto(`${base}plugin/example`);
        await until(`document.querySelector("#wrapper .page")?.innerText.includes("DNS changes since then")`);
        assert.doesNotMatch(await text(), /\[object|undefined|null|false/);
    });
    await check("the Heimdall plugin draws its page, without the actions of a configured connection", async () => {
        await page.goto(`${base}plugin/heimdall`);
        await until(`document.querySelector("#wrapper .page")?.innerText.includes("What is reported")`);
        assert.doesNotMatch(await text(), /\[object|undefined|Send now/);
    });
    await check("saving the settings draws the page again, once, with the new actions", async () => {
        await press("Settings");
        await until(`${dialog}?.querySelector('[name="url"]')`);
        await page.eval(`(() => { const d = ${dialog}; for (const [n, v] of [["url", "http://127.0.0.1:9"], ["agentUid", "11111111-2222-3333-4444-555555555555"], ["licenseKey", "throwaway-key-for-this-test-only"]]) { const f = d.querySelector('[name="' + n + '"]'); f.value = v; f.dispatchEvent(new Event("input", { bubbles: true })); } d.querySelector('[type="submit"]').click(); })()`);
        await until(`!${dialog} && document.querySelector("#wrapper .page").innerText.includes("Send now")`);
        assert.equal(await page.eval(`document.querySelectorAll("#wrapper .page .page-head").length`), 1);
    });
    await check("removing the connection asks first, shows no empty error box, and draws the page again", async () => {
        await press("Remove the connection");
        await until(dialog);
        assert.equal(await page.eval(`getComputedStyle(${dialog}.querySelector(".form-error")).display`), "none");
        await press("Remove", dialog);
        await until(`!${dialog} && !document.querySelector("#wrapper .page").innerText.includes("Send now")`);
    });
    await check("Backup: Download export hands the browser a link to the file", async () => {
        await page.goto(`${base}backup`);
        await until(`[...document.querySelectorAll("button")].some((b) => b.textContent.trim() === "Download export")`);
        // note what is clicked instead of saving a file
        await page.eval(`HTMLAnchorElement.prototype.click = function () { window.saved = [this.getAttribute("href"), this.getAttribute("download")]; }`);
        await press("Download export");
        await until(`window.saved`);
        const [href, name] = await page.eval(`window.saved`);
        assert.match(String(href), /^blob:/);
        assert.match(String(name), /-export-.*\.json$/);
    });
    await check("the page reported no problems", async () => assert.deepEqual(page.problems, []));
} finally {
    await browser.close();
}
process.exit(failed ? 1 : 0);
