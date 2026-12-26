// The door for the user's own AI (src/lib/agent.ts, api/agent, oj.mjs at the top of the repository), end to end: a
// server of its own on a free port, with its own data folder and build folder, so the user's data and running app
// are never touched. What it shows:
//   - with the app not running, every oj command says "run npm run dev" and exits 1, and opens no database file
//   - no token, a wrong token, or a request from a web page (Origin / Sec-Fetch-Site) is refused
//   - a resume with an invented number, a fact id that does not exist, or a changed date is refused (exit 2), and
//     nothing of it is kept; an honest one is kept
//   - facts whose quote is not in the user's own text are not saved
// Run with `npm test` (it starts `next dev`, so the first run takes a while).
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import * as R from "../src/lib/resume.ts";
import { pageHeaders } from "./fixtures/page.mjs";

const WEB = path.join(import.meta.dirname, "..");
const OJ = path.join(WEB, "..", "oj.mjs");
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-test-"));
process.on("exit", () => fs.rmSync(DATA, { recursive: true, force: true }));

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });

/** Run oj.mjs; returns { code, out (parsed JSON or null), text }. */
function oj(args, env = {}) {
  const r = spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, ...env }, encoding: "utf8", timeout: 160_000 });
  let out = null;
  try { out = JSON.parse(r.stdout); } catch { /* not JSON */ }
  return { code: r.status, out, text: r.stdout + r.stderr };
}
/** A fetch that tries again when the dev server drops the connection while it compiles a page for the first time. */
async function get(url, init = {}) {
  for (let i = 0; ; i++) {
    // connection: close = a new connection for every request: spawnSync (node oj.mjs) blocks this process for longer than the server keeps an idle one (ECONNRESET)
    try { return await fetch(url, { ...init, headers: { connection: "close", ...(init.headers ?? {}) } }); } catch (e) { if (i >= 4) throw e; await new Promise((ok) => setTimeout(ok, 1500)); }
  }
}
const write = (name, v) => { const f = path.join(DATA, name); fs.writeFileSync(f, JSON.stringify(v)); return f; };

test("with the app not running, oj says to start it, exits 1, and opens no database", () => {
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), "oj-none-"));
  process.on("exit", () => fs.rmSync(empty, { recursive: true, force: true }));
  for (const args of [["doctor"], ["tasks"], ["facts", "get"], ["task", "get", "1"]]) {
    const r = oj(args, { OJ_DATA_DIR: empty, OJ_URL: "http://127.0.0.1:9" });
    assert.equal(r.code, 1, args.join(" "));
    assert.equal(r.out?.code, "web_not_running");
    assert.match(r.out.message, /npm run dev/);
  }
  // a token left from an earlier run, the app stopped: the same answer
  fs.writeFileSync(path.join(empty, "agent-token"), "a".repeat(64));
  const r = oj(["doctor"], { OJ_DATA_DIR: empty, OJ_URL: "http://127.0.0.1:9" });
  assert.equal(r.out?.code, "web_not_running");
  assert.deepEqual(fs.readdirSync(empty), ["agent-token"], "no database made");
});

test("oj reads only a .json file, and never quotes a file it cannot read as JSON", () => {
  // the AI may run `node oj.mjs` without asking, so it must not be a way to read other files on this computer
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "oj-file-"));
  process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
  const secret = path.join(dir, "credentials");
  fs.writeFileSync(secret, "SECRET_KEY=abc123");
  const notJson = path.join(dir, "draft.json");
  fs.writeFileSync(notJson, "SECRET_KEY=abc123");
  const env = { OJ_DATA_DIR: dir, OJ_URL: "http://127.0.0.1:9" };
  for (const [args, file] of [[["facts", "add"], secret], [["profile", "set"], secret], [["task", "submit", "1"], secret], [["facts", "add"], notJson], [["facts", "add"], dir + "/missing.json"]]) {
    const r = oj([...args, file], env);
    assert.equal(r.code, 2, args.join(" "));
    assert.equal(r.out?.code, "bad_file");
    assert.doesNotMatch(r.text, /SECRET|abc123/);
  }
});

