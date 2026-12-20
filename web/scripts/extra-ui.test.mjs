// What the pages say about the big-company jobs (on by default, can be turned off) (docs/specs/大公司岗位_设计.md), on a real server of its own (own port,
// data folder and build folder), in Chinese and English: no question box on the job library, the lines about how it went, the switch in
// Settings, the source of a job and "check the company site", no made-up posting date, and the answer to a LinkedIn link.
// Nothing is fetched: the switch is only set in this test's own database, and the last refresh is "just now". Every company
// and person here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pageHeaders } from "./fixtures/page.mjs";

const WEB = path.join(import.meta.dirname, "..");
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const day = (n) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() - n * 86400_000));

test("the big-company jobs on the pages, in both languages", { timeout: 300_000 }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-extra-ui-"));
  const WORK = fs.mkdtempSync(path.join(os.tmpdir(), "oj-extra-ui-work-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let server = null;
  const stop = () => new Promise((ok) => { if (!server || server.exitCode !== null) return ok(); server.once("exit", ok); server.kill("SIGTERM"); });
  t.after(async () => { await stop(); for (const d of [DATA, WORK]) fs.rmSync(d, { recursive: true, force: true }); });
  const start = async () => {
    server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
      cwd: WEB, stdio: "ignore",
      // automatic refresh stays on (the question is only asked then); port 9 answers nobody, should anything ever try to read
      env: { ...process.env, OJ_AUTO_REFRESH: "1", OJ_EXTRA_BASE: "http://127.0.0.1:9", OJ_DATA_DIR: DATA, OJ_PIPELINE_WORK: WORK, OJ_NEXT_DIST: ".next-test-x", PORT: String(port) },
    });
    for (let i = 0; i < 150; i++) {
      if (await fetch(`${base}/privacy`).then((r) => r.ok, () => false)) return;
      await sleep(1000);
    }
    assert.fail("the server did not start");
  };
  /** Change the database with the server stopped, then start it again. */
  const inDb = async (f) => {
    await stop();
    const pg = await PGlite.create(path.join(DATA, "pg"), { extensions: { pg_trgm } });
    try { await f(async (sql, params = []) => (await pg.query(sql, params)).rows); } finally { await pg.close(); }
    await start();
  };
  // React puts <!-- --> between pieces of text
  const html = async (p, lang) => { const r = await fetch(`${base}${p}`, { headers: { cookie: `lang=${lang}` } }); assert.equal(r.status, 200, p); return (await r.text()).replaceAll("<!-- -->", ""); };
  const ASK = /data-big-ask|data-fill-dialog|data-fill-bar/;   // the pop-up and the bar come from the open page, never with the HTML of an idle one

  await start();
  assert.doesNotMatch(await html("/library", "zh"), ASK, "no profile yet: not asked");

  let want = 0;
  await inDb(async (q) => {
    const [{ id }] = await q("select id from auth.users limit 1");
    await q("delete from cards");
    await q("delete from feeds");
    await q("delete from jobs");
    await q("update profiles set needs_sponsor = false, target_places = '{anywhere}', onboarding = '{\"notice_read_at\": \"2026-12-01T00:00:00Z\"}', onboarded_at = now() where user_id = $1", [id]);
    const job = (key, title, source, sourceDate, posted) => q(
      `insert into jobs (job_key, group_key, job_keys, company, title, url, ats, board_location, states, first_seen, posted, source, source_date, jd_text)
       values ($1, $1, array[$1], 'Example Robotics', $2, 'https://jobs.example.com/1', 'workday', 'Austin, TX', '{TX}', $3, $4, $5, $6, 'Fictional posting.')`, [key, title, day(5), posted, source, sourceDate]);
    await job("x:fresh", "Undated Engineer", "stapply", day(1), null);
    await job("x:old", "Old Data Engineer", "stapply", day(8), day(9));
    await job("x:own", "Own Engineer", null, null, null);
    [{ id: want }] = await q("insert into cards (user_id, job_key, source, decision, decided_at) values ($1, 'x:fresh', 'search', 'want', now()) returning id::int", [id]);
    await q("insert into refresh_state (id, last_success_at, last_started_at, status) values (1, now(), now(), 'ok')");
  });

  // opening the page decides on the pop-up (POST /api/refresh/extra { visit }); the HTML has neither it nor a question
  let page = await html("/library", "zh");
  assert.doesNotMatch(page, ASK);
  assert.doesNotMatch(await html("/library", "en"), ASK);
  // never asked counts as on: Settings shows the switch as on
  assert.match(await html("/settings", "zh"), /data-big-companies="on"/);

  // a job's source, the reminder, and no posting date where the posting has none
  page = await html("/jobs/x%3Afresh", "zh");
  assert.match(page, /data-job-source="fresh"[\s\S]*来自 Stapply 公开数据 · 数据日期[\s\S]*投之前先打开官网，确认岗位还在。/);
  assert.doesNotMatch(page, /天前发布|今天发现/, "first seen is not when it was posted");
  assert.match(await html("/jobs/x%3Aold", "zh"), /data-job-source="old"[\s\S]*数据已经 8 天没更新/);
  assert.match(await html("/jobs/x%3Aold", "en"), /This data is 8 days old/);
  page = await html("/jobs/x%3Aown", "zh");
  assert.doesNotMatch(page, /data-job-source/, "a job the program read itself says nothing");
  assert.match(page, /[56] 天前发布/);   // counted from UTC midnight: 6 in a US evening
  page = await html("/library?q=engineer&level=all&place=any&sponsor=any&fn=any", "en");
  assert.match(page, /Undated Engineer/);
  assert.equal((page.match(/Posted \d+ days? ago/g) ?? []).length >= 2, true);
  assert.match(await html(`/apply/${want}`, "en"), /data-source-check[\s\S]*Check it is still on the company site before you apply\./);

  // LinkedIn is not read, with or without www, and its short links
  for (const url of ["https://www.linkedin.com/jobs/view/1", "https://lnkd.in/abc"]) {
    const r = await fetch(`${base}/api/add`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify({ url, preview: true }) });
    assert.deepEqual(await r.json(), { kind: "need_text", why: "linkedin" });
  }

  // the switch is the user's, on the page: this host as the Origin is not enough without the cookie a page load hands out
  {
    const ask = (headers) => fetch(`${base}/api/refresh/extra`, { method: "POST", headers, body: JSON.stringify({ counts: true }) });
    let r = await ask({ origin: base, "content-type": "application/json" });
    assert.deepEqual([r.status, (await r.json()).error], [403, "web_page_only"]);
    r = await ask({ "content-type": "application/json" });
    assert.equal(r.status, 403, "no Origin (a command-line call)");
    r = await ask(await pageHeaders(base));
    assert.equal(r.status, 200);
    assert.equal(typeof (await r.json()).counts.in_library, "number");
  }

  // "did you apply?" goes first: one question at a time
  await inDb((q) => q("update cards set apply_clicked = now() - interval '1 day' where id = $1", [want]));
  page = await html("/library", "zh");
  assert.match(page, /data-daily-ask/);
  assert.doesNotMatch(page, ASK);

  // on, just brought in: the line says so with a way to search; the profile shows the numbers; not asked again
  await inDb((q) => q("update refresh_state set extra_choice = 'on', extra_ok_at = now(), extra_first_done_at = now(), extra_first_added = 2, extra_data_at = now(), last_success_at = now()"));
  page = await html("/library", "zh");
  assert.match(page, /data-extra-line="R1"[\s\S]*新增 2 个岗位/);   // already in the library: no link to it
  assert.doesNotMatch(page, ASK);
  assert.match(await html("/settings", "en"), /On · 2 jobs in your library, data from/);
  // the summary of the folded block is the real state, not a placeholder
  assert.match(await html("/settings", "en"), /data-big-summary[^>]*>On · 2 jobs/);

  assert.match(await html("/settings", "zh"), /每天第一次打开「岗位库」时，有新数据会先问你要不要下载[\s\S]*每天更新前弹窗告诉我/);

  // a later read that failed: its own line with a way to try again; stopped for today: said, with a way back
  await inDb((q) => q("update refresh_state set extra_problem = 'failed', extra_first_done_at = now() - interval '2 days', last_success_at = now()"));
  assert.match(await html("/library", "en"), /data-extra-line="R6"[\s\S]*Big-company jobs did not download\.[\s\S]*Try now/);
  await inDb((q) => q("update refresh_state set extra_skip_until = now() + interval '3 hours', last_success_at = now()"));
  assert.match(await html("/library", "zh"), /data-extra-line="R3"[\s\S]*今天先不更新大公司岗位[\s\S]*继续更新/);

  // off: the kept job says it is no longer updated, and the library does not ask again
  await inDb((q) => q("update refresh_state set extra_choice = 'off', extra_problem = null, last_success_at = now()"));
  assert.match(await html("/jobs/x%3Afresh", "zh"), /data-job-source="off"[\s\S]*大公司岗位已关掉，这条不再更新。/);
  assert.doesNotMatch(await html("/library", "zh"), ASK);
  assert.match(await html("/privacy", "en"), /Where jobs come from[\s\S]*Stapply/);
});
