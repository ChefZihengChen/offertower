// The job library and the settings page as the server writes them (DEC-017, docs/specs/岗位库和设置页_设计.md): the old
// addresses lead to the library with their conditions, the list is best match first and keeps its order across pages, a job
// marked "not a fit" is listed under 看不合适的 and can be put back, the settings page holds every item the profile used to,
// and the words of the old pages are gone. A server of its own on a free port, with its own data and build folders; every
// job and person here is invented (scripts/library-fixtures.mjs). The browser side (the row that stays in place, Undo, the
// keyboard) is in tailor-ui.test.mjs. Run with `npm test`.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { pageHeaders } from "./fixtures/page.mjs";
import { pool } from "./library-fixtures.mjs";

const WEB = path.join(import.meta.dirname, "..");
const SRC = path.join(WEB, "src");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });

/** Every file under a folder of the source, with its path from src/. */
function files(dir, skip = []) {
  const out = [];
  for (const e of fs.readdirSync(path.join(SRC, dir), { withFileTypes: true })) {
    const rel = path.join(dir, e.name);
    if (skip.some((s) => rel === s || rel.startsWith(s + path.sep))) continue;
    if (e.isDirectory()) out.push(...files(rel, skip));
    else if (/\.(tsx?|mjs|css)$/.test(e.name)) out.push([rel, fs.readFileSync(path.join(SRC, rel), "utf8")]);
  }
  return out;
}

test("the words of the old pages appear nowhere in the pages (the test tools and the API aside)", () => {
  const all = [...files("app", [path.join("app", "dev"), path.join("app", "api")]), ...files("components")];
  assert.ok(all.length > 50, "the pages were read");
  for (const [rel, text] of all) {
    for (const w of ["每日目标", "今天的岗位", "搜岗位", "滑卡片"]) assert.equal(text.includes(w), false, `${rel}: ${w}`);
    assert.doesNotMatch(text, /目标 ?\$?\{?[\w.]*\}? ?份/, `${rel}: a daily goal`);
  }
  // nothing is "pushed" to the user any more (no daily feed): the library is there to look at. The test tools count too:
  // no exception is kept for them
  for (const [rel, text] of [...files("app", [path.join("app", "api")]), ...files("components")]) {
    assert.equal(text.includes("推送"), false, `${rel}: 推送`);
    assert.doesNotMatch(text, /[Tt]he feed (?:starts|is)/, `${rel}: the feed`);
  }
  // the swipe deck, its preview and its shortcut help are gone, and so is the count of what is left of a day
  for (const gone of ["app/today/TodayView.tsx", "app/today/Preview.tsx", "components/LiveQuota.tsx", "app/profile/ProfileSections.tsx"]) assert.equal(fs.existsSync(path.join(SRC, gone)), false, gone);
});

test("no page says that the match score is put on another scale, or works with the number before it", () => {
  for (const [rel, text] of [...files("app"), ...files("components")]) {
    assert.doesNotMatch(text, /curveScore|parts\.raw|各项合计|换算后显示|开平方|parts add up|square root|easier-to-read scale/, rel);
  }
  const skills = path.join(WEB, "..", ".agents", "skills");
  for (const d of fs.readdirSync(skills)) assert.doesNotMatch(fs.readFileSync(path.join(skills, d, "SKILL.md"), "utf8"), /开平方|直观的刻度|curveScore/, d);
});

