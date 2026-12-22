// A resume written earlier, on a job's own page in a headless browser (own port 3400-3409, data folder and build folder; invented data):
// the year alone while the facts have no month, said above it with a link into the box; the month on the page and in the PDF once it is on
// file; "Tailor again" offered when the resume cannot take it; an applied job left as it was handed in. Skipped without Playwright.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const WEB = path.join(import.meta.dirname, "..");
let chromium = null;
try { ({ chromium } = createRequire(import.meta.url)("playwright")); } catch { /* not installed */ }
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function freePort() {
  for (let p = 3400; p <= 3409; p++) {
    const ok = await new Promise((res) => { const s = net.createServer(); s.once("error", () => res(false)); s.listen(p, "127.0.0.1", () => s.close(() => res(true))); });
    if (ok) return p;
  }
  throw new Error("no free port in 3400-3409");
}
const pdfText = async (bytes) => {
  const { PDFDocument, PDFRawStream, decodePDFRawStream } = await import("pdf-lib");
  const doc = await PDFDocument.load(bytes);
  return doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFRawStream)
    .map(([, o]) => Buffer.from(decodePDFRawStream(o).decode()).toString("latin1"))
    .join("\n").replace(/<([0-9A-F]+)> Tj/g, (_, h) => `(${Buffer.from(h, "hex").toString("latin1")})`);
};

