// The cover letter, the odd sponsorship question and "worked here before", through a real server (its own port, data folder and build folder; invented data).
// The form comes from fixtures/offline-preload.cjs (board "letter"), the AI is a stand-in (fixtures/fake-ai.mjs): no hiring site, no real AI.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { stage, temp } from "./fixtures/ai-stage.mjs";
import { pageHeaders } from "./fixtures/page.mjs";

const WEB = path.join(import.meta.dirname, ".."), OJ = path.join(WEB, "..", "oj.mjs"), DATA = temp("oj-cover-");
fs.mkdirSync(path.join(WEB, "..", ".oj"), { recursive: true });
const WORK = fs.mkdtempSync(path.join(WEB, "..", ".oj", "test-cover-"));
process.on("exit", () => fs.rmSync(WORK, { recursive: true, force: true }));
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const JOBS = [1, 2].map((n) => ({ job_key: `greenhouse:letter:${n}`, group_key: `Letter Works|Analyst ${n}`, company: "Letter Works", title: `Analyst ${n}`, url: `https://boards.example.com/letter/${n}`, ats: "greenhouse", status: "open",
  first_seen: new Date().toISOString().slice(0, 10), jd_text: "Fictional posting for an analyst at Letter Works who writes SQL reports. ".repeat(6), function: "data_analytics", seniority: "entry", employment_type: "full_time",
  states: ["CA"], board_location: "San Francisco, CA", workplace: "onsite", sponsor_status: "jd_yes", skills: ["SQL"], majors: [] }));

