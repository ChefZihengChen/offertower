// The job library's two boxes, on a real server of its own (own port, data folder and build folder): the job box (name "q")
// looks at titles only, the company box (name "company") at company names only; both filled means both hold. Every company and
// job here is invented. (This is the old search page's company test, moved to /library with DEC-017.)
import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

const WEB = path.join(import.meta.dirname, "..");
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const day = (n) => new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(Date.now() - n * 86400_000));

test("job library: a job box for titles, a company box for company names", { timeout: 300_000 }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-lib-co-"));
  const WORK = fs.mkdtempSync(path.join(os.tmpdir(), "oj-lib-co-work-"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let server = null;
  const stop = () => new Promise((ok) => { if (!server || server.exitCode !== null) return ok(); server.once("exit", ok); server.kill("SIGTERM"); });
  t.after(async () => { await stop(); for (const d of [DATA, WORK]) fs.rmSync(d, { recursive: true, force: true }); });
  const start = async () => {
    server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
      cwd: WEB, stdio: "ignore",
      env: { ...process.env, OJ_AUTO_REFRESH: "0", OJ_EXTRA_BASE: "http://127.0.0.1:9", OJ_DATA_DIR: DATA, OJ_PIPELINE_WORK: WORK, OJ_NEXT_DIST: ".next-test-libco", PORT: String(port) },
    });
    for (let i = 0; i < 150; i++) {
      if (await fetch(`${base}/privacy`).then((r) => r.ok, () => false)) return;
      await sleep(1000);
    }
    assert.fail("the server did not start");
  };
  const inDb = async (f) => {
    await stop();
    const pg = await PGlite.create(path.join(DATA, "pg"), { extensions: { pg_trgm } });
    try { await f(async (sql, params = []) => (await pg.query(sql, params)).rows); } finally { await pg.close(); }
    await start();
  };
  // a visit: the library answers a fresh address with a redirect to the same address carrying the list's id, which fetch follows
  const visit = async (p, lang = "en") => {
    const r = await fetch(`${base}${p}`, { headers: { cookie: `lang=${lang}` } });
    assert.equal(r.status, 200, p);
    return { url: new URL(r.url), text: (await r.text()).replaceAll("<!-- -->", "").replaceAll("&amp;", "&").replaceAll("&#x27;", "'") };
  };
  const html = async (p, lang) => (await visit(p, lang)).text;
  const titles = (page) => [...page.matchAll(/data-job-row="x:[^"]*"[\s\S]*?<span class="text-slate-800">([^<]*)</g)].map((m) => m[1]);
  const keys = (page) => [...page.matchAll(/data-job-key="(x:[^"]+)"/g)].map((m) => m[1]);
  const find = async (qs, lang) => titles(await html(`/library?${qs}&level=all&place=any&sponsor=any&fn=any`, lang));

  await start();
  await inDb(async (q) => {
    const [{ id }] = await q("select id from auth.users limit 1");
    await q("delete from cards");
    await q("delete from feeds");
    await q("delete from jobs");
    await q("update profiles set needs_sponsor = false, target_places = '{anywhere}', onboarding = '{\"notice_read_at\": \"2026-12-01T00:00:00Z\"}', onboarded_at = now() where user_id = $1", [id]);
    let n = 0;
    const job = (company, title, age = 3, abroad = false, source = null) => q(
      `insert into jobs (job_key, group_key, job_keys, company, title, url, ats, board_location, states, first_seen, posted, jd_text, source)
       values ($1, $1, array[$1], $2, $3, 'https://jobs.example.com/1', 'greenhouse', $5, $6::text[], $4, $7, 'Fictional posting.', $8)`,
      [`x:${++n}`, company, title, day(age), abroad ? "Berlin, Germany" : "Austin, TX", abroad ? "{}" : "{TX}", source ? null : day(age), source]);
    // one company with jobs only abroad, a company with its own name and one that holds it, 20 jobs each (two pages together)
    await job("Berlinwerk GmbH", "Abroad Intern", 2, true);
    for (let i = 1; i <= 20; i++) await job("Zebra Co", `Zeb Plain ${String(i).padStart(2, "0")}`, 40 + i);
    for (let i = 1; i <= 20; i++) await job("Zebra Labs", `Zeb Labs ${String(i).padStart(2, "0")}`, i);
    // other names of well known companies, as their jobs spell them
    await job("Amazon Web Services", "Cloud Support Intern", 8);
    await job("Microsoft Corporation", "Office Intern", 3);
    await job("NVIDIA Corporation", "Chip Intern", 3);
    await job("The Goldman Sachs Group, Inc.", "Deal Intern", 3);
    await job("McKinsey & Company", "Case Intern", 3);
    await job("JPMorgan Chase & Co.", "Bank Intern", 3);
    await job("Ernst & Young", "Audit Intern", 3);
    // the company's own jobs, and other companies' jobs that say the name in the title
    await job("TikTok", "Marketing Intern", 5);
    await job("TikTok", "Data Analyst Intern", 6);
    await job("ByteDance Ltd", "Platform Intern", 7);
    await job("Northwind Media", "TikTok Operations Intern", 1);
    await job("Northwind Media", "TikTok Content Intern", 2);
    // exact name, a name that holds it as whole words (newer), a name that only starts with it, a name that only looks like it
    await job("Amazon.com", "Warehouse Analyst Intern", 9);
    await job("Amazon Robotics", "Robotics Intern", 1);
    await job("Amazonian Spices", "Spice Intern", 1);
    await job("Meta Platforms", "Product Intern", 8);
    await job("Metabase", "Docs Intern", 1);
    await job("Google LLC", "Cloud Intern", 4);
    await job("Googleplex Tools", "Tools Intern", 4);
    // only a senior job (the default level hides it)
    await job("Veteran Works", "Senior Staff Engineer", 2);
    // a job that came from a big company's own board (an outside source) has a company like any other
    await job("Harborline Systems", "Source Analyst Intern", 2, false, "stapply");
    // 35 jobs of one company, each a day apart: two pages
    for (let i = 1; i <= 35; i++) await job("Pagefill Labs", `Fill Intern ${String(i).padStart(2, "0")}`, 10 + i);
  });

  // ---- both boxes are there, with labels, and the form still sends a GET
  let page = await html("/library", "en");
  assert.match(page, /<label[^>]*>Job title<\/label>/);
  assert.match(page, /<label[^>]*>Company<\/label>/);
  assert.match(page, /name="q"/);
  assert.match(page, /name="company"/);
  page = await html("/library", "zh");
  assert.match(page, />职位关键词<\/label>/);
  assert.match(page, />公司<\/label>/);
  // the boxes show what the address says
  page = await html("/library?q=intern&company=Tik%20Tok%20x");
  assert.match(page, /name="q"[^>]*value="intern"|value="intern"[^>]*name="q"/);
  assert.match(page, /name="company"[^>]*value="Tik Tok x"|value="Tik Tok x"[^>]*name="company"/);

  // ---- the company box: the company's own jobs, never a title that says the name
  let got = await find("company=tiktok");
  assert.deepEqual(got.sort(), ["Data Analyst Intern", "Marketing Intern", "Platform Intern"].sort(), "TikTok and ByteDance (what tiktok stands for), not Northwind's TikTok jobs");
  assert.deepEqual((await find("company=%20%20TIKTOK%20")).sort(), got.sort(), "capitals and spaces do not matter");
  assert.doesNotMatch(await html("/library?company=tiktok&level=all&place=any&sponsor=any&fn=any"), /data-company-hint/, "the company box is filled: no hint");

  // ---- the job box: titles only; a company name finds the jobs that say it in the title
  assert.deepEqual((await find("q=tiktok")).sort(), ["TikTok Content Intern", "TikTok Operations Intern"].sort());
  assert.deepEqual(await find("q=harborline"), [], "a name that is no title's word finds nothing");
  assert.deepEqual(await find("q=northwind"), [], "the job box does not read company names");

  // ---- both boxes: both must hold
  assert.deepEqual(await find("q=marketing&company=tiktok"), ["Marketing Intern"]);
  assert.deepEqual(await find("q=operations&company=tiktok"), [], "the title is Northwind's, not TikTok's");
  assert.deepEqual(await find("q=operations&company=northwind"), ["TikTok Operations Intern"]);
  assert.deepEqual(await find("q=marketing&company=northwind"), []);

  // ---- a: the name (or what it is short for) first, b: whole words after, never a half word, c: only the beginning when nothing else
  got = await find("company=amazon");
  assert.deepEqual(got.slice(0, 2).sort(), ["Cloud Support Intern", "Warehouse Analyst Intern"], "the exact names (Amazon.com and what it is called) before the one that only contains it");
  assert.deepEqual(got.slice(2), ["Robotics Intern"], "Amazon Robotics after them; Amazonian is not Amazon");
  assert.deepEqual(await find("company=Amazon.com%20Inc"), got);
  assert.deepEqual(await find("company=meta"), ["Product Intern"], "Meta is not Metabase");
  assert.deepEqual(await find("company=facebook"), ["Product Intern"], "a short name finds the company");
  assert.deepEqual((await find("company=goog")).sort(), ["Cloud Intern", "Tools Intern"], "only a beginning: the names that begin with it");
  assert.deepEqual(await find("company=google"), ["Cloud Intern"], "an exact name: the beginning is not looked at");

  // ---- a job from an outside source is found, searched and shown like any other
  assert.deepEqual(await find("company=harborline"), ["Source Analyst Intern"], "found by its company");
  assert.deepEqual(await find("q=source%20analyst"), ["Source Analyst Intern"], "found by its title");
  assert.deepEqual(await find("company=harborline&q=analyst"), ["Source Analyst Intern"], "and by both");

  // ---- d: no such company is no job, and the page says so; odd characters are only text
  for (const c of ["nonesuch", "a%5Bb%28c%2A%5C", "a%27b%25c_d", "berlinwerk"]) {
    page = await html(`/library?company=${c}&level=all&place=any&sponsor=any&fn=any`, "zh");
    assert.deepEqual(keys(page), [], c);
    assert.match(page, /data-no-company[^>]*>岗位库里现在没有「[^」]+」这家公司的美国岗位。/, c);
  }
  assert.match(await html("/library?company=nonesuch&q=intern&place=any&sponsor=any&fn=any&level=all", "en"), /There are no US jobs at a company called “nonesuch”/);
  // a company with jobs only abroad is no company here: the same line, and no hint from the job box
  assert.doesNotMatch(await html("/library?q=berlinwerk&level=all&place=any&sponsor=any&fn=any"), /data-company-hint/);
  // only punctuation or spaces is no company: searched as if empty, the box keeps what was typed, and a line says so
  const any = "&place=any&sponsor=any&fn=any&level=all";
  page = await html(`/library?company=%25&q=intern${any}`, "zh");
  assert.doesNotMatch(page, /data-no-company/);
  assert.match(page, /data-company-note[^>]*>没认出「%」这个公司名，已按公司不限搜索。/);
  assert.match(page, /name="company"[^>]*value="%"|value="%"[^>]*name="company"/);
  assert.match(await html(`/library?company=%25&q=intern${any}`, "en"), /data-company-note[^>]*>Didn't recognize “%” as a company name, so any company is shown\./);
  for (const c of ["_", ".*", "%5C", "%20-%20.%20"]) {
    page = await html(`/library?company=${c}&q=intern${any}`, "zh");
    assert.match(page, /data-company-note/, c);
    assert.ok(keys(page).length >= 5, `${c}: the job box alone`);
  }
  assert.doesNotMatch(await html(`/library?company=tiktok&q=intern${any}`), /data-company-note/);

  // ---- the hint: the job box holds a company's name, the company box is empty
  page = await html(`/library?q=tiktok${any}`, "zh");
  assert.match(page, /data-company-hint[^>]*>想找「TikTok」这家公司自己的岗位？[\s\S]*?href="\/library\?[^"]*company=TikTok[^"]*"/, "the company is named as the jobs name it (the one with most jobs)");
  assert.doesNotMatch(page.match(/data-company-hint[\s\S]*?<\/p>/)?.[0] ?? "", /[?&]q=tiktok/i, "the title box is emptied in the link");
  assert.match(await html(`/library?q=tiktok${any}`, "en"), /data-company-hint[^>]*>Looking for jobs at the company TikTok itself\?/);
  const hint = async (q, name) => {
    const p = await html(`/library?q=${encodeURIComponent(q)}${any}`, "zh");
    const m = /data-company-hint[^>]*>想找「([^」]+)」[\s\S]*?href="(\/library\?[^"]+)"/.exec(p);
    assert.ok(m, `a hint for ${q}`);
    assert.equal(m[1], name, q);
    return titles(await html(m[2], "zh"));
  };
  assert.deepEqual((await hint("字节跳动", "TikTok")).sort(), ["Data Analyst Intern", "Marketing Intern", "Platform Intern"]);
  assert.deepEqual((await hint("bytedance", "TikTok")).sort(), ["Data Analyst Intern", "Marketing Intern", "Platform Intern"]);
  assert.deepEqual(await hint("meta", "Meta Platforms"), ["Product Intern"]);
  assert.deepEqual(await hint("谷歌", "Google LLC"), ["Cloud Intern"]);
  assert.deepEqual(await hint("微软", "Microsoft Corporation"), ["Office Intern"]);
  assert.doesNotMatch(await html(`/library?q=intern${any}`), /data-company-hint/, "a plain word is not a company");
  assert.doesNotMatch(await html(`/library?q=amaz${any}`), /data-company-hint/, "only the whole name");
  assert.doesNotMatch(await html(`/library?q=tiktok&company=northwind${any}`), /data-company-hint/, "the company box is filled");

  // ---- two pages of one company: nothing twice, nothing missing, and the links keep the company and the list's id
  const one = await visit(`/library?company=pagefill${any}`);
  assert.equal(keys(one.text).length, 30);
  assert.doesNotMatch(one.text, /‹ Previous<\/a>/, "page 1 has no way back");
  const next = /<a[^>]*href="([^"]+)"[^>]*>Next ›<\/a>/.exec(one.text)?.[1];
  assert.ok(next, "a way to page 2");
  assert.match(next, /company=pagefill/);
  assert.equal(new URL(next, base).searchParams.get("s"), one.url.searchParams.get("s"), "the same list");
  const two = await html(next);
  assert.equal(keys(two).length, 5);
  assert.match(two, /‹ Previous<\/a>/);
  assert.equal(new Set([...keys(one.text), ...keys(two)]).size, 35, "no job twice");

  // ---- an exact name and a name that only contains it, together, over two pages: the exact first, nothing twice, nothing missing
  const zeb1 = await visit(`/library?company=zebra${any}`);
  const zebNext = /<a[^>]*href="([^"]+)"[^>]*>Next ›<\/a>/.exec(zeb1.text)?.[1];
  assert.ok(zebNext);
  const zeb2 = await html(zebNext);
  assert.equal(keys(zeb1.text).length, 30);
  assert.equal(keys(zeb2).length, 10);
  assert.equal(new Set([...keys(zeb1.text), ...keys(zeb2)]).size, 40, "no job twice");
  const all = [...titles(zeb1.text), ...titles(zeb2)];
  assert.ok(all.slice(0, 20).every((x) => x.startsWith("Zeb Plain")), "Zebra Co (the name) first although older");
  assert.ok(all.slice(20).every((x) => x.startsWith("Zeb Labs")), "then Zebra Labs");

  // ---- names the company goes by: the same set from either side, in English and Chinese
  const tiktokSet = ["Data Analyst Intern", "Marketing Intern", "Platform Intern"];
  for (const c of ["bytedance", "ByteDance", "%E5%AD%97%E8%8A%82%E8%B7%B3%E5%8A%A8", "%E5%AD%97%E8%8A%82", "%E6%8A%96%E9%9F%B3"]) assert.deepEqual((await find(`company=${c}`)).sort(), tiktokSet, c);
  const awsSet = ["Cloud Support Intern", "Warehouse Analyst Intern"];
  for (const c of ["aws", "amazon%20web%20services", "Amazon%20Web%20Services%20Inc"]) assert.deepEqual((await find(`company=${c}`)).filter((x) => x !== "Robotics Intern").sort(), awsSet, c);
  for (const [zh, titlesOf] of [["谷歌", ["Cloud Intern"]], ["微软", ["Office Intern"]], ["英伟达", ["Chip Intern"]], ["高盛", ["Deal Intern"]], ["麦肯锡", ["Case Intern"]],
    ["摩根大通", ["Bank Intern"]], ["安永", ["Audit Intern"]], ["脸书", ["Product Intern"]]]) assert.deepEqual(await find(`company=${encodeURIComponent(zh)}`), titlesOf, zh);
  assert.deepEqual(await find("company=%E8%8B%B9%E6%9E%9C"), [], "a name nobody here has: no job");
  assert.deepEqual(await find("company=Goldman%20Sachs"), ["Deal Intern"], "and from the English side");

  // ---- the default level hides a senior job; the company is still there, and the page does not say "no such company"
  page = await html("/library?company=veteran&place=any&sponsor=any&fn=any", "zh");
  assert.doesNotMatch(page, /data-no-company/);
  assert.deepEqual(await find("company=veteran"), ["Senior Staff Engineer"]);
});