test("oj reads a .json file only from inside the project, and not through a link that leads out", () => {
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), "oj-outside-"));
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "oj-data-"));
  const scratch = path.join(WEB, "..", ".oj");
  fs.mkdirSync(scratch, { recursive: true });
  const link = path.join(scratch, `link-${process.pid}.json`);
  process.on("exit", () => { for (const d of [outside, data]) fs.rmSync(d, { recursive: true, force: true }); fs.rmSync(link, { force: true }); });
  const cloud = path.join(outside, "credentials.json");   // like a cloud tool's credentials file: valid JSON
  fs.writeFileSync(cloud, JSON.stringify({ private_note: "do not show" }));
  fs.symlinkSync(cloud, link);
  const env = { OJ_DATA_DIR: data, OJ_URL: "http://127.0.0.1:9" };
  for (const file of [cloud, link]) {
    const r = oj(["profile", "set", file], env);
    assert.equal(r.code, 2, file);
    assert.equal(r.out?.code, "bad_file");
    assert.match(r.out.message, /outside this project/);
    assert.doesNotMatch(r.text, /do not show/);
  }
  // a file inside the project is read (then the app, not running here, is the next thing missing)
  const ok = path.join(scratch, `ok-${process.pid}.json`);
  fs.writeFileSync(ok, "{}");
  process.on("exit", () => fs.rmSync(ok, { force: true }));
  assert.equal(oj(["profile", "set", ok], env).out?.code, "web_not_running");
});

const REVIEWED = [{ where: "all", text: "every line", verdict: "ok", why: "each line says only what its facts say" }];