test("a form with an optional cover letter: written in the same run, checked, changed by hand, handed to the extension", { timeout: 600_000, skip: process.platform === "win32" }, async (t) => {
  const s = stage(), port = await freePort(), base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], { cwd: WEB,
    env: { ...process.env, OJ_DATA_DIR: DATA, OJ_AUTO_REFRESH: "0", OJ_DEV_TOOLS: "1", OJ_NEXT_DIST: ".next-test-cover", PORT: String(port), OJ_AI_CLAUDE: s.at("claude"), OJ_AI_CODEX: s.at("codex"),
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${path.join(import.meta.dirname, "fixtures", "offline-preload.cjs")}`.trim() },
    stdio: process.env.OJ_TEST_LOG ? ["ignore", fs.openSync(process.env.OJ_TEST_LOG, "w"), fs.openSync(process.env.OJ_TEST_LOG, "a")] : "ignore" });
  t.after(() => server.kill("SIGTERM"));
  for (let i = 0; i < 150; i++) { if (await fetch(`${base}/privacy`).then((r) => r.ok, () => false)) break; await sleep(1000); }
  const head = await pageHeaders(base);
  const ask = (p, init = {}) => fetch(`${base}${p}`, { ...init, headers: { connection: "close", ...head, ...init.headers } });
  const post = async (p, body) => { const r = await ask(p, { method: "POST", body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
  const oj = (...a) => { const r = spawnSync(process.execPath, [OJ, ...a, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8", timeout: 160_000 }); return { code: r.status, out: JSON.parse(r.stdout), text: r.stdout + r.stderr }; };
  const file = (name, v) => { const f = path.join(WORK, name); fs.writeFileSync(f, JSON.stringify(v)); return f; };

  assert.equal((await post("/api/dev/tools", { action: "sample_profile" })).status, 200);
  assert.equal(oj("profile", "set", file("p.json", { visa_status: "f1_opt", needs_sponsorship: true })).code, 0);
  fs.writeFileSync(path.join(WORK, "jobs.v1.jsonl.gz"), zlib.gzipSync(JOBS.map((j) => JSON.stringify(j)).join("\n") + "\n"));
  assert.equal(oj("jobs", "import", path.join(WORK, "jobs.v1.jsonl.gz")).code, 0);
  const at = async (id) => (await ask(`/api/cards/${id}`)).json();
  const tailor = async (key, plan) => {
    s.script(plan);
    const r = await post("/api/cards", { job_key: key, action: "tailor" });
    assert.equal(r.status, 200, JSON.stringify(r));
    for (let i = 0; i < 90; i++) { const c = await at(r.cardId); assert.notEqual(c.auto?.state, "failed", JSON.stringify(c)); if (c.stage === "ready") return r.cardId; await sleep(700); }
    assert.fail("not ready in time");
  };
  const handoff = async (id) => (await ask(`/api/cards/${id}/handoff`)).json();
  const q = (h, id) => h.questions.find((x) => x.id === id) ?? assert.fail(`no ${id}: ${h.questions.map((x) => x.id)}`);
  const html = async (id) => (await ask(`/apply/${id}`, { headers: { accept: "text/html" } })).text();
  const covers = (id) => ask(`/api/cards/${id}/cover`);

  // ---- one run: the question sorted first, then the draft with its letter, then the review
  const card = await tailor("greenhouse:letter:1", { sorted: { kind: "need_sponsor", when: "any" } });
  assert.deepEqual(s.calls().map((c) => c.role), ["sorter", "writer", "reviewer"]);
  // in the log the sorting is a step of its own, not a first try at writing
  const run = (await (await ask("/api/guard/log?days=1")).json()).items.find((i) => i.action === "tailor" && i.jobId === card);
  assert.deepEqual(run.steps.map((x) => [x.step, x.round, x.status]), [["sort", null, "ok"], ["write", null, "ok"], ["review", null, "ok"]]);
  const [sorter, writer, reviewer] = s.calls();
  assert.deepEqual(Object.keys(JSON.parse(sorter.input)), ["questions"]);
  assert.deepEqual(JSON.parse(sorter.input).questions.map((x) => Object.keys(x)), [["id", "question", "options"]]);
  for (const words of [/f1|f-1|\bopt\b/i, /Lakeview|Brightline/]) assert.doesNotMatch(sorter.input + sorter.system + sorter.args.join(" "), words, "nothing of the user is in it");
  assert.equal(JSON.parse(writer.input).cover_letter, true);
  assert.ok(JSON.parse(reviewer.input).lines.some((l) => l.where === "cover_letter"), "the letter is reviewed like the other answers");
  // what the application asks for comes first (lib/needs.ts): the form was read, so its own questions and the letter, and no "why" of our own,
  // though the stand-in writer hands both in: nobody reviews them, nothing keeps them (the product owner, 2026-12-22: "nothing extra")
  assert.deepEqual([JSON.parse(writer.input).needs.form, JSON.parse(writer.input).needs.cover_letter, JSON.parse(writer.input).why_answers], ["read", true, false]);
  assert.match(writer.system, /First read "needs"/);
  assert.ok(!JSON.parse(reviewer.input).lines.some((l) => /^why_/.test(l.where)), "no line of an answer nobody asked for");
  const shown = await html(card);
  assert.ok(shown.includes("data-needs"), "the page says what the application asks for");
  // this form's own questions are all answered from the profile: nothing on it for the AI to write but the letter, which is optional there
  assert.match(shown.replaceAll("<!-- -->", ""), /(这份申请要：<\/span>一页简历 · 求职信（表上是选填）<|asks for: <\/span>a one-page resume, a cover letter \(optional on the form\)<)/);
  for (const words of ["为什么想加入这家公司", "为什么适合这个岗位", "This role fits what I did"]) assert.equal(shown.includes(words), false, words);
  let h = await handoff(card);
  assert.deepEqual([q(h, "question_30").value, q(h, "question_30").check], ["Yes", "legal"], "the answer is worked out from the profile, marked yellow");
  assert.deepEqual([q(h, "question_31").value, q(h, "question_31").check], ["No", "facts"]);
  assert.deepEqual([q(h, "cover_letter").kind, q(h, "cover_letter").value], ["cover", ""]);
  assert.equal(Buffer.from(h.cover_pdf, "base64").subarray(0, 5).toString(), "%PDF-");
  assert.match(h.cover_name, /_Cover_Letter_LetterWorks\.pdf$/);
  assert.ok(h.pdf, "the resume is there as before");
  let page = await html(card);
  assert.ok(page.includes("data-cover-letter") && page.includes("I am applying for this job."));
  let r = await covers(card);
  assert.deepEqual([r.status, r.headers.get("content-type")], [200, "application/pdf"]);

  // ---- the user's own words: kept; what no fact says is said, not sent, and the resume goes on as before
  let saved = await post(`/api/cards/${card}/cover`, { text: "I led a team of 40 people at Globex and raised $9.9M." });
  assert.equal(saved.status, 200);
  assert.ok(saved.problem?.zh && saved.problem?.en);
  h = await handoff(card);
  assert.deepEqual([h.cover_pdf, !!h.pdf], [undefined, true]);
  assert.equal(q(h, "cover_letter").kind, "user");
  assert.equal((await covers(card)).status, 409);
  page = await html(card);
  assert.ok(page.includes("data-cover-problem") && page.includes("raised $9.9M"), "their words are still there");
  saved = await post(`/api/cards/${card}/cover`, { text: "I would like to work at Letter Works.\n\nI want to do this kind of work." });
  assert.deepEqual([saved.status, saved.problem], [200, null]);
  assert.ok((await handoff(card)).cover_pdf);
  // not from a program: the user's AI hands a letter in through oj.mjs, where it is logged
  assert.equal((await fetch(`${base}/api/cards/${card}/cover`, { method: "POST", headers: { "content-type": "application/json" }, body: "{\"text\":\"x\"}" })).status, 403);

  // ---- not sure what it asks: the user's. A letter the AI left out does not end the run: the app writes a plain one from the facts
  const second = await tailor("greenhouse:letter:2", { sorted: { kind: "unsure", when: "any" }, letter: null });
  h = await handoff(second);
  assert.deepEqual([q(h, "question_30").kind, q(h, "question_30").value], ["user", ""]);
  assert.ok(h.cover_pdf);
  const plain = (await html(second)).match(/<textarea[^>]*>([\s\S]*?)<\/textarea>/)?.[1] ?? "";
  assert.ok(plain.length > 20 && !/I am applying for this job/.test(plain), plain);
  // the user empties it: an optional box is left alone, nothing is red
  assert.equal((await post(`/api/cards/${second}/cover`, { text: "" })).status, 200);
  h = await handoff(second);
  assert.equal(h.cover_pdf, undefined);
  assert.ok(!["user", "cover"].includes((h.questions.find((x) => x.id === "cover_letter") ?? { kind: "skip" }).kind), "optional and not written");
  // the log holds no words of the letter
  assert.doesNotMatch(await (await ask("/api/guard/log?days=3650")).text(), /I am applying for this job/);
});
