// "Following the jobs you applied to" end to end on a real server: the web routes the page uses, and what the user's own AI
// does with `node oj.mjs applied list` and `node oj.mjs track submit`. Its own server on a free port, data folder and build
// folder (.next-test-track): nothing of the user's is touched. Everyone and everything here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const WEB = path.join(import.meta.dirname, "..");
const OJ = path.join(WEB, "..", "oj.mjs");
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-track-"));
fs.mkdirSync(path.join(WEB, "..", ".oj"), { recursive: true });
const WORK = fs.mkdtempSync(path.join(WEB, "..", ".oj", "test-track-"));
process.on("exit", () => { for (const d of [DATA, WORK]) fs.rmSync(d, { recursive: true, force: true }); });
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
let ENV = {};
function oj(...args) {
  const r = spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, ...ENV }, encoding: "utf8", timeout: 160_000 });
  let out = null;
  try { out = JSON.parse(r.stdout); } catch { /* not JSON */ }
  return { code: r.status, out, text: r.stdout + r.stderr };
}
const draft = (name, v) => { const f = path.join(WORK, name); fs.writeFileSync(f, JSON.stringify(v, null, 2)); return f; };
const day = (o = 0) => new Date(Date.now() + o * 86400000).toISOString().slice(0, 10);

test("the page's routes and the AI's two commands follow a job from applied to interview", { timeout: 300_000 }, async (t) => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, env: { ...process.env, OJ_DATA_DIR: DATA, OJ_NEXT_DIST: ".next-test-track", PORT: String(port) },
    stdio: process.env.OJ_TEST_LOG ? ["ignore", fs.openSync(process.env.OJ_TEST_LOG, "w"), fs.openSync(process.env.OJ_TEST_LOG, "a")] : "ignore",
  });
  t.after(() => server.kill("SIGTERM"));
  // connection: close = a new connection for every request. oj() blocks this process; on a busy computer that is longer
  // than the 5 seconds after which the server closes an idle connection, and reusing that one fails with ECONNRESET.
  for (let i = 0; i < 150; i++) {
    if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break;
    await sleep(1000);
  }
  ENV = { OJ_URL: base };
  const page = (p, body, method = "POST") => fetch(`${base}${p}`, { method, headers: { connection: "close", origin: base, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = async (p, body) => { const r = await page(p, body, body ? "POST" : "GET"); return { status: r.status, body: await r.json() }; };
  const JD = (c, t) => `Company: ${c}\nTitle: ${t}\n` + `Build weekly reports in SQL as a ${t}. `.repeat(12);

  // two jobs the user pasted, one at each company
  const a = oj("jobs", "add", draft("a.json", { company: "Quillstone Software", title: "Product Analyst", jd_text: JD("Quillstone Software", "Product Analyst") })).out.card;
  const b = oj("jobs", "add", draft("b.json", { company: "Quillstone Software", title: "Associate Product Manager", jd_text: JD("Quillstone Software", "Associate Product Manager") })).out.card;
  assert.ok(a && b);
  assert.equal(oj("applied", "list").out.jobs.length, 0, "nothing applied to yet");
  assert.equal((await j("/api/track")).body.items.length, 0);

  // the user applies to both on the page; the AI sees them
  for (const c of [a, b]) assert.equal((await j(`/api/cards/${c}`, { action: "applied" })).status, 200);
  let r = oj("applied", "list");
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(r.out.jobs.map((x) => [x.card, x.company, x.stage]).sort(), [[a, "Quillstone Software", "applied"], [b, "Quillstone Software", "applied"]].sort());
  assert.ok(r.out.jobs[0].applied_on && "ats" in r.out.jobs[0]);
  let o = (await j("/api/track")).body;
  assert.deepEqual([o.items.length, o.items[0].same_company, o.counts.active], [2, 2, 2]);

  // the AI hands in an email suggestion it cannot pin to one job (DEC-013: one that names a job is made at once): it waits,
  // it changes nothing, and the AI has no command that confirms it
  const sug = { candidates: [a, b], to_stage: "interview", source: "ai_email", summary: "They invite you to a phone interview.", email_subject: "Interview invitation", email_date: day(-1) };
  r = oj("track", "submit", draft("s1.json", [sug]));
  assert.equal(r.code, 0, r.text);
  assert.equal(r.out.proposed, 1);
  o = (await j("/api/track")).body;
  assert.equal(o.items.find((i) => i.id === a).stage, "applied");
  assert.equal(o.proposals.length, 1);
  assert.equal((await j("/api/track/nav")).body.n, 1);
  assert.equal(oj("track", "confirm", "1").code, 1, "no such command");
  // a refused hand-in: exit 2, check_failed, reasons in both languages, nothing kept
  r = oj("track", "submit", draft("s2.json", [{ ...sug, email_date: day(3) }]));
  assert.equal(r.code, 2);
  assert.equal(r.out.code, "check_failed");
  assert.ok(r.out.issues[0].problem && r.out.issues[0].zh);
  assert.equal((await j("/api/track")).body.proposals.length, 1);
  assert.equal(oj("track", "submit", draft("s3.json", [{ ...sug, candidates: [a, 99999] }])).code, 2, "a job that is not the user's");

  // only the user confirms, on the page
  const pid = o.proposals[0].id;
  assert.equal((await j(`/api/track/updates/${pid}`, { action: "confirm", card: a })).body.changed, true);
  o = (await j("/api/track")).body;
  assert.equal(o.items.find((i) => i.id === a).stage, "interview");
  assert.equal((await j("/api/track/nav")).body.n, 0);
  assert.equal((await j(`/api/track/updates/${pid}`, { action: "confirm", card: a })).status, 409, "picked already, in another tab");
  // a pick taken back: the job goes back and the question waits again, so another job can be picked
  r = await j(`/api/track/updates/${pid}`, { action: "undo" });
  assert.deepEqual([r.status, r.body.reopened], [200, true]);
  o = (await j("/api/track")).body;
  assert.equal(o.items.find((i) => i.id === a).stage, "applied");
  assert.equal(o.proposals.length, 1);

  // the user's own changes: stage, words, snooze, undo, "I did not apply"
  assert.equal((await j(`/api/track/cards/${b}`, { action: "stage", to: "assessment" })).body.changed, true);
  assert.equal((await j(`/api/track/cards/${b}`, { action: "stage", to: "hired" })).status, 400);
  assert.equal((await j(`/api/track/cards/${b}`, { action: "edit", note: "HR is Alex", due_on: day(3) })).status, 200);
  assert.equal((await j(`/api/track/cards/${b}`, { action: "edit", due_on: "soon" })).status, 422);
  assert.equal((await j("/api/track/nav")).body.n, 2, "a date within a week, and the question that waits again");
  assert.ok((await j(`/api/track/cards/${a}`, { action: "snooze" })).body.snooze_until);
  assert.equal((await j(`/api/track/cards/${b}`, { action: "undo" })).status, 200);
  assert.equal((await j(`/api/track/cards/${b}`, { action: "undo" })).status, 409);
  assert.equal((await j(`/api/track/cards/${b}`)).body.history.length, 2);
  assert.equal((await j(`/api/track/cards/${b}`, { action: "unapply" })).status, 200);
  assert.equal((await j("/api/track")).body.items.length, 1);
  assert.equal((await j("/api/track/cards/424242", { action: "stage", to: "offer" })).status, 404);

  // what the user says in the chat is recorded at once
  r = oj("track", "submit", draft("s4.json", [{ card: a, to_stage: "offer", source: "ai_chat", summary: "The user said they got an offer." }]));
  assert.deepEqual([r.code, r.out.recorded, r.out.proposed], [0, 1, 0], r.text);
  assert.equal((await j("/api/track")).body.items[0].stage, "offer");

  // "I applied" said in the chat closes the job's tailor task, like the tick on the page does
  const cc = oj("jobs", "add", draft("c.json", { company: "Harborpoint Health", title: "Operations Analyst", jd_text: JD("Harborpoint Health", "Operations Analyst") })).out.card;
  assert.ok(oj("tasks").out.tasks.some((x) => x.card === cc), "a wanted job has a tailor task");
  r = oj("track", "submit", draft("s5.json", [{ card: cc, to_stage: "applied", source: "ai_chat", summary: "The user said they applied." }]));
  assert.deepEqual([r.code, r.out.recorded], [0, 1], r.text);
  assert.ok(!oj("tasks").out.tasks.some((x) => x.card === cc), "applied: no more tailoring for it");
  // unapply then reapply on the page: the same day and stage come back, and no tailor task is left open
  assert.equal((await j(`/api/track/cards/${cc}`, { action: "unapply" })).status, 200);
  assert.equal((await j(`/api/track/cards/${cc}`, { action: "reapply" })).status, 200);
  assert.equal((await j("/api/track")).body.items.find((i) => i.id === cc).stage, "applied");
  assert.ok(!oj("tasks").out.tasks.some((x) => x.card === cc));

  // the daily question: a job opened (apply_click) today is not asked about yet
  assert.equal((await j(`/api/cards/${b}`, { action: "apply_click" })).status, 200);
  assert.equal((await j("/api/track/ask")).body.cards.length, 0);
  assert.equal((await j("/api/track/ask", { action: "close" })).status, 200);
  assert.equal((await j("/api/track/ask")).body.closed, true);
  assert.equal((await j("/api/track/ask", { action: "answer", card: b })).status, 400);
});
