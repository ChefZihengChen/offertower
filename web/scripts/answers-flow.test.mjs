// The saved answers to the common form questions, through a real server (its own port, data folder and build folder; invented data, no real
// hiring site: fixtures/offline-preload.cjs answers the form): the page's API and `node oj.mjs answers ...`, and what the form and the extension's
// hand-over (api/cards/<id>/handoff) then hold. The AI needs the user's own words (`said`), a salary figure must be in them, a stale version is refused,
// each AI change is one line of the AI log (no answer in it) that can be taken back, a materials page made before an answer follows it, a question that is
// not one of the common ones (sponsorship) is never filled from here, and when all AI is stopped it can neither read nor write them.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { pageHeaders } from "./fixtures/page.mjs";

const WEB = path.join(import.meta.dirname, "..");
const OJ = path.join(WEB, "..", "oj.mjs");
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-answers-"));
fs.mkdirSync(path.join(WEB, "..", ".oj"), { recursive: true });
const WORK = fs.mkdtempSync(path.join(WEB, "..", ".oj", "test-answers-"));
const PRELOAD = path.join(import.meta.dirname, "fixtures", "offline-preload.cjs");
process.on("exit", () => { for (const d of [DATA, WORK]) fs.rmSync(d, { recursive: true, force: true }); });

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
async function get(url, init = {}) {
  for (let i = 0; ; i++) {
    try { return await fetch(url, { ...init, headers: { connection: "close", ...(init.headers ?? {}) } }); } catch (e) { if (i >= 4) throw e; await sleep(1500); }
  }
}
let ENV = {};
function oj(...args) {
  const r = spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, ...ENV }, encoding: "utf8", timeout: 160_000 });
  let out = null;
  try { out = JSON.parse(r.stdout); } catch { /* not JSON */ }
  return { code: r.status, out, text: r.stdout + r.stderr };
}
const draft = (name, v) => { const f = path.join(WORK, name); fs.writeFileSync(f, JSON.stringify(v)); return f; };
const job = (key, company, title, n) => ({
  job_key: key, group_key: `${company}|${title}`, company, title, url: `https://boards.example.com/${key.replaceAll(":", "/")}`, ats: "greenhouse", status: "open",
  first_seen: new Date().toISOString().slice(0, 10), jd_text: `Fictional posting for ${title} at ${company}. `.repeat(6), function: "data_analytics",
  seniority: "entry", employment_type: "internship", states: ["CA"], board_location: "San Francisco, CA", workplace: "onsite", sponsor_status: "jd_yes",
  skills: ["Python", "SQL", "Tableau"].slice(0, n), majors: [], salary_min: 100000, salary_max: 140000, salary_period: "year", salary_currency: "USD",
});