test("a job's resume: year only, then the month, then applied", { timeout: 400_000, skip: chromium ? false : "playwright is not installed" }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-months-ui-"));
  t.after(() => fs.rmSync(DATA, { recursive: true, force: true }));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  let server = null, away = null;
  const stop = async () => {
    if (!server) return;
    // a page left open would reload itself when the new server comes up, cutting into the next page.goto
    if (away) await away();
    const gone = new Promise((ok) => server.once("exit", ok));
    try { process.kill(-server.pid, "SIGTERM"); } catch { /* gone */ }
    await gone;
    server = null;
  };
  const start = async () => {
    // a test run finds no AI tool of the machine (lib/ai-cli.ts isTestRun): nothing is ever started for the job
    server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
      cwd: WEB, detached: true, env: { ...process.env, OJ_AUTO_REFRESH: "0", OJ_SAMPLE_TASKS: "1", OJ_DATA_DIR: DATA, OJ_NEXT_DIST: ".next-test-months-ui", PORT: String(port) }, stdio: "ignore",
    });
    for (let i = 0; i < 150; i++) { if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) return; await sleep(1000); }
    throw new Error("the server did not start");
  };
  t.after(stop);
  const sql = async (text, args) => {
    const { PGlite } = await import("@electric-sql/pglite");
    const { pg_trgm } = await import("@electric-sql/pglite/contrib/pg_trgm");
    const pg = await PGlite.create(path.join(DATA, "pg"), { extensions: { pg_trgm } });
    try { return (await pg.query(text, args)).rows; } finally { await pg.close(); }
  };
  await start();
  const browser = await chromium.launch({ headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1", "--use-mock-keychain", "--password-store=basic"] });
  t.after(() => browser.close());
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "zh-CN" });
  await ctx.addCookies([{ name: "lang", value: "zh", url: base }]);
  const page = await ctx.newPage(), errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  away = () => page.goto("about:blank");
  await page.goto(`${base}/profile`, { waitUntil: "load" });
  const post = (url, body) => page.evaluate(async ([u, b]) => { const r = await fetch(u, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }); return { status: r.status, body: await r.json() }; }, [url, body]);
  for (let i = 0; i < 10; i++) { if ((await post("/api/profile", { notice_read: true })).status === 200) break; await sleep(1000); }
  assert.equal((await post("/api/profile", { resume_header: { name: "Lin Zhou", email: "lin.zhou@example.com" } })).status, 200);
  const fact = { kind: "education", statement: "M.S. in Statistics at Northfield University", org: "Northfield University", role: "M.S. in Statistics", start: "2024", end: "2026" };
  const id = (await post("/api/facts", fact)).body.id;
  assert.equal((await post("/api/facts", { kind: "skill", statement: "Excel, SQL", org: "", role: "", start: "", end: "" })).status, 200);
  const html = await (await fetch(`${base}/search?q=analyst&place=any&sponsor=any&fn=any`, { headers: { connection: "close" } })).text();
  const jobKey = decodeURIComponent(html.match(/data-job-key="(sample:[^"]+)"/)[1]);
  const card = (await post("/api/cards", { job_key: jobKey })).body.cardId;
  assert.ok(card);
  const made = async () => (await fetch(`${base}/api/cards/${card}/pdf`, { headers: { connection: "close" }, redirect: "manual" })).status === 200;
  let ok = false;
  for (let i = 0; i < 90 && !(ok = await made()); i++) await sleep(1000);
  assert.ok(ok, "materials were made");

  // as a version before this one left it: written by the AI, years only
  await stop();
  const resume = { education: [{ school: fact.org, degree: fact.role, location: null, start: "2024", end: "2026", details: [], fact_ids: [id] }], experience: [], projects: [], skills: [{ category: "Tools", items: ["Excel", "SQL"], fact_ids: [id + 1] }] };
  await sql("update packs set mode = 'agent', resume = $2::jsonb, issues = '[]'::jsonb where card_id = $1", [card, JSON.stringify(resume)]);
  await start();
  const paper = page.locator("div.font-serif").first(), gap = (kind) => page.locator(`[data-date-gap="${kind}"]`);
  const open = async () => { await page.goto(`${base}/apply/${card}`, { waitUntil: "load" }); await paper.waitFor(); await page.waitForTimeout(1500); };
  const pdf = async () => pdfText(Buffer.from(await (await fetch(`${base}/api/cards/${card}/pdf`, { headers: { connection: "close" } })).arrayBuffer()));
  await open();
  assert.match(await paper.innerText(), /2024 – 2026/);
  assert.match(await gap("month").innerText(), /Northfield University 缺月份/);
  assert.equal(await page.getByRole("link", { name: "下载 PDF" }).count(), 1, "the download is not blocked");

  await gap("month").getByRole("link", { name: "去补月份 →" }).click();
  await page.waitForURL(`**/profile#dates-${id}`);
  await page.waitForTimeout(2000);
  assert.deepEqual(await page.evaluate(() => [document.activeElement?.getAttribute("data-date-box"), document.activeElement?.selectionStart]), ["start", 4]);
  await page.keyboard.type("-09");
  await page.locator('#facts [data-date-box="end"]').fill("2026-05");
  await page.locator("#facts form").getByRole("button", { name: "保存" }).click();
  await page.locator(`#facts [data-fact="${id}"]`).getByText("2024-09 – 2026-05").waitFor();
  await open();
  assert.match(await paper.innerText(), /Sep 2024 – May 2026/);
  assert.equal(await page.locator("[data-date-gaps]").count(), 0);
  assert.match(await pdf(), /Sep 2024 . May 2026/);

  // the facts have months this resume cannot take (another year): said, with the way to write it again
  await stop();
  resume.education[0].start = "2023";
  await sql("update packs set resume = $2::jsonb where card_id = $1", [card, JSON.stringify(resume)]);
  await start();
  await open();
  assert.match(await gap("stale").innerText(), /档案里已经有月份了.*Northfield University 只印了年份/s);
  assert.equal(await gap("stale").getByRole("button", { name: "重新定制（用 AI 额度）" }).count(), 1);

  // applied: the page stays as what was handed in, and nothing is asked
  await stop();
  resume.education[0].start = "2024";
  await sql("update packs set resume = $2::jsonb where card_id = $1", [card, JSON.stringify(resume)]);
  await sql("update cards set applied_at = now() where id = $1", [card]);
  await start();
  await open();
  assert.match(await paper.innerText(), /2024 – 2026/);
  assert.equal(await page.locator("[data-date-gaps]").count(), 0);

  // marked on the page while it shows the months (they are in the facts, not in the stored resume): page and PDF stay so
  await stop();
  await sql("update cards set applied_at = null, stage = null, stage_at = null where id = $1", [card]);
  await start();
  await open();
  assert.match(await paper.innerText(), /Sep 2024 – May 2026/);
  await page.locator("[data-applied]").click();
  await page.getByText("已投", { exact: false }).first().waitFor();
  await page.waitForTimeout(2000);
  await open();
  assert.equal(await page.locator("[data-applied]").count(), 0, "it is applied");
  assert.match(await paper.innerText(), /Sep 2024 – May 2026/);
  assert.match(await pdf(), /Sep 2024 . May 2026/);
  assert.deepEqual(errors, []);
});
