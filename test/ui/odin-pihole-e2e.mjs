// The page of the Pi-hole import plugin (AES-6), against an Odin with signing in off and ODIN_PLUGINS_ENABLED=pihole-import.
// The plugin converts nothing yet: for the apply step its answer is given by the script, the import itself is real.
//   node test/ui/odin-pihole-e2e.mjs <port>
import assert from "node:assert/strict";
import { launch } from "./cdp.mjs";

const base = `http://127.0.0.1:${process.argv[2] ?? "45461"}`;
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
const press = (label) => page.eval(`[...document.querySelectorAll("#wrapper button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)}).click()`);
const choose = (bytes) => page.eval(`(() => { const t = new DataTransfer(); t.items.add(new File([new Uint8Array(${JSON.stringify(bytes)})], "backup")); const f = document.querySelector("#pihole_file"); f.files = t.files; f.dispatchEvent(new Event("change")); })()`);
const records = async () => (await (await fetch(`${base}/api/records`)).json()).items.filter((r) => r.name === "nas.pihole.test");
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
    await page.goto(`${base}/#/plugin/pihole-import`);
    await until(`Boolean(document.querySelector("#pihole_file"))`);
    await check("a real file goes to the plugin and is recognized; there is nothing to import", async () => {
        await choose([0x1f, 0x8b, 8, 0]);
        await press("Preview");
        await until(`document.querySelector("#wrapper .page").innerText.includes("Pi-hole 5")`);
        assert.doesNotMatch(await text(), /would do|\[object|undefined/);
    });
    await check("converted data is first tried as a dry run, and imported only on Import", async () => {
        const converted = { document: { format: "freya-ns-api-export", formatVersion: 1, data: { records: [{ name: "nas.pihole.test", type: "A", data: { target: "192.0.2.5" } }] } }, report: { label: "Pi-hole 6 (zip)", recognized: [{ label: "Local DNS records", count: 1 }], notes: [] } };
        await page.eval(`(() => { const real = window.fetch; window.fetch = (input, init) => new URL(input.url ?? input, location.origin).pathname === "/api/plugins/pihole-import/preview"
            ? Promise.resolve(new Response(${JSON.stringify(JSON.stringify(converted))}, { headers: { "content-type": "application/json" } })) : real(input, init); })()`);
        await press("Preview");
        await until(`document.querySelector("#wrapper .page").innerText.includes("What the import would do")`);
        assert.match(await text(), /1 created/);
        assert.equal((await records()).length, 0, "the preview wrote");
        await press("Import");
        await until(`document.querySelector("#wrapper .page").innerText.includes("Result of the import")`);
        assert.equal((await records()).length, 1);
    });
    await check("the page reported no problems", async () => assert.deepEqual(page.problems, []));
} finally {
    await browser.close();
}
process.exit(failed ? 1 : 0);