test("saved answers: the page, the AI, the form and the hand-over to the extension", { timeout: 900_000 }, async (t) => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, env: { ...process.env, OJ_DATA_DIR: DATA, OJ_AUTO_REFRESH: "0", OJ_DEV_TOOLS: "1", OJ_NEXT_DIST: ".next-test-answers", PORT: String(port),
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${PRELOAD}`.trim() },
    stdio: process.env.OJ_TEST_LOG ? ["ignore", fs.openSync(process.env.OJ_TEST_LOG, "w"), fs.openSync(process.env.OJ_TEST_LOG, "a")] : "ignore",
  });
  t.after(() => server.kill("SIGTERM"));
  for (let i = 0; i < 150; i++) {
    if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break;
    await sleep(1000);
  }
  ENV = { OJ_URL: base };
  // what the user does on the page (the page's cookie), and what a script without it does
  const page = async (p, init = {}) => get(`${base}${p}`, { ...init, headers: { ...(await pageHeaders(base)), ...(init.headers ?? {}) } });
  const post = (p, body) => page(p, { method: "POST", body: JSON.stringify(body) });
  const list = async () => (await (await page("/api/answers")).json());
  const item = async (key) => (await list()).items.find((i) => i.key === key);
  const log = async (n = 1) => (await (await get(`${base}/api/guard/log?days=3650&page=${n}`)).json()).items;

  // ---- a profile, two facts, and a wanted job whose form asks the common questions
  assert.equal((await post("/api/dev/tools", { action: "sample_profile" })).status, 200);
  assert.equal(oj("profile", "set", draft("p.json", { target_places: ["CA", "remote"], seeking: "internship" })).code, 0);
  const SRC = ["Lakeview University, M.S. in Business Analytics, expected May 2026", "Skills: Python, SQL, Tableau, Excel"];
  let r = oj("facts", "add", draft("facts.json", { source: SRC.join("\n"), facts: [
    { kind: "education", org: "Lakeview University", role: "M.S. in Business Analytics", start: null, end: "2026-05", statement: "M.S. in Business Analytics at Lakeview University, expected May 2026.", quote: SRC[0], numbers: [] },
    { kind: "skill", statement: "Python, SQL, Tableau, Excel", quote: SRC[1], numbers: [] }] }));
  assert.equal(r.code, 0, r.text);
  const dir = path.join(WORK, "lib");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "jobs.v1.jsonl.gz"), zlib.gzipSync([job("greenhouse:mem:100", "Memory Works", "Data Analyst Intern", 3)].map((j) => JSON.stringify(j)).join("\n") + "\n"));
  assert.equal(oj("jobs", "import", path.join(dir, "jobs.v1.jsonl.gz")).code, 0);
  r = oj("want", "job:greenhouse:mem:100");
  assert.equal(r.code, 0, r.text);
  const card = r.out.results[0].card;
  const handoff = async () => {
    let x = await get(`${base}/api/cards/${card}/handoff`);
    for (let i = 0; i < 40 && x.status !== 200; i++) { await sleep(1000); x = await get(`${base}/api/cards/${card}/handoff`); }
    assert.equal(x.status, 200, "the form was read and the pack made");
    const body = await x.json();
    profileUrl = body.profile_url;
    return body.questions;
  };
  let profileUrl = "";
  const q = (qs, label) => qs.find((x) => x.label.startsWith(label)) ?? assert.fail(`no question "${label}": ${qs.map((x) => x.label).join(" | ")}`);
  const KEYS = ["check", "hint", "id", "kind", "label", "options", "required", "section", "source", "type", "value"];

  // ---- before anything is saved: nothing is filled from here; the salary is the first quartile of the posted range, as before
  let qs = await handoff();
  for (const l of ["Are you willing to relocate", "Are you willing to travel", "Will you be returning", "What is your earliest start"]) {
    const x = q(qs, l);
    assert.deepEqual([l, x.source === "memory", x.value], [l, false, ""], "nothing saved, nothing filled");
  }
  const sal0 = q(qs, "Desired salary");
  assert.deepEqual([sal0.value, sal0.source, sal0.check], ["110000", "salary", undefined], "the default way: the first quartile, not marked");
  // (the preferred location is the profile's target places: filled as soon as there are some, without saving anything)
  // ---- the AI reads the list
  let l = oj("answers", "list");
  assert.equal(l.code, 0, l.text);
  assert.equal(l.out.items.length, 15);
  assert.deepEqual(l.out.items.map((i) => i.key).filter((k) => /night|weekend/.test(k)), ["night_shift", "weekend_work"], "nights and weekends are two kinds");
  assert.ok(l.out.items.every((i) => i.set === false && i.version === 0 && i.default && !("answer" in i)));
  assert.ok(l.out.never_kept.some((x) => /Sponsorship/.test(x)));
  assert.deepEqual(l.out.items.find((i) => i.key === "work_location").from_profile, true);
  assert.ok(!JSON.stringify(oj("profile", "get").out.missing).match(/salary|relocate|start_date/), "the profile's missing list does not ask for these");

  // ---- the AI saves: only the user's words, only the kinds that are kept, only a figure the user said
  assert.deepEqual([oj("answers", "set", draft("a1.json", { key: "relocate", answer: "Yes" })).code, oj("answers", "set", draft("a1.json", { key: "relocate", answer: "Yes" })).out.code], [2, "said_required"]);
  for (const key of ["sponsorship", "work_authorization", "criminal", "signature", "voluntary"]) {
    const x = oj("answers", "set", draft("a2.json", { key, answer: "No", said: "no" }));
    assert.deepEqual([x.code, x.out.code], [2, "never_stored"], key);
  }
  assert.equal(oj("answers", "set", draft("a3.json", { key: "favorite_color", answer: "Yes", said: "x" })).out.code, "unknown_key");
  assert.equal(oj("answers", "set", draft("a4.json", { key: "relocate", answer: "maybe", said: "x" })).out.code, "bad_value");
  assert.equal(oj("answers", "set", draft("a5.json", { key: "work_location", answer: "Seattle", said: "x" })).out.code, "from_profile");
  assert.equal(oj("answers", "set", draft("a6.json", { key: "references", answer: "my key is sk-ant-" + "a1B2c3D4".repeat(4), said: "x" })).out.code, "looks_like_key");
  r = oj("answers", "set", draft("a7.json", { key: "salary", mode: "fixed", min: 150000, period: "year", said: "I would like around 120k a year" }));
  assert.deepEqual([r.code, r.out.code], [2, "not_in_said"], "a number the user never said");
  r = oj("answers", "set", draft("a8.json", { key: "relocate", answer: "Yes", said: "我愿意搬家" }));
  assert.equal(r.code, 0, r.text);
  assert.deepEqual([r.out.changed.answer, r.out.changed.by, r.out.changed.said, r.out.changed.version], ["Yes", "ai", "我愿意搬家", 1]);
  assert.equal((await item("relocate")).by, "ai", "the page shows who saved it");
  r = oj("answers", "set", draft("a9.json", { key: "start_date", answer: "June 1, 2027", said: "I can start on June 1, 2027" }));
  assert.equal(r.code, 0, r.text);
  assert.ok(r.out.changed.expires_on, "a start date goes stale: it carries a day");
  assert.equal(oj("answers", "set", draft("a10.json", { key: "return_school", answer: "No", said: "I will not go back to school" })).code, 0);
  r = oj("answers", "set", draft("a11.json", { key: "salary", mode: "fixed", min: 120000, max: 130000, period: "year", said: "my expected pay is $120,000 to $130,000 a year" }));
  assert.equal(r.code, 0, r.text);
  // the AI is not handed the figures back: it sees that a salary is set and which way
  assert.deepEqual([r.out.changed.answer, r.out.changed.said, r.out.changed.salary, r.out.changed.figures_hidden], [undefined, undefined, { mode: "fixed" }, true]);
  assert.ok(!/120,?000|130,?000/.test(JSON.stringify(r.out)), "no figure in the answer to the AI (a time stamp may hold the digits 120 by chance)");
  assert.deepEqual((await item("salary")).data, { mode: "fixed", period: "year", min: 120000, max: 130000 }, "the page has them");
  // a yes or no with a condition, in English and in Chinese, is not saved; a start day the user never said is not saved; a plain word is
  for (const said of ["I can relocate, but only to the Bay Area", "愿意搬到湾区或西雅图，别的不行", "it depends on the city", "愿意，除了纽约", "yes unless the pay is low", "德州除外", "看具体情况", "公司报销就行",
    "Yes, not Texas", "湾区可以", "应该可以吧", "我想留在西雅图", "Bay Area or Seattle is fine", "不愿意"]) {
    const x = oj("answers", "set", draft("c1.json", { key: "travel", answer: "Yes", said }));
    assert.deepEqual([x.code, x.out.code, said], [2, "not_plain", said]);
    assert.match(x.out.message, /让用户每次自己答/);
    assert.match(x.out.message, /这题每张表都答是，还是都答否/, "the AI is told what to ask the user");
  }
  assert.equal((await item("travel")).set, false, "nothing of it was saved");
  // a plain one is saved only the way the words say
  // the plain reply to "都答是，还是都答否？" is saved (for any yes-or-no question); nights are not weekends
  assert.equal(oj("answers", "set", draft("c1d.json", { key: "night_shift", answer: "Yes", said: "都答是" })).code, 0);
  assert.equal(oj("answers", "set", draft("c1e.json", { key: "weekend_work", answer: "Yes", said: "夜班可以" })).out.code, "not_plain", "words about nights are not an answer about weekends");
  assert.match(oj("answers", "set", draft("c1f.json", { key: "relocate", answer: "Yes", version: (await item("relocate")).version, said: "湾区可以" })).out.message, /settings#your-answers/, "asked once; the second refusal sends the user to the page");
  assert.equal(oj("answers", "set", draft("c1b.json", { key: "travel", answer: "No", said: "可以出差" })).out.code, "not_plain", "the words say yes, the answer says no");
  assert.equal(oj("answers", "set", draft("c1c.json", { key: "relocate", answer: "Yes", version: (await item("relocate")).version, said: "出差可以" })).out.code, "not_plain", "another question's words");
  r = oj("answers", "set", draft("c2.json", { key: "start_date", answer: "January 5, 2027", said: "最早 2027 年 5 月 20 号" }));
  assert.deepEqual([r.code, r.out.code], [2, "not_in_said"], "a day the user never said");
  for (const [answer, said] of [["5 January 2027", "最早 2027 年 5 月 20 号"], ["1/5/27", "May 20, 2027"], ["Immediately", "录用后两周"], ["After graduation", "毕业以后"], ["January 2027", "2027年5月"]]) {
    r = oj("answers", "set", draft("c2b.json", { key: "start_date", answer, said }));
    assert.deepEqual([r.code, r.out.code, answer], [2, "not_in_said", answer]);
  }
  assert.equal((await item("start_date")).version, 1, "nothing of those was saved");
  r = oj("answers", "set", draft("c3.json", { key: "start_date", answer: "May 20, 2027", version: (await item("start_date")).version, said: "最早 2027 年 5 月 20 号" }));
  assert.equal(r.code, 0, r.text);
  assert.equal(r.out.changed.expires_on, "2027-05-20", "not stale before the day it names");
  // the figures only with --reveal, which is its own line in the log
  let listed = oj("answers", "list");
  const hid = listed.out.items.find((i) => i.key === "salary");
  assert.deepEqual([hid.set, hid.salary, hid.answer, hid.said, hid.figures_hidden], [true, { mode: "fixed" }, undefined, undefined, true]);
  assert.ok(!JSON.stringify(listed.out).includes("120000") && !JSON.stringify(listed.out).includes("130000"));
  listed = oj("answers", "list", "--reveal");
  assert.deepEqual(listed.out.items.find((i) => i.key === "salary").salary, { mode: "fixed", period: "year", min: 120000, max: 130000 });
  // the user changed relocate on the page meanwhile: the AI, who read it before, is told what it says now
  const rel = await item("relocate");
  assert.equal((await post("/api/answers", { action: "set", key: "relocate", answer: "No", version: rel.version })).status, 200);
  r = oj("answers", "set", draft("a12.json", { key: "relocate", answer: "Yes", version: rel.version, said: "可以" }));
  assert.deepEqual([r.code, r.out.code, r.out.current.answer, r.out.current.by], [2, "changed", "No", "user"]);
  assert.equal(oj("answers", "set", draft("a13.json", { key: "relocate", answer: "Yes", said: "可以" })).out.code, "version_required");
  // the AI saves one, then the user saves exactly the same on the page: it is the user's now (taking back the AI's step later leaves it)
  assert.equal(oj("answers", "set", draft("u1.json", { key: "full_time", answer: "Yes", said: "可以全职" })).code, 0);
  assert.equal((await post("/api/answers", { action: "set", key: "full_time", answer: "Yes", version: (await item("full_time")).version })).status, 200);
  assert.equal((await item("full_time")).by, "user");

  // ---- the page: only the user's own page, only what fits, nothing shaped like a key
  assert.equal((await get(`${base}/api/answers`, { method: "POST", body: JSON.stringify({ action: "set", key: "travel", answer: "Yes" }), headers: { "content-type": "application/json" } })).status, 403);
  const tokenOnly = await get(`${base}/api/answers`, { method: "POST", headers: { origin: base, "sec-fetch-site": "same-origin", "content-type": "application/json", "x-oj-token": fs.readFileSync(path.join(DATA, "agent-token"), "utf8").trim() }, body: JSON.stringify({ action: "set", key: "travel", answer: "Yes" }) });
  assert.equal(tokenOnly.status, 403, "the AI's token on the page's address");
  assert.equal((await post("/api/answers", { action: "set", key: "sponsorship", answer: "No" })).status, 422);
  assert.equal((await (await post("/api/answers", { action: "set", key: "sponsorship", answer: "No" })).json()).error, "never_stored");
  assert.equal((await post("/api/answers", { action: "set", key: "travel", answer: "Sure" })).status, 422);
  assert.equal((await post("/api/answers", { action: "set", key: "references", answer: "sk-ant-" + "a1B2c3D4".repeat(4) })).status, 422);
  assert.equal((await post("/api/answers", { action: "set", key: "start_date", answer: "Soon", version: 1, expires_on: "2001-01-01" })).status, 422, "a day that has passed");
  assert.equal((await post("/api/answers", { action: "set", key: "travel", answer: "Yes", version: 5 })).status, 409, "a version it never had");
  assert.equal((await post("/api/answers", { action: "set", key: "travel", answer: "No" })).status, 200);

  // ---- what the form and the extension now hold: the saved answers, as the user's own, yellow
  qs = await handoff();
  for (const x of qs) assert.deepEqual(Object.keys(x).filter((k) => !KEYS.includes(k)), [], "no new field in the hand-over");
  assert.match(profileUrl, /\/settings#form-answers$/, "this form also has a sponsorship question: the panel's link goes to the standard answers");
  const want = { "Are you willing to relocate": "No", "Are you willing to travel": "No", "Will you be returning": "No", "What is your earliest start": "May 20, 2027", "Desired salary": "120000-130000" };
  for (const [label, value] of Object.entries(want)) {
    const x = q(qs, label);
    assert.deepEqual([label, x.kind, x.value, x.source, x.check], [label, "profile", value, "memory", "memory"], label);
  }
  const place = q(qs, "Preferred work location");
  assert.deepEqual([place.value, place.source, place.check], ["California (CA); Remote", "memory", "memory"], "the profile's target places, not stored twice");
  const spon = q(qs, "Will you now or in the future require visa sponsorship");
  assert.deepEqual([spon.source, spon.check], ["sponsor", "legal"], "sponsorship stays the profile's own answer");
  // the form was made before any answer: it follows a change at once (read live), in both directions
  assert.equal((await post("/api/answers", { action: "set", key: "travel", answer: "Yes", version: (await item("travel")).version })).status, 200);
  assert.equal(q(await handoff(), "Are you willing to travel").value, "Yes");
  const html = await (await page(`/apply/${card}`)).text();
  assert.match(html, /按你以前的回答填的，请核对|Filled from your earlier answer, please check/, "the materials page marks it");
  assert.match(html, /May 20, 2027/);
  // the settings page lists the kinds, with the answers and what is never kept
  const settings = await (await page("/settings")).text();
  assert.match(settings, /data-your-answers/);
  assert.equal((settings.match(/data-answer="/g) ?? []).length, 15);
  assert.match(settings, /data-never/);
  // an answer put back to the default way is not filled any more, and comes back with Undo
  const tr = await item("travel");
  const rm = await (await post("/api/answers", { action: "remove", key: "travel", version: tr.version })).json();
  assert.equal(rm.ok, true);
  assert.equal(q(await handoff(), "Are you willing to travel").value, "");
  assert.equal((await (await post("/api/answers", { action: "restore", key: "travel", version: rm.removed.version })).json()).item.answer, "Yes");
  assert.equal(q(await handoff(), "Are you willing to travel").value, "Yes");
  // an hourly figure on a yearly posting: the question is the user's, and the materials page does not offer the figure to copy either
  assert.match(html, /120000-130000/, "(the yearly figure is shown while it fits)");
  let sal = await item("salary");
  assert.equal((await post("/api/answers", { action: "set", key: "salary", mode: "fixed", min: 45, max: 50, period: "hour", version: sal.version })).status, 200);
  const hq = q(await handoff(), "Desired salary");
  assert.deepEqual([hq.kind, hq.value, hq.hint], ["user", "", "memory_salary_period"]);
  const html2 = await (await page(`/apply/${card}`)).text();
  assert.doesNotMatch(html2, /\$45(?:–|-|&#x2013;)\$50|\$45 per hour/, "no hourly figure on the yearly job's list of common answers");
  assert.doesNotMatch(html2, /\$45[^<]{0,12}per hour/i);
  // a refused salary on the page says why (in the answer; the page shows the one of its language)
  const badSal = await post("/api/answers", { action: "set", key: "salary", mode: "fixed", min: 45, period: "year", version: (await item("salary")).version });
  assert.equal(badSal.status, 422);
  const badBody = await badSal.json();
  assert.deepEqual([badBody.error, /太小了/.test(badBody.whyL.zh), /too small/.test(badBody.whyL.en)], ["bad_value", true, true]);
  // the user's own rule, from their AI: saved at once in their words, only what they said, without handing the figures back
  const rule = async (name, body) => oj("answers", "set", draft(name, { key: "salary", mode: "range", version: (await item("salary")).version, ...body }));
  for (const body of [{ at: 75, said: "期望薪资按原帖范围的中位数填" }, { at: 50, adjust: 5, said: "期望薪资填中位数再减 5%" }, { at: 50, adjust: 10, said: "期望薪资按原帖范围的中位数填" }, { at: 50, floor: 90000, period: "year", said: "期望薪资按原帖范围的中位数填" },
    { at: 50, fallback: "fixed", min: 125000, period: "year", said: "按中位数填，原帖没写就填 12 万一年" }]) {
    r = await rule("a20.json", body);
    assert.deepEqual([r.code, r.out.code], [2, "not_in_said"], JSON.stringify(body));
  }
  r = await rule("a20.json", { at: 50, floor: 130000, fallback: "fixed", min: 120000, period: "year", said: "按中位数填，不低于 13 万，原帖没写就填 12 万一年" });
  assert.deepEqual([r.code, r.out.code], [2, "bad_value"], "a figure for postings with no range under their own floor");
  r = await rule("a21.json", { at: 50, fallback: "fixed", min: 120000, period: "year", said: "期望薪资按原帖范围的中位数填，原帖没写就填 12 万一年" });
  assert.deepEqual([r.code, r.out.changed.salary, r.out.changed.figures_hidden], [0, { mode: "range", at: 50, has_floor: false, fallback: "fixed" }, true]);
  assert.ok(!JSON.stringify(r.out).includes("120"), "the figure is not handed back");
  const ruled = q(await handoff(), "Desired salary");
  assert.deepEqual([ruled.value, ruled.source, ruled.check], ["120000", "memory", "memory"], "the median of $100,000-$140,000, yellow");
  assert.match(await (await page(`/apply/${card}`)).text(), /按你定的规则取原帖范围的中位数|By your own rule, this is the median/);
  assert.match(await (await page("/settings")).text(), /原帖范围的中位数；原帖没写范围时填每年|the median of the posted range; when no range is posted/);
  // and on the page: another place, with a floor
  sal = await item("salary");
  assert.equal((await post("/api/answers", { action: "set", key: "salary", mode: "range", at: "100", adjust: "5", floor: "", fallback: "self", min: "", max: "", period: "year", version: sal.version })).status, 200);
  assert.equal(q(await handoff(), "Desired salary").value, "147000");
  // the salary "always mine": the question is the user's again; and agreeing to the default is the old behaviour
  sal = await item("salary");
  assert.equal((await post("/api/answers", { action: "set", key: "salary", mode: "self", version: sal.version })).status, 200);
  const mine = q(await handoff(), "Desired salary");
  assert.deepEqual([mine.kind, mine.value, mine.hint], ["user", "", "salary_self"]);
  sal = await item("salary");
  assert.equal((await post("/api/answers", { action: "set", key: "salary", mode: "default", version: sal.version })).status, 200);
  const back = q(await handoff(), "Desired salary");
  assert.deepEqual([back.value, back.source, back.check], ["110000", "salary", undefined]);

  // ---- the AI log: one line for each action, no answer in it; the AI's change can be taken back, the user's later change stays
  const lines = [...await log(), ...await log(2)].filter((i) => /^answers_/.test(i.action));
  assert.ok(["answers_set", "answers_list", "answers_reveal"].every((a) => lines.some((i) => i.action === a)), lines.map((i) => i.action).join());
  // each save names its kind by number (answers:3 is the third kind), never the answer
  const parts = lines.filter((i) => i.action === "answers_set" && i.result === "ok").map((i) => i.part);
  assert.ok(parts.length >= 4 && parts.every((p) => /^a\d{1,2}$/.test(p)), parts.join());
  assert.ok(parts.includes("a1") && parts.includes("a2") && parts.includes("a3"), "salary, start date, relocate");
  assert.ok(!JSON.stringify(await log()).includes("answers:salary"));
  const all = JSON.stringify(await log());
  for (const secret of ["June 1, 2027", "May 20, 2027", "120,000", "120000", "我愿意搬家", "I will not go back to school"]) assert.ok(!all.includes(secret), `the log does not hold: ${secret}`);
  // take back every AI save (newest first): what the AI alone set goes (start date, back to school), what the user changed after it stays
  for (const run of lines.filter((i) => i.action === "answers_set" && i.result === "ok")) await post(`/api/guard/undo/${run.id}`, {});
  assert.equal((await item("start_date")).set, false, "the start date the AI saved is taken back");
  assert.equal((await item("return_school")).set, false);
  assert.equal((await item("relocate")).answer, "No", "the user's own later change stays");
  assert.equal((await item("travel")).answer, "Yes", "the user's answers stay");
  assert.deepEqual([(await item("full_time")).answer, (await item("full_time")).by], ["Yes", "user"], "the AI saved it, the user saved the same: taking back the AI's step leaves it");
  assert.equal(q(await handoff(), "What is your earliest start").value, "", "and the form follows");
  // delete by the AI, and the same by the page that holds an old version
  const keepVer = (await item("relocate")).version;
  r = oj("answers", "remove", draft("r1.json", { key: "relocate", version: keepVer, said: "forget my relocate answer" }));
  assert.deepEqual([r.code, r.out.removed.key], [0, "relocate"]);
  assert.equal((await item("relocate")).set, false);
  assert.equal((await post("/api/answers", { action: "set", key: "relocate", answer: "Yes", version: keepVer })).status, 409, "a save made on the old version");
  assert.equal(oj("answers", "remove", draft("r2.json", { key: "relocate", version: keepVer + 1, said: "again" })).out.code, "gone");

  // ---- all AI stopped: it can neither read nor write them; the user still can
  const before = await list();
  assert.equal(oj("stop").code, 0);
  for (const args of [["answers", "list"], ["answers", "set", draft("s1.json", { key: "travel", answer: "No", version: 3, said: "no travel" })], ["answers", "remove", draft("s2.json", { key: "travel", version: 3, said: "x" })]]) {
    const s = oj(...args);
    assert.deepEqual([s.code, s.out.code], [2, "ai_stopped"], args.slice(0, 2).join(" "));
  }
  assert.deepEqual(await list(), before, "nothing changed");
  assert.equal((await post("/api/answers", { action: "set", key: "remote", answer: "Yes" })).status, 200, "the user can still");
  assert.equal((await item("remote")).answer, "Yes");
  assert.equal((await get(`${base}/api/cards/${card}/handoff`)).status, 403, "(the extension gets nothing while the AI is stopped, as before)");
});
