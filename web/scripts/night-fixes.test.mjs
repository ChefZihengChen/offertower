// Small fixes after the "stop all AI" acceptance (2026-12-20), without a browser or a server:
//   - the log: a run the stop cut off is written AFTER the stop's own line; "stop all" does not wait for the database more than a moment
//   - `node oj.mjs <anything> --help` prints the help and does nothing else (above all: `stop --help` stops nothing)
//   - a paused job's "Resume" is not offered while all AI (or all form filling) is stopped; "Resuming…" shows at once
//   - the reviewer gets the question of why_role / why_company
// Everyone and everything here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { createGuard } from "../src/lib/guard/core.ts";
import * as B from "../src/app/apply/batch-core.ts";
import * as C from "../src/lib/tailor-run-core.ts";

const WEB = path.join(import.meta.dirname, "..");
const SQL = path.join(WEB, "..", "db");
const OJ = path.join(WEB, "..", "oj.mjs");
const src = (p) => fs.readFileSync(path.join(WEB, "src", p), "utf8");
const zh = (z) => z;
const en = (_z, e) => e;
const dirs = [];
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "oj-night-")); dirs.push(d); return d; };
process.on("exit", () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

const parts = fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort();
const pg = await PGlite.create({ extensions: { pg_trgm } });
for (const f of ["local_auth.sql", "schema.sql", ...parts.map((p) => `parts/${p}`)]) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
const als = new AsyncLocalStorage();
/** hang: a statement that matches it never answers (a database that is busy or stuck) */
let hang = null;
const db = {
  q: async (sql, p = []) => { if (hang && hang.test(sql)) await new Promise(() => {}); return (await (als.getStore() ?? pg).query(sql, p)).rows; },
  tx: (fn) => (als.getStore() ? fn() : pg.transaction((t) => als.run(t, fn))),
};

// ------------------------------------------------------------------------------------------------ the log's order

test("a run that the stop cuts off is written after the stop's own line, and the list shows them in that order", async () => {
  const g = createGuard({ db, dir: mk(), mailDirs: [], appendOnlyFlag: false });
  const began = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:41", kind: "tailor" });
  assert.ok(began.ok);
  // the process of the run ends the run the moment it is killed (as lib/tailor-run.ts does when the stop reaches it)
  let ended;
  g.child(began.runId, { kill: () => { ended = g.end(began.runId, { status: "stopped", note: "cut_all" }); } }, { group: false });
  await g.stop("user");
  await ended;
  const rows = await db.q("select seq::int as seq, event, note from ai_log order by seq");
  const stop = rows.find((r) => r.event === "stop"), end = rows.find((r) => r.event === "end" && r.note === "cut_all");
  assert.ok(stop && end, "both lines are there");
  assert.ok(stop.seq < end.seq, `the stop (${stop.seq}) comes before what it cut off (${end.seq})`);
  const { items } = await g.listRuns({});
  const run = items.find((i) => i.id === began.runId), line = items.find((i) => i.action === "stop");
  assert.ok(items.indexOf(run) < items.indexOf(line), "newest first: the cut-off run above the stop that cut it");
  await g.resume();
});

test("stop all AI does not wait for the database for the forms that were open: it is recorded and returned within a moment", async () => {
  const g = createGuard({ db, dir: mk(), mailDirs: [], appendOnlyFlag: false });
  const U = "00000000-0000-4000-8000-0000000000e1";
  await pg.query("insert into auth.users (id, email) values ($1, 'n@localhost')", [U]);
  const card = (await db.q("insert into cards (user_id, custom, source, decision) values ($1, $2::jsonb, 'custom', 'want') returning id::int as id", [U, JSON.stringify({ company: "Fir Outfitters", title: "Analyst" })]))[0].id;
  g.handedOver(card);
  hang = /from cards where id = any/;
  try {
    const t0 = Date.now();
    const st = await g.stop("user");
    const took = Date.now() - t0;
    assert.equal(st.stopped, true);
    assert.ok(took < 3500, `returned in ${took} ms`);
  } finally { hang = null; }
  const rows = await db.q("select event from ai_log where event = 'stop'");
  assert.ok(rows.length >= 1, "the stop is in the record all the same");
  await g.resume();
});

// ------------------------------------------------------------------------------------------------ oj.mjs --help

test("`node oj.mjs ... --help` only prints the help: nothing is stopped, written or sent", () => {
  for (const argv of [["stop", "--help"], ["stop", "-h"], ["stop", "card:3", "--only", "fill", "--help"], ["help"], ["doctor", "--help"], ["jobs", "import", "--help"], ["task", "submit", "1", "x.json", "-h"], ["--help"]]) {
    const data = mk();
    const r = spawnSync(process.execPath, [OJ, ...argv], { env: { ...process.env, OJ_DATA_DIR: data }, encoding: "utf8", timeout: 20000 });
    assert.equal(r.status, 0, argv.join(" "));
    assert.match(r.stdout, /^usage: node oj\.mjs <command>/, argv.join(" "));
    assert.deepEqual(fs.readdirSync(data), [], `${argv.join(" ")}: nothing was written in the data folder`);
  }
  // and the same command without --help still stops (the marker is a file in the data folder)
  const data = mk();
  const r = spawnSync(process.execPath, [OJ, "stop", "--json"], { env: { ...process.env, OJ_DATA_DIR: data, HOME: data }, encoding: "utf8", timeout: 20000 });
  assert.equal(r.status, 0);
  assert.ok(fs.readdirSync(data).length > 0, "a real stop writes its marker");
});

// ------------------------------------------------------------------------------------------------ "Resume" while all is stopped

test("a job's form filling cannot be 'resumed' from its row or its page while all AI, or all form filling, is stopped", () => {
  const stopped = { card_id: 4, state: "stopped", filled: 3, left: 2, check: 0, captcha: false, marked: false };
  assert.deepEqual(B.rowActions(stopped, false, true), ["resume", "job", "mark"], "as before");
  assert.deepEqual(B.rowActions(stopped, false, true, true), ["job", "mark"], "no Resume that would change nothing");
  assert.deepEqual(B.rowActions(stopped, false, false, true), ["job", "mark"]);
  assert.equal(B.fillStopOver({ stopped: true, stoppedItems: [] }), "all");
  assert.equal(B.fillStopOver({ stopped: false, stoppedItems: [{ kind: "fill", card: null }, { kind: "fill", card: 4 }] }), "kind");
  assert.equal(B.fillStopOver({ stopped: false, stoppedItems: [{ kind: "fill", card: 4 }, { kind: "mail", card: null }] }), null, "one job's pause and another kind's do not stop this one's Resume");
  assert.equal(B.fillStopOver(null), null);
  assert.match(B.resumeFirstText(zh), /红条里的「恢复 AI」/);
  assert.match(B.resumeFirstText(en), /"Resume AI" in the red bar/);
  assert.match(B.resumeFirstText(zh, "kind"), /黄条里的「继续」/);
  // the pages use it, and show "Resuming…" as soon as the button is pressed
  const row = src("app/apply/StartArea.tsx"), page = src("app/apply/[id]/ApplyActions.tsx");
  assert.match(row, /rowActions\(i, applied, pausedIds\.has\(i\.card_id\), !!over\)/);
  assert.match(row, /data-resume-first/);
  assert.match(row, /resuming === i\.card_id \? t\("正在继续…", "Resuming…"\)/);
  assert.match(page, /over \? <p data-resume-first/);
  assert.match(page, /resuming \? t\("正在继续…", "Resuming…"\)/);
  assert.match(src("components/StoppedBar.tsx"), /data-stopped-strip[\s\S]*aria-busy=\{busy \|\| undefined\}[^>]*>\{busy \? t\("正在恢复…", "Resuming…"\)/, "the thin bar at the bottom says it too");
});

// ------------------------------------------------------------------------------------------------ the reviewer gets the question

const FACTS = [{ id: 1, kind: "accomplishment", org: "Maple Store", role: "Analyst", statement: "Built a weekly report in SQL." }];
const TASK = { facts: FACTS, needs_english: [], rules: "R", result: "T", posting_note: "N", review_rules: "Check each line.", resume_schema: {}, job: { company: "Acme", title: "Analyst" },
  posting: "p", base_resume: null, questions: [] };

test("a why_role answer reaches the reviewer with its question, and an answer that fits the job passes without the safe fallback", () => {
  const draft = { resume: { education: [], experience: [], projects: [], skills: [] },
    why_company: { answer: "I am interested in this work. At Maple Store I built a weekly report in SQL.", fact_ids: [1] },
    why_role: { answer: "This role is about reporting. At Maple Store I built a weekly report in SQL, and I think that experience fits it.", fact_ids: [1] }, answers: [] };
  const lines = C.linesOf(C.settle(draft, TASK), TASK);
  const seen = JSON.parse(C.reviewerInput(TASK, lines)).lines;
  assert.equal(seen.find((l) => l.where === "why_role").question, "Why are you a good fit for this job?");
  assert.equal(seen.find((l) => l.where === "why_company").question, "Why do you want to work at this company?");
  assert.doesNotMatch(JSON.stringify(seen), /Acme/, "still not the posting or the company");
  // a reviewer that says ok to both: the answers are handed in as written, nothing is marked as put together from the facts
  let s = C.afterWrite(draft, TASK);
  const { open, facts, wrong } = C.toReview(s, TASK);
  s = C.afterReview(s, open, facts, open.map(() => ({ ok: true, why: "", unsure: false })), wrong);
  assert.equal(s.next, "submit");
  const body = C.submitBody(s, TASK);
  assert.equal(body.why_role.answer, draft.why_role.answer);
  assert.equal(body.review.some((r) => r.fallback), false);
  // and the writer's instructions say how a why_role that passes reads
  assert.match(src("lib/agent.ts"), /A why_role that passes:/);
});
