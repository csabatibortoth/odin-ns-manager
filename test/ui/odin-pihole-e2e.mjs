// The page of the Pi-hole import plugin, against an Odin with signing in off, ODIN_PLUGINS_ENABLED=pihole-import and an
// empty database. Takes a real Teleporter zip when one is given (it is not part of the repository).
//   node test/ui/odin-pihole-e2e.mjs <port> <backup.zip> [zone of its records]
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { launch } from "./cdp.mjs";

const base = `http://127.0.0.1:${process.argv[2] ?? "45461"}`;
const bytes = readFileSync(process.argv[3]).toString("base64");
const zoneName = process.argv[4];
const get = async (path) => (await fetch(`${base}/api${path}`)).json();
let zone;
if (zoneName) zone = await (await fetch(`${base}/api/zones`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name: zoneName, soa: { host: `ns1.${zoneName}` }, ttl: 600, active: true }) })).json();

const browser = await launch();
const page = await browser.newPage({ front: true });
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(expression) {
    for (let i = 0; i < 300; i++) {
        if (await page.eval(expression).catch(() => false)) return;
        await wait(100);
    }
    throw new Error(`Timed out waiting for ${expression}`);
}
const text = () => page.eval(`document.querySelector("#wrapper .page")?.innerText ?? ""`);
const press = (label) => page.eval(`[...document.querySelectorAll("#wrapper button")].find((b) => b.textContent.trim() === ${JSON.stringify(label)}).click()`);
const counts = async () => ({ standalone: (await get("/records?limit=100")).total, zone: zone ? (await get(`/zones/${zone.id}/records?limit=100`)).total : 0 });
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
    await page.eval(`(() => { const t = new DataTransfer(); t.items.add(new File([Uint8Array.from(atob("${bytes}"), (c) => c.charCodeAt(0))], "backup.zip")); const f = document.querySelector("#pihole_file"); f.files = t.files; f.dispatchEvent(new Event("change")); })()`);
    await check("both choices for what is there already can be read", async () => {
        assert.deepEqual(await page.eval(`[...document.querySelector("#pihole_existing").options].map((o) => [o.value, o.textContent.split(":")[0]])`), [["skip", "Keep it as it is"], ["overwrite", "Update it from the backup"]]);
    });
    await check("the preview shows what would happen and writes nothing", async () => {
        await press("Preview");
        await until(`document.querySelector("#wrapper .page").innerText.includes("What the import would do")`);
        const shown = await text();
        console.log(shown.split("\n").filter((l) => /Pi-hole 6|records|Aliases|created|zones of this server|Local DNS|Zones|Records/i.test(l)).join("\n"));
        assert.doesNotMatch(shown, /\[object|undefined/);
        assert.deepEqual(await counts(), { standalone: 0, zone: 0 });
    });
    await check("Import creates the records, and a second import creates nothing", async () => {
        await press("Import");
        await until(`document.querySelector("#wrapper .page").innerText.includes("Result of the import")`);
        const first = await counts();
        console.log("created:", JSON.stringify(first), (await text()).split("\n").filter((l) => /created|: .* - /.test(l)).slice(0, 8).join(" | "));
        assert.ok(first.standalone + first.zone > 0);
        await press("Preview");
        await until(`document.querySelector("#wrapper .page").innerText.includes("What the import would do")`);
        assert.doesNotMatch(await text(), /[1-9]\d* created/);
    });
    await check("the page reported no problems", async () => assert.deepEqual(page.problems, []));
} finally {
    await browser.close();
}
process.exit(failed ? 1 : 0);