test("every item that moved from the profile to the settings page keeps its old link", () => {
  const moved = fs.readFileSync(path.join(SRC, "app", "profile", "MovedHash.tsx"), "utf8");
  const settings = fs.readFileSync(path.join(SRC, "app", "settings", "page.tsx"), "utf8");
  for (const id of ["apply-auth", "apply-style", "form-answers", "ai", "billing", "email-alerts", "data", "big-companies", "language", "notice"]) {
    assert.match(moved, new RegExp(`"${id}"`), `${id} is sent on`);
    assert.match(settings, new RegExp(`(?:at\\("${id}"\\)|id="${id}")`), `${id} is on the settings page`);
  }
  assert.match(moved, /location\.replace\(`\/settings#\$\{/);
  assert.doesNotMatch(moved, /"f1-work"/, "the F-1 question stays in the profile's conditions");
});

test("the library, its old addresses and the settings page, on a server", { timeout: 600_000, skip: process.platform === "win32" ? "needs a shell" : false }, async (t) => {
  const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-library-ui-"));
  fs.mkdirSync(path.join(WEB, "..", ".oj"), { recursive: true });
  const WORK = fs.mkdtempSync(path.join(WEB, "..", ".oj", "test-library-ui-"));
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, env: { ...process.env, OJ_DATA_DIR: DATA, OJ_AUTO_REFRESH: "0", OJ_DEV_TOOLS: "1", OJ_NEXT_DIST: ".next-test-library-ui", PORT: String(port) }, stdio: "ignore",
  });
  t.after(async () => {
    await new Promise((ok) => { if (server.exitCode !== null) return ok(); server.once("exit", ok); server.kill("SIGTERM"); });
    for (const d of [DATA, WORK]) fs.rmSync(d, { recursive: true, force: true });
  });
  for (let i = 0; ; i++) {
    if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break;
    assert.ok(i < 150, "the server did not start");
    await sleep(1000);
  }
  const ask = async (url, init = {}) => { for (let i = 0; ; i++) { try { return await fetch(url, { ...init, headers: { connection: "close", ...(init.headers ?? {}) } }); } catch (e) { if (i >= 4) throw e; await sleep(1500); } } };
  let user = null;
  const post = async (p, body) => ask(`${base}${p}`, { method: "POST", headers: user ??= await pageHeaders(base), body: JSON.stringify(body) });
  const html = async (p, lang = "zh") => { const r = await ask(`${base}${p}`, { headers: { cookie: `lang=${lang}` } }); assert.equal(r.status, 200, p); return { url: r.url, text: (await r.text()).replaceAll("<!-- -->", "") }; };
  const goes = async (p) => { const r = await ask(`${base}${p}`, { redirect: "manual" }); assert.ok([302, 303, 307, 308].includes(r.status), `${p}: ${r.status}`); return new URL(r.headers.get("location"), base); };
  /** The rows of a list page: key and score, in the order shown. */
  const rowsOf = (h) => [...h.matchAll(/<li data-job-row="([^"]+)" data-job-key="[^"]+"[\s\S]*?(?=<li data-job-row="|$)/g)]
    .map(([all, key]) => ({ key, score: Number(all.match(/data-score[\s\S]*?<span aria-hidden="true"[^>]*>(\d+)<\/span>/)?.[1] ?? NaN) }));

  assert.equal((await post("/api/dev/tools", { action: "sample_profile" })).status, 200);
  assert.equal((await post("/api/profile", { notice_read: true })).status, 200);
  const lib = path.join(WORK, "jobs.v1.jsonl.gz");
  const jobs = pool(240, new Date());
  fs.writeFileSync(lib, zlib.gzipSync(jobs.map((j) => JSON.stringify(j)).join("\n") + "\n"));
  // a posting more than 30 days old goes after the newer ones in the match order (DEC-021); each group is by score, high to low
  const oldKeys = new Set(jobs.filter((j) => j.posted && Date.now() - Date.parse(j.posted) > 30 * 86400000).map((j) => j.job_key));
  const notAfter = (a, b) => {
    const [x, y] = [Number(oldKeys.has(a.key)), Number(oldKeys.has(b.key))];
    return x < y || (x === y && a.score >= b.score);
  };
  const imported = spawnSync(process.execPath, [path.join(WEB, "..", "oj.mjs"), "jobs", "import", lib, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8" });
  assert.equal(imported.status, 0, imported.stdout + imported.stderr);

  await t.test("/, /today and /search lead to the library, with their conditions", async () => {
    assert.equal((await goes("/")).pathname, "/library");
    assert.equal(String(await goes("/today")).replace(base, ""), "/library");
    assert.equal(String(await goes("/today?from=email")).replace(base, ""), "/library?from=email");
    const to = await goes("/search?q=analyst&company=Fictional&place=any&sponsor=ok&fn=data_analytics&level=all&sort=new&p=1");
    assert.equal(to.pathname, "/library");
    assert.deepEqual(Object.fromEntries(to.searchParams), { q: "analyst", company: "Fictional", place: "any", sponsor: "ok", fn: "data_analytics", level: "all", sort: "new", p: "1" });
    // the old search page's empty place, sponsorship and direction meant "any"; in the library an empty one is "the profile's",
    // so an old bookmark is sent on with "any" for what it left empty or out. The level stays empty (the same meaning on both)
    const old = await goes("/search?q=analyst&place=&sponsor=");
    assert.deepEqual(Object.fromEntries(old.searchParams), { q: "analyst", place: "any", sponsor: "any", fn: "any" });
    assert.deepEqual(Object.fromEntries((await goes("/search")).searchParams), { place: "any", sponsor: "any", fn: "any" });
    // from the email: `from` is still in the address once the library has its list's id
    const mail = new URL((await ask(`${base}/today?from=email`)).url);
    assert.equal(mail.pathname, "/library");
    assert.equal(mail.searchParams.get("from"), "email");
    assert.match(mail.searchParams.get("s") ?? "", /^[a-z0-9]{6,24}$/);
    // the library itself, opened anew, works out its list once and goes to the address with the list's id
    const at = await goes("/library?q=analyst");
    assert.equal(at.searchParams.get("q"), "analyst");
    assert.match(at.searchParams.get("s") ?? "", /^[a-z0-9]{6,24}$/);
  });

  await t.test("best match first, and the order holds across pages", async () => {
    const first = await html("/library?level=all&place=any");
    const s = new URL(first.url).searchParams.get("s");
    assert.ok(s, "the list's id is in the address");
    assert.match(first.text, /第 1–30 个，匹配度从高到低/);
    const one = rowsOf(first.text);
    assert.equal(one.length, 30);
    assert.ok(one.every((r) => Number.isFinite(r.score)), "every row has its score");
    for (let i = 1; i < one.length; i++) assert.ok(notAfter(one[i - 1], one[i]), `page 1, row ${i}`);
    const two = rowsOf((await html(`/library?place=any&level=all&p=1&s=${s}`)).text);
    assert.ok(two.length > 0);
    assert.equal(two.filter((r) => one.some((o) => o.key === r.key)).length, 0, "no job twice");
    assert.ok(notAfter(one.at(-1), two[0]), "page 2 goes on where page 1 ended");
    const again = rowsOf((await html(`/library?place=any&level=all&s=${s}`)).text);
    assert.deepEqual(again.map((r) => r.key), one.map((r) => r.key), "back on page 1: the same order");
    // the newest first, when asked
    assert.match((await html("/library?place=any&level=all&sort=new")).text, /最新发布在前/);
  });

  await t.test("只看还没处理的: a box in the list head; ticked, the address says todo=1 and the list leaves out what is handled", async () => {
    const off = await html("/library?place=any&level=all");
    assert.match(off.text, /data-todo-only/);
    assert.match(off.text, /只看还没处理的/);
    assert.doesNotMatch(off.text.match(/<label[^>]*data-todo-only[\s\S]*?<\/label>/)?.[0] ?? "", /checked/);
    const key = rowsOf(off.text)[0].key;
    assert.equal((await post("/api/cards", { job_key: key, action: "save" })).status, 200);
    const on = await html("/library?place=any&level=all&todo=1");
    assert.match(on.text.match(/<label[^>]*data-todo-only[\s\S]*?<\/label>/)?.[0] ?? "", /checked/);
    assert.equal(rowsOf(on.text).some((r) => r.key === key), false, "a saved job is not in the todo list");
    assert.equal(rowsOf((await html("/library?place=any&level=all")).text).some((r) => r.key === key), true, "off: it is");
    assert.equal(new URL(on.url).searchParams.get("todo"), "1", "the address keeps todo=1 after the list's id is added");
    assert.match(on.text, /Only jobs I haven't handled|只看还没处理的/);
  });

  await t.test("不合适: listed under 看不合适的 and put back from there", async () => {
    const page = await html("/library?place=any&level=all");
    const key = rowsOf(page.text)[2].key;
    assert.match(page.text, new RegExp(`data-skip="${key.replace(/[.:]/g, "\\$&")}"`), "each undecided row has the button");
    const r = await post("/api/cards", { job_key: key, action: "skip", reasons: ["too_senior"] });
    assert.equal(r.status, 200, await r.clone().text());
    const fresh = rowsOf((await html("/library?place=any&level=all")).text);
    assert.equal(fresh.some((x) => x.key === key), false, "the next visit leaves it out");
    const list = await html("/library?place=any&level=all");
    assert.match(list.text, /看不合适的（1）/);
    const skipped = await html("/library?view=skipped");
    assert.match(skipped.text, new RegExp(`data-skipped-row="${key.replace(/[.:]/g, "\\$&")}"`));
    assert.match(skipped.text, /放回岗位库/);
    assert.equal((await post("/api/cards", { job_key: key, action: "unskip" })).status, 200);
    assert.doesNotMatch((await html("/library?view=skipped")).text, /data-skipped-row=/);
    assert.ok(rowsOf((await html("/library?place=any&level=all")).text).some((x) => x.key === key), "back in the list");
  });

  await t.test("担保: the user's own condition is offered once, not again under another name", async () => {
    const text = (await html("/library")).text;
    const select = text.match(/<select[^>]*name="sponsor"[\s\S]*?<\/select>/)?.[0] ?? "";
    assert.match(select, /（我的条件）/);
    assert.doesNotMatch(select, /value="ok"/, "the profile hides no-sponsor and citizens-only jobs: the same as \"ok\"");
    assert.equal((select.match(/去掉写明不担保和限公民的/g) ?? []).length, 1);
  });

  await t.test("a page whose jobs were all marked not a fit says so, with the pages under it; the numbers are the server's", async () => {
    const first = await html("/library?place=any&level=all");
    const s = new URL(first.url).searchParams.get("s");
    const at = `/library?place=any&level=all&p=1&s=${s}`;
    const keys = rowsOf((await html(at)).text).map((r) => r.key);
    assert.ok(keys.length > 0);
    try {
      for (const key of keys) assert.equal((await post("/api/cards", { job_key: key, action: "skip" })).status, 200);
      const blank = (await html(at)).text;
      assert.match(blank, /data-page-blank/);
      assert.match(blank, /这一页的岗位，要么你都标成了不合适，要么已经下架了/);
      assert.match(blank, /data-pager/);
      assert.doesNotMatch(blank, /data-no-match|data-default-empty|data-library-empty/, "not \"nothing found\"");
      assert.match(blank, new RegExp(`看不合适的（${keys.length}）`));
      // the first page is untouched and counts as it did
      assert.match((await html(`/library?place=any&level=all&s=${s}`)).text, /第 1–30 个/);
    } finally {
      for (const key of keys) await post("/api/cards", { job_key: key, action: "unskip" });
    }
  });

  await t.test("the settings page holds every item; the profile keeps its four", async () => {
    const zh = (await html("/settings")).text, en = (await html("/settings", "en")).text;
    for (const id of ["apply-auth", "apply-style", "form-answers", "ai", "billing", "big-companies", "email-alerts", "language", "notice", "data"]) assert.match(zh, new RegExp(`id="${id}"`), id);
    for (const g of ["投递", "AI 和岗位更新", "其他"]) assert.ok(zh.includes(`>${g}</h2>`), g);
    assert.doesNotMatch(zh, /\/Users\/|\.devdata|OJ_DATA_DIR/, "no path on the page");
    const visible = (h) => h.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]+>/g, " ").replace(/中文|切换到中文/g, "");
    assert.doesNotMatch(visible(en), /[一-鿿]/, "all English");
    const profile = (await html("/profile")).text;
    for (const id of ["conditions", "header", "facts", "resume"]) assert.match(profile, new RegExp(`<details[^>]*id="${id}"`), id);
    assert.equal((profile.match(/<details[^>]*data-section/g) ?? []).length, 4, "four sections");
    assert.match(profile, /data-moved-note[\s\S]*href="\/settings"/);
    assert.doesNotMatch(profile, /id="(?:apply-auth|form-answers|ai|billing|goal)"/);
  });

  await t.test("a job's own page goes back to the library with the list as it was", async () => {
    const key = rowsOf((await html("/library?place=any&level=all")).text)[0].key;
    const back = "place=any&level=all&p=1&s=abcdef12";
    const job = (await html(`/jobs/${encodeURIComponent(key)}?back=${encodeURIComponent(back)}`)).text;
    assert.match(job, /href="\/library\?place=any&amp;level=all&amp;p=1&amp;s=abcdef12"[^>]*>← 岗位库/);
    const odd = (await html(`/jobs/${encodeURIComponent(key)}?back=${encodeURIComponent("//elsewhere.example/x")}`)).text;
    assert.match(odd, /href="\/library"[^>]*>← 岗位库/, "an address from elsewhere is not followed");
  });
});