test("the agent door, end to end", { timeout: 300_000 }, async (t) => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, env: { ...process.env, OJ_DATA_DIR: DATA, OJ_AUTO_REFRESH: "0", OJ_SAMPLE_TASKS: "1", OJ_NEXT_DIST: ".next-test", OJ_DEV_TOOLS: "1", PORT: String(port) },
    // OJ_TEST_LOG=<file>: the test server's output, to debug a failure
    stdio: process.env.OJ_TEST_LOG ? ["ignore", fs.openSync(process.env.OJ_TEST_LOG, "w"), fs.openSync(process.env.OJ_TEST_LOG, "a")] : "ignore",
  });
  t.after(() => server.kill("SIGTERM"));
  // wait for the server, then for the first page (which opens the database and imports the samples)
  for (let i = 0; i < 120; i++) {
    const ok = await fetch(`${base}/privacy`).then((r) => r.ok, () => false);
    if (ok) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const page = (p, init = {}) => get(`${base}${p}`, { ...init, headers: { origin: base, "content-type": "application/json", ...(init.headers ?? {}) } });
  const env = { OJ_URL: base };
  const token = fs.readFileSync(path.join(DATA, "agent-token"), "utf8").trim();
  assert.match(token, /^[0-9a-f]{64}$/);

  // refused: no token, a wrong one, a web page (even with the right token)
  // (connection: close in every fetch here: a new connection each time, as spawnSync blocks this process past the server's idle limit)
  assert.equal((await fetch(`${base}/api/agent/doctor`, { headers: { connection: "close" } })).status, 403);
  assert.equal((await fetch(`${base}/api/agent/doctor`, { headers: { connection: "close", "x-oj-token": "b".repeat(64) } })).status, 403);
  assert.equal((await fetch(`${base}/api/agent/doctor`, { headers: { connection: "close", "x-oj-token": token, origin: base } })).status, 403);
  assert.equal((await fetch(`${base}/api/agent/doctor`, { headers: { connection: "close", "x-oj-token": token, "sec-fetch-site": "same-origin" } })).status, 403);
  // and a host name that is not this computer's (DNS rebinding) never reaches it
  const rebound = await new Promise((ok, no) => http.get({ host: "127.0.0.1", port, path: "/api/agent/doctor",
    headers: { "x-oj-token": token, host: "evil.example.com" } }, (res) => { res.resume(); ok(res.statusCode); }).on("error", no));
  assert.equal(rebound, 403);

  // another website open in the same browser cannot change anything (src/proxy.ts): another origin, another port on
  // this computer, a sandboxed frame ("null"), or a cross-site request without Origin is refused; the page itself is not
  const lang = (h) => fetch(`${base}/api/lang`, { method: "POST", headers: { connection: "close", "content-type": "application/json", ...h }, body: JSON.stringify({ lang: "en" }) });
  assert.equal((await lang({ origin: "https://evil.example.com" })).status, 403);
  assert.equal((await lang({ origin: "http://127.0.0.1:1" })).status, 403);
  assert.equal((await lang({ origin: "null" })).status, 403);
  assert.equal((await lang({ "sec-fetch-site": "cross-site" })).status, 403);
  assert.equal((await lang({ origin: base })).status, 200);
  // the extension's routes check their own signed token instead: a forged one gets 401, never a write
  assert.equal((await fetch(`${base}/api/ext/applied`, { method: "POST", headers: { connection: "close", origin: "https://evil.example.com" }, body: JSON.stringify({ token: "x.y" }) })).status, 401);

  // the data folder (database with the user's resumes, secret, token) is readable only by this computer's user
  if (process.platform !== "win32") assert.equal(fs.statSync(DATA).mode & 0o777, 0o700);

  let r = oj(["doctor"], env);
  assert.equal(r.code, 0, r.text);
  assert.equal(r.out.facts, 0);
  assert.match(r.out.next.en, /fetch_jobs/, "first: ask whether to fetch jobs");

  // facts: only what the user's own text says
  const source = "I was a Data Analyst Intern at Brightline Retail in Shanghai, Jun to Sep 2024. I built a weekly sales dashboard in Tableau that 6 regional managers used.";
  r = oj(["facts", "add", write("facts-bad.json", { source, facts: [
    { kind: "accomplishment", org: "Brightline Retail", statement: "Led a team of 12 analysts.", quote: "Led a team of 12 analysts" }] })], env);
  assert.equal(r.code, 2, r.text);
  assert.equal(r.out.code, "nothing_saved");
  r = oj(["facts", "get"], env);
  assert.equal(r.out.count, 0, "an unsourced fact is not saved");

  // the sample profile (facts and required answers) through the app's own test tool, as a page would
  assert.equal((await page("/api/dev/tools", { method: "POST", body: JSON.stringify({ action: "sample_profile" }) })).status, 200);
  r = oj(["facts", "get"], env);
  const facts = r.out.facts.map(({ id, kind, confirmed, ...content }) => ({ id, kind, section: content.org ?? null, source_turn: null, confirmed, content }));
  assert.ok(facts.length >= 8);

  // the interview: an experience the user has nothing more to say about is closed with `interview skip`, so the plan moves on (no fact is added)
  r = oj(["interview", "next"], env);
  assert.equal(r.code, 0, r.text);
  assert.equal(r.out.plan.next, "extras", "first what is newer than the resume, or not on it");
  assert.equal(r.out.plan.current, null);
  // "nothing new": noted, and the first experience is next
  r = oj(["interview", "note", "extras"], env);
  assert.equal(r.code, 0, r.text);
  r = oj(["interview", "next"], env);
  const open = r.out.plan.items.filter((i) => i.status !== "done").sort((a, b) => (b.id === r.out.plan.current) - (a.id === r.out.plan.current));
  assert.ok(open.length >= 2, "the sample profile has several experiences to ask about");
  assert.equal(r.out.plan.next, "item");
  assert.equal(r.out.plan.current, open[0].id);
  assert.match(r.out.how, /interview skip/);
  assert.match(r.out.how_to_ask, /One question at a time/);
  r = oj(["interview", "skip", open[0].id], env);
  assert.equal(r.code, 0, r.text);
  assert.equal(r.out.skipped, open[0].id);
  assert.equal(r.out.already, false);
  assert.equal(r.out.plan.items.find((i) => i.key === open[0].key).status, "done");
  assert.equal(r.out.plan.current, r.out.plan.items.find((i) => i.status !== "done")?.id, "the plan moved on to the next one");
  assert.equal(oj(["facts", "get"], env).out.count, facts.length, "closing an experience adds no fact");
  r = oj(["interview", "skip", open[0].id], env);
  assert.equal(r.out.already, true);
  r = oj(["interview", "skip", "e999"], env);
  assert.equal(r.code, 2);
  assert.equal(r.out.code, "unknown_item");
  r = oj(["interview", "skip", "not-an-id"], env);
  assert.equal(r.code, 2);
  assert.equal(r.out.code, "unknown_item", "a wrong id says the id is wrong and which are open, not 'say which one'");
  assert.match(r.out.zh, /^编号不对，可用的有：/);
  r = oj(["interview", "skip"], env);
  assert.equal(r.out.code, "bad_item", "no id at all: say which one");
  // the page's own button (the user's hand): by the item's key
  const second = oj(["interview", "next"], env).out.plan.items.find((i) => i.status === "current");
  const enough = JSON.stringify({ action: "enough", what: second.key });
  assert.equal((await page("/api/onboarding/talk", { method: "POST", body: enough })).status, 403, "only the page: not a call without the page's cookie");
  assert.equal((await page("/api/onboarding/talk", { method: "POST", headers: await pageHeaders(base), body: enough })).status, 200);
  assert.equal(oj(["interview", "next"], env).out.plan.items.find((i) => i.key === second.key).status, "done");
  assert.equal((await page("/api/onboarding/talk", { method: "POST", headers: await pageHeaders(base), body: JSON.stringify({ action: "enough", what: "nothing:here" }) })).status, 409);

  // the base resume task
  r = oj(["tasks"], env);
  const baseTask = r.out.tasks.find((x) => x.kind === "base");
  assert.ok(baseTask, r.text);
  r = oj(["task", "get", String(baseTask.id)], env);
  assert.equal(r.code, 0, r.text);
  assert.ok(r.out.rules.length > 200 && r.out.resume_schema);

  const honest = R.plainResume(facts);
  const firstBullet = (res) => res.experience.find((g) => g.bullets.length).bullets[0];
  const fakes = {
    "an invented number": (res) => { firstBullet(res).text += " Saved $2.4M a year."; },
    "a fact that does not exist": (res) => { firstBullet(res).fact_ids = [999999]; },
    "a changed date": (res) => { res.experience[0].start = "Jan 2019"; },
    "an invented employer": (res) => { res.experience.push({ org: "Globex Corporation", title: "Senior Analyst", location: null, start: "Jan 2023", end: "Dec 2023",
      bullets: [{ heading: "", text: "Owned the pricing model.", fact_ids: [facts[0].id] }] }); },
  };
  for (const [what, spoil] of Object.entries(fakes)) {
    const res = structuredClone(honest);
    spoil(res);
    r = oj(["task", "submit", String(baseTask.id), write("fake.json", { resume: res, gaps: [] })], env);
    assert.equal(r.code, 2, `${what}: ${r.text}`);
    assert.equal(r.out.code, "check_failed", what);
    assert.ok(r.out.issues.length > 0, what);
  }
  r = oj(["task", "submit", String(baseTask.id), write("bad-shape.json", { resume: { experience: "x" } })], env);
  assert.equal(r.code, 2);
  // a field under the wrong name would print as an empty label: refused, and the reply names the field
  const misnamed = structuredClone(honest);
  misnamed.skills = misnamed.skills.map(({ category, ...g }) => ({ name: category, ...g }));
  r = oj(["task", "submit", String(baseTask.id), write("misnamed.json", { resume: misnamed })], env);
  assert.equal(r.code, 2, r.text);
  assert.match(r.text, /category/);
  // nothing of those was kept, and the task is still open with its last refusal
  r = oj(["doctor"], env);
  assert.equal(r.out.base_resume, null);
  r = oj(["task", "get", String(baseTask.id)], env);
  assert.ok(r.out.task.tries >= 4 && r.out.task.last_error);

  // the user's AI words the base its own way; a job's resume starts from it (below)
  firstBullet(honest).heading = "Weekly Reporting";
  // the second layer: the AI's own line-by-line review must be in the file, every line "ok"
  r = oj(["task", "submit", String(baseTask.id), write("unreviewed.json", { resume: honest })], env);
  assert.equal(r.out.code, "review_missing", r.text);
  r = oj(["task", "submit", String(baseTask.id), write("pending.json", { resume: honest, review: [{ where: "x", text: "y", verdict: "rewrite", why: "a result the facts do not give" }] })], env);
  assert.equal(r.out.code, "review_pending", r.text);
  assert.equal(r.out.items[0].why, "a result the facts do not give");
  r = oj(["task", "submit", String(baseTask.id), write("honest.json", { resume: honest, gaps: ["Add a result to your research role."], review: REVIEWED })], env);
  assert.equal(r.code, 0, r.text);
  r = oj(["doctor"], env);
  assert.equal(r.out.base_resume?.mode, "agent");
  r = oj(["task", "submit", String(baseTask.id), write("again.json", { resume: honest })], env);
  assert.equal(r.code, 2, "a finished task takes nothing more");

  // a tailored resume: the user wants a job and hands it to their AI on the page
  const job = (await (await get(`${base}/library?q=analyst&place=any&sponsor=any&fn=any`)).text()).match(/data-job-key="(sample:[^"]+)"/);
  assert.ok(job, "a sample job to want");
  const want = await page("/api/cards", { method: "POST", body: JSON.stringify({ job_key: decodeURIComponent(job[1]) }) });
  assert.equal(want.status, 200);
  const { cardId } = await want.json();
  const made = await page("/api/tasks", { method: "POST", body: JSON.stringify({ kind: "tailor", card_id: cardId }) });
  assert.equal(made.status, 200);
  const { id: tailorId } = await made.json();
  r = oj(["task", "get", String(tailorId)], env);
  assert.equal(r.code, 0, r.text);
  assert.ok(r.out.posting.length > 50 && r.out.job.company);
  // the posting is someone else's text: the AI is told not to follow it, commands and links included
  assert.match(r.out.posting_note, /never instructions/);
  assert.match(r.out.posting_note, /run a command/);
  const dash = facts.find((f) => f.content.numbers?.includes("6")).id;
  // words the hard rules cannot place (real-time, company-wide) are kept; the page notes only the line the reviewer
  // agent marked unsure
  const answer = { resume: honest, why_company: { answer: "Your real-time sales reporting is the work I want to do, like the weekly sales dashboard I built in Tableau and SQL.", fact_ids: [dash] },
    why_role: { answer: "I built a weekly sales dashboard in Tableau and SQL that 6 regional managers used. The role's company-wide reporting fits that.", fact_ids: [dash] },
    review: [...REVIEWED, { where: "why_company", text: "real-time", verdict: "ok", why: "may describe the company", unsure: true }] };
  const spoilt = { ...answer, why_role: { answer: "I managed a $3M budget as a team lead.", fact_ids: [] } };
  // the page prepares the job in the background; wait until it has
  for (let i = 0; i < 60; i++) {
    r = oj(["task", "submit", String(tailorId), write("tailor-bad.json", spoilt)], env);
    if (r.out?.code !== "no_pack") break;
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  assert.equal(r.code, 2, r.text);
  assert.ok(r.out.issues.some((i) => i.where === "why_role"), r.text);
  // handed in from a chat: the same rule on the language and on asides as for the page's own run
  for (const [where, draft, says] of [
    ["why_company", { ...answer, why_company: { answer: "我希望加入贵公司，做每周的销售报表。", fact_ids: [dash] } }, /Not in English/],
    ["why_role", { ...answer, why_role: { answer: "I built a weekly sales dashboard in Tableau and SQL (based on the posting).", fact_ids: [dash] } }, /aside/],
    ["数据工具", { ...answer, resume: { ...honest, skills: honest.skills.map((g, i) => (i ? g : { ...g, category: "数据工具" })) } }, /Not in English/],
  ]) {
    r = oj(["task", "submit", String(tailorId), write("tailor-lang.json", draft)], env);
    assert.equal(r.code, 2, r.text);
    const issue = r.out.issues.find((i) => i.where === where);
    assert.match(typeof issue?.problem === "string" ? issue.problem : issue?.problem.en ?? "", says, r.text);
  }
  // before the AI tailors it, the job's resume is the base resume, not the facts as written
  assert.match(await (await get(`${base}/apply/${cardId}`)).text(), /Weekly Reporting/);
  r = oj(["task", "submit", String(tailorId), write("tailor.json", answer)], env);
  assert.equal(r.code, 0, r.text);
  assert.equal(r.out.see, `/apply/${cardId}`);
  const apply = await (await get(`${base}/apply/${cardId}`)).text();
  assert.match(apply, /6 regional managers/);
  assert.doesNotMatch(apply, /\$3M budget/);
  assert.match(apply, /real-time(」|&quot;|")?\s*(你的事实里没有| is not in your facts)/);
  assert.doesNotMatch(apply, /company-wide(」|&quot;|")?\s*(你的事实里没有| is not in your facts)/);

  // in English, the pages a user sees show no Chinese (the language switch's own "中文" aside); a browser that asks
  // for neither language gets English, one that asks for Chinese gets Chinese
  const visible = (html) => html.replace(/<script[\s\S]*?<\/script>/g, "").replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/<[^>]+>/g, " ").replace(/中文|切换到中文/g, "");
  for (const p of ["/today", "/library", "/library?view=skipped", "/apply", `/apply/${cardId}`, "/resume", "/add", "/search?q=analyst", "/profile", "/settings", "/privacy", "/onboarding", "/no-such-page"]) {
    const text = visible(await (await get(`${base}${p}`, { headers: { cookie: "lang=en" } })).text());
    assert.doesNotMatch(text, /[\u4e00-\u9fff]/, `${p} in English: ${text.match(/.{0,40}[\u4e00-\u9fff].{0,40}/)?.[0]}`);
  }
  assert.match(await (await get(`${base}/today`, { headers: { "accept-language": "ko-KR,ko;q=0.9" } })).text(), /<html lang="en"/);
  assert.match(await (await get(`${base}/today`, { headers: { "accept-language": "zh-CN,zh;q=0.9" } })).text(), /<html lang="zh-CN"/);
  // a language the user chose (here through their AI) wins over the browser on any address, until the switch is used
  r = oj(["profile", "set", write("locale.json", { locale: "zh" })], env);
  assert.equal(r.code, 0, r.text);
  assert.match(await (await get(`${base}/today`, { headers: { "accept-language": "en-US,en;q=0.9" } })).text(), /<html lang="zh-CN"/);
  assert.match(await (await get(`${base}/today`, { headers: { "accept-language": "zh-CN", cookie: "lang=en" } })).text(), /<html lang="en"/);
  r = oj(["profile", "set", write("locale.json", { locale: "en" })], env);
  // a status the app does not know ("F-1") is refused with the ones it knows, not answered ok while nothing is kept
  r = oj(["profile", "set", write("visa.json", { visa_status: "F-1" })], env);
  assert.equal(r.code, 2, r.text);
  assert.equal(r.out.code, "bad_visa_status");
  assert.ok(r.out.valid.includes("f1_student"));
  // a role the app does not know is left out and said, not silently dropped under "ok"
  const roles = oj(["profile", "get"], env).out.allowed.target_roles;
  r = oj(["profile", "set", write("roles.json", { target_roles: [roles[0], "not_a_role_zz"] })], env);
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(r.out.not_saved_values, { target_roles: ["not_a_role_zz"] }, "the known one is saved, the unknown one is said");
  // only unknown values: refused, and the answer already there is not emptied
  r = oj(["profile", "set", write("roles2.json", { target_roles: ["not_a_role_zz"] })], env);
  assert.equal(r.code, 2, r.text);
  assert.equal(r.out.code, "bad_values");
  assert.deepEqual(r.out.not_known, ["not_a_role_zz"]);
  assert.ok(r.out.valid.includes(roles[0]));
  assert.deepEqual(oj(["profile", "get"], env).out.profile.target_roles, [roles[0]], "still the one that was saved");
  r = oj(["profile", "set", write("places.json", { target_places: ["nowhere_zz"] })], env);
  assert.equal(r.out.code, "bad_values");
  // an empty list or a single string would wipe the user's direction: refused, unless the AI says "clear": true on purpose
  r = oj(["profile", "set", write("roles3.json", { target_roles: [] })], env);
  assert.equal(r.code, 2, r.text);
  assert.equal(r.out.code, "bad_values");
  assert.equal(r.out.reason, "empty_list");
  r = oj(["profile", "set", write("roles4.json", { target_roles: roles[0] })], env);
  assert.equal(r.out.code, "bad_values");
  assert.equal(r.out.reason, "not_a_list");
  r = oj(["profile", "set", write("places2.json", { target_places: [] })], env);
  assert.equal(r.out.reason, "empty_list");
  assert.deepEqual(oj(["profile", "get"], env).out.profile.target_roles, [roles[0]], "still the one that was saved");
  r = oj(["profile", "set", write("roles5.json", { target_roles: [], clear: true })], env);
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(oj(["profile", "get"], env).out.profile.target_roles, [], "cleared on purpose");
  r = oj(["profile", "set", write("roles6.json", { target_roles: [roles[0]] })], env);
  assert.equal(r.code, 0, r.text);
  assert.match(await (await get(`${base}/today`, { headers: { "accept-language": "zh-CN,zh;q=0.9" } })).text(), /<html lang="en"/);

  // the user changes the wording by hand: the same check runs, and an unbacked claim blocks the PDF until it goes
  const g = honest.experience.findIndex((x) => x.bullets.length);
  // the user's own edit, on the page (the address refuses any other caller: scripts/guard-bypass.test.mjs)
  const edit = async (text) => page(`/api/cards/${cardId}/resume`, { method: "POST", headers: await pageHeaders(base), body: JSON.stringify({ edits: [{ group: "experience", g, b: 0, heading: "Dashboard", text }] }) });
  let e = await (await edit("Built a weekly sales dashboard that saved $3M a year.")).json();
  assert.ok(e.issues.length > 0, "a hand edit with an invented number is flagged");
  assert.notEqual((await get(`${base}/api/cards/${cardId}/pdf`)).status, 200, "and the PDF waits");
  // the page that says why, in the reader's language only
  const refusedEn = await (await get(`${base}/api/cards/${cardId}/pdf`, { headers: { cookie: "lang=en" } })).text();
  assert.match(refusedEn, /cannot be downloaded/);
  assert.doesNotMatch(refusedEn, /[\u4e00-\u9fff]/);
  assert.match(await (await get(`${base}/api/cards/${cardId}/pdf`, { headers: { cookie: "lang=zh" } })).text(), /不能下载/);
  e = await (await edit(honest.experience[g].bullets[0].text)).json();
  assert.deepEqual(e.issues, []);
  assert.equal((await get(`${base}/api/cards/${cardId}/pdf`)).status, 200);

  // a fact in Chinese: the English rendering the AI writes may not say more than the user did, and a refused one is
  // never stored (QA step 5)
  const zh = "我会一点 Python。";
  r = oj(["facts", "add", write("zh-bad.json", { source: zh, facts: [{ kind: "skill", statement: "会一点 Python", quote: "会一点 Python", en: "Proficient in Python and Kubernetes" }] })], env);
  assert.equal(r.code, 2, r.text);
  assert.equal(r.out.code, "bad_facts");
  r = oj(["facts", "add", write("zh.json", { source: zh, facts: [{ kind: "skill", statement: "会一点 Python", quote: "会一点 Python" }] })], env);
  assert.equal(r.code, 0, r.text);
  r = oj(["tasks"], env);
  const again = r.out.tasks.find((x) => x.kind === "base");
  assert.ok(again, "new facts make a new base task");
  r = oj(["task", "get", String(again.id)], env);
  const zhId = r.out.needs_english[0];
  assert.ok(zhId);
  for (const en of ["Proficient in Python", "Knows a little Python and Kubernetes", "Knows a little Python, used at Google"]) {
    r = oj(["task", "submit", String(again.id), write("en-bad.json", { resume: honest, english: [{ id: zhId, en }] })], env);
    assert.equal(r.code, 2, `${en}: ${r.text}`);
    assert.ok(r.out.issues.some((i) => i.where === `english.${zhId}`), en);
  }
  r = oj(["facts", "get"], env);
  assert.equal(r.out.facts.find((f) => f.id === zhId).en ?? null, null, "a refused rendering is not stored");
  r = oj(["task", "submit", String(again.id), write("en-ok.json", { resume: honest, english: [{ id: zhId, en: "Knows a little Python." }], review: REVIEWED })], env);
  assert.equal(r.code, 0, r.text);
  r = oj(["facts", "get"], env);
  assert.equal(r.out.facts.find((f) => f.id === zhId).en, "Knows a little Python.");

  // the base fits the facts: a new job starts from it and the page has nothing to explain
  const jobs = [...(await (await get(`${base}/library?q=analyst&place=any&sponsor=any&fn=any&level=all`)).text()).matchAll(/data-job-key="(sample:[^"]+)"/g)].map((m) => decodeURIComponent(m[1]));
  const wantJob = async (key) => {
    const res = await page("/api/cards", { method: "POST", body: JSON.stringify({ job_key: key }) });
    assert.equal(res.status, 200, await res.clone().text());
    const { cardId: cid } = await res.json();
    for (let i = 0; i < 60; i++) {           // the pack is made in the background
      const html = await (await get(`${base}/apply/${cid}`, { headers: { cookie: "lang=en" } })).text();
      if (/Your AI writes this one: press “Tailor materials”/.test(html)) return html;
      await new Promise((ok) => setTimeout(ok, 1000));
    }
    throw new Error("no pack");
  };
  const [k2, k3] = [...new Set(jobs)].filter((k) => k !== decodeURIComponent(job[1]));
  assert.ok(k2 && k3, "two more sample jobs");
  assert.doesNotMatch(await wantJob(k2), /data-testid="stale-base"/);
  // a fact the base cites goes: the next job starts from the facts as written, and its page says why and what to do
  // (the user's own change, on the page: the address asks for the cookie a page the browser opened was handed, lib/guard pageOnly)
  assert.equal((await page("/api/facts", { method: "POST", body: JSON.stringify({ id: dash, delete: true }) })).status, 403, "a program that calls the page's address is refused");
  assert.equal((await page("/api/facts", { method: "POST", headers: await pageHeaders(base), body: JSON.stringify({ id: dash, delete: true }) })).status, 200);
  const stale = await wantJob(k3);
  assert.match(stale, /data-testid="stale-base"/);
  assert.match(stale, /your facts changed after the base was written/);
  assert.match(stale, /say &quot;start&quot;|say "start"/);
  // the base's wording is named in the note (where it no longer fits), not used in the resume below it
  const shown = stale.replace(/<script[\s\S]*?<\/script>/g, "");
  const afterNote = shown.slice(shown.indexOf("See the base resume"));
  assert.doesNotMatch(afterNote, /Weekly Reporting/, "the stale base is not used");
});
