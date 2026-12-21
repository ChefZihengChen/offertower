// Emails that confirm an application the user never marked: what lib/track-core.ts does with one that is handed in with a company and no job number
// (the daily check, or the user's AI in a chat), what the user can answer, and how each is taken back. Real SQL on PGlite, no mailbox.
// Everyone and everything here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import * as T from "../src/lib/track-core.ts";
import { submitNote } from "../src/lib/submit-note.ts";
import { createGuard } from "../src/lib/guard/core.ts";
import { namesNoJob, RUN_KEY, undoSpecs } from "../src/lib/guard/undo-specs.ts";
import { tmp } from "./mail-fakes.mjs";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const files = ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => path.join("parts", n))];
const pg = await PGlite.create({ extensions: { pg_trgm } });
for (const f of files) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
const als = new AsyncLocalStorage();
const run = () => als.getStore() ?? pg;
const db = { q: async (sql, p = []) => (await run().query(sql, p)).rows, one: async (sql, p = []) => (await run().query(sql, p)).rows[0] ?? null,
  tx: (fn) => (als.getStore() ? fn() : pg.transaction((t) => als.run(t, fn))) };
const K = T.trackWith(db);
const U = "00000000-0000-4000-8000-0000000000e7";
await pg.query("insert into auth.users (id, email) values ($1, 'e@demo.local') on conflict do nothing", [U]);
const day = (n = 0) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const clock = { today: day(0), tz: "UTC" };

/** jobs: [key, company, title, decision, applied n days ago or null] */
async function jobs(list) {
  await pg.exec("delete from card_updates; delete from events; delete from cards; delete from jobs;");
  const out = {};
  for (const [k, co, ti, decision = "want", ago = null] of list) {
    await pg.query(`insert into jobs (job_key, group_key, company, title, url, ats, status, first_seen, jd_text) values ($1, $1, $2, $3, 'https://example.com/' || $1, 'greenhouse', 'open', current_date, 'x')`, [k, co, ti]);
    out[k] = (await db.one("insert into cards (user_id, job_key, source, decision, decided_at) values ($1, $2, 'search', $3, '2026-01-02T03:04:05Z') returning id::int", [U, k, decision])).id;
    if (ago !== null) { await K.markApplied(U, out[k], "user"); await pg.query("update cards set applied_at = now() - make_interval(days => $2) where id = $1", [out[k], ago]); }
  }
  return out;
}
const letter = (company, job_title, o = {}) => ({ company, job_title, to_stage: "applied", source: "ai_email", summary: "They received the application.", email_subject: `Thank you for applying to ${company}`, email_date: day(-2), sure: true, ...o });
const card = (id) => db.one("select decision, decided_at::text as d, stage, (applied_at at time zone 'UTC')::date::text as on, applied_at is not null as applied from cards where id = $1", [id]);
const list = async () => (await K.appliedList(U, day(0), "UTC"));
const lastRow = async () => (await db.one("select id::int as id from card_updates order by id desc limit 1")).id;

test("a saved job is marked and becomes a wanted one; undone, its decision and date are as before", async () => {
  const c = await jobs([["a", "Quillstone", "Data Analyst", "saved"]]);
  const before = await card(c.a);
  const r = await K.submit(U, [letter("Quillstone", "Data Analyst")], clock, { runId: "r1" });
  assert.deepEqual([r.auto, r.marked, r.made, r.applied], [1, [c.a], [], [c.a]]);
  const now = await card(c.a);
  assert.deepEqual([now.decision, now.stage, now.on], ["want", "applied", day(-2)]);
  assert.equal((await list())[0].mail_change.to, "applied", "the row carries the mark with its Undo");
  assert.deepEqual(await K.undoUpdate(U, await lastRow()), { ok: true });
  assert.deepEqual(await card(c.a), before);
});

test("an unknown application: one new row, never two; later news finds it; a letter with no job title; a later letter brings the title", async () => {
  await jobs([]);
  let r = await K.submit(U, [letter("Verdant Harbor", "Growth Analyst")], clock, { runId: "r1" });
  assert.equal(r.made.length, 1);
  for (const again of [letter("Verdant Harbor", "Growth Analyst"), letter("Verdant Harbor, Inc.", "Growth Analyst", { email_subject: "Application received", email_date: day(-1) }), letter("Verdant Harbor", "Growth Analyst", { email_date: day(0) })])
    assert.equal((await K.submit(U, [again], clock, { runId: "r2" })).auto, 0);
  assert.equal((await list()).length, 1);
  // a rejection the AI could not find in its list (the job was made after the list was written)
  r = await K.submit(U, [{ ...letter("Verdant Harbor", "Growth Analyst"), to_stage: "rejected", email_subject: "Your application", email_date: day(-1) }], clock, { runId: "r2" });
  assert.deepEqual([r.auto, (await list())[0].stage], [1, "rejected"]);
  // news about a company the user does not follow makes nothing
  r = await K.submit(U, [{ ...letter("Nobody Known", "Clerk"), to_stage: "rejected" }], clock, { runId: "r2" });
  assert.deepEqual([r.auto, r.proposed, r.skipped[0]?.reason, (await list()).length], [0, 0, "no_job", 1]);
  // no title, then the title
  r = await K.submit(U, [letter("Tidewater Press", "")], clock, { runId: "r3" });
  assert.equal(r.made.length, 1);
  assert.equal((await list()).find((i) => i.id === r.made[0]).title, "");
  await K.submit(U, [letter("Tidewater Press", "Copy Editor", { email_subject: "We got it", email_date: day(-1) })], clock, { runId: "r3" });
  const rows = (await list()).filter((i) => i.company === "Tidewater Press");
  assert.deepEqual(rows.map((i) => i.title), ["Copy Editor"], "still one row, with its title now");
});

test("a letter and its news in one batch: the letter first, whatever the order they came in", async () => {
  await jobs([]);
  const r = await K.submit(U, [{ ...letter("Verdant Harbor", "Growth Analyst"), to_stage: "interview", email_subject: "Interview", email_date: day(-1) }, letter("Verdant Harbor", "Growth Analyst")], clock, { runId: "r1" });
  assert.deepEqual([r.auto, (await list())[0].stage], [2, "interview"]);
  // the whole run is taken back, newest first: nothing of it is left in the list
  const back = await K.undoRun(U, "r1");
  assert.deepEqual([back.undone, back.skipped, (await list()).length], [2, 0, 0]);
});

test("not sure which: the user picks a job, a new one, or nothing; each can be taken back and asked again", async () => {
  const c = await jobs([["a", "Quillstone", "Data Analyst"], ["b", "Quillstone", "Data Analyst"]]);
  const ask = async () => { const r = await K.submit(U, [letter("Quillstone", "Data Analyst")], clock, { runId: "r1" }); assert.deepEqual([r.auto, r.proposed, r.proposedNew], [0, 1, 1]); return (await K.proposals(U, "UTC"))[0]; };
  let p = await ask();
  assert.deepEqual([p.new_job, p.candidates.map((x) => x.id), await K.navCount(U), await K.toPickInRun(U, "r1")], [{ company: "Quillstone", title: "Data Analyst" }, [c.a, c.b], 1, 1]);
  assert.deepEqual(await K.confirmUpdate(U, p.id), { ok: false, code: "pick_card" });
  assert.deepEqual(await K.confirmUpdate(U, p.id, 999999), { ok: false, code: "pick_card" }, "only one of the choices");
  assert.equal((await K.confirmUpdate(U, p.id, c.b)).ok, true);
  assert.deepEqual([(await card(c.a)).applied, (await card(c.b)).applied, await K.navCount(U)], [false, true, 0]);
  assert.deepEqual(await K.undoUpdate(U, p.id), { ok: true, reopened: true });
  assert.equal((await card(c.b)).applied, false);
  p = (await K.proposals(U, "UTC"))[0];
  assert.equal((await K.confirmUpdate(U, p.id, undefined, true)).ok, true, "a new job");
  assert.equal((await list()).length, 1);
  await K.undoUpdate(U, p.id);
  p = (await K.proposals(U, "UTC"))[0];
  assert.equal(await K.dismissUpdate(U, p.id), true);
  assert.deepEqual([(await K.proposals(U, "UTC")).length, (await list()).length], [0, 0]);
  assert.equal((await K.submit(U, [letter("Quillstone", "Data Analyst")], clock, { runId: "r2" })).skipped[0].reason, "duplicate", "not asked twice");
  // the user marks the job themselves while the question waits: it is gone
  const d = await jobs([["a", "Quillstone", "Data Analyst"], ["b", "Quillstone", "Data Analyst"]]);
  await ask();
  await K.markApplied(U, d.a, "user");
  assert.deepEqual([(await K.proposals(U, "UTC")).length, await K.navCount(U)], [0, 0]);
});

test("a job marked by a letter that moved on, or has the user's note, is not taken back over it; 'I did not apply' removes a made one and can be undone", async () => {
  const c = await jobs([["a", "Quillstone", "Data Analyst"]]);
  await K.submit(U, [letter("Quillstone", "Data Analyst"), letter("Verdant Harbor", "Growth Analyst")], clock, { runId: "r1" });
  await K.editCard(U, c.a, { note: "called them" });
  const made = (await list()).find((i) => i.company === "Verdant Harbor");
  assert.equal(made.back_to, "none");
  const r = await K.undoRun(U, "r1");
  assert.deepEqual([r.undone, r.skipped, (await card(c.a)).applied], [1, 1, true]);
  await K.submit(U, [letter("Tidewater Press", "Copy Editor")], clock, { runId: "r2" });
  const t = (await list()).find((i) => i.company === "Tidewater Press");
  await K.unapply(U, t.id);
  assert.deepEqual([(await list()).some((i) => i.id === t.id), (await card(t.id)).decision], [false, "skip"], "nowhere to be seen, not 'ready to apply'");
  await K.reapply(U, t.id);
  assert.deepEqual([(await list()).some((i) => i.id === t.id), (await card(t.id)).decision], [true, "want"]);
});

test("what is refused: a link or address as the company, no company, 'dropped' from an email; nothing is kept then", async () => {
  await jobs([]);
  for (const [o, where] of [[{ company: "https://evil.example" }, "company"], [{ company: "hr@example.com" }, "company"], [{ company: "  " }, "company"], [{ to_stage: "dropped" }, "to_stage"], [{ job_title: "see www.example.com" }, "job_title"]]) {
    const r = await K.submit(U, [letter("Verdant Harbor", "Clerk", o)], clock);
    assert.equal(r.ok, false, JSON.stringify(o));
    assert.ok(r.problems.some((p) => p.where === where), JSON.stringify(r.problems));
  }
  assert.equal((await db.one("select count(*)::int as n from card_updates")).n, 0);
  const said = await K.submit(U, [letter("Verdant Harbor", "Clerk", { source: "ai_chat" })], clock);
  assert.equal(said.ok, false, "what the user said names a job by number");
});

test("handed in from a chat: written under a run id made by the guard's spec, taken back as one from the AI log; a run id from outside is not used", async () => {
  const c = await jobs([["a", "Quillstone", "Data Analyst"]]);
  const G = createGuard({ db: { q: db.q, tx: db.tx }, dir: tmp("letters"), appendOnlyFlag: false, undoVia: { mail_run: (u, arg) => K.undoRun(u, arg) } });
  await G.ready();
  const spec = undoSpecs(db.one)["POST track +"];
  const body = { items: [letter("Quillstone", "Data Analyst"), letter("Verdant Harbor", "Growth Analyst")], [RUN_KEY]: "from-outside" };
  assert.equal(namesNoJob(body), true);
  const undo = await spec(U, body, { cmd: ["track", "submit"], body });
  assert.match(body[RUN_KEY], /^chat-[0-9a-f]{16}$/);
  const b = await G.begin({ actor: "chat_ai", action: "track_submit", subject: "track", tool: "oj" });
  const w = await G.commit(b.runId, b.epoch, () => K.submit(U, body.items, clock, { runId: body[RUN_KEY] }), { ...undo, status: () => "ok" });
  await G.end(b.runId, { status: "ok" });
  assert.deepEqual([w.ok, w.value.auto], [true, 2]);
  assert.match(submitNote(w.value).zh, /标成了已投（#\d+）.*新建了 1 条跟进（#\d+）/);
  assert.equal((await G.undoRun(b.runId)).done, 2);
  assert.deepEqual([(await card(c.a)).applied, (await list()).length], [false, 0]);
  await G.undoCancel(b.runId);
  assert.equal((await list()).length, 2, "a change of mind puts both back");
  assert.equal((await G.verify()).ok, true);
  // an ordinary submit gets no run id, also when one was sent along
  const plain = { items: [{ card: c.a, to_stage: "interview", source: "ai_chat" }], [RUN_KEY]: "from-outside" };
  await spec(U, plain, { cmd: ["track", "submit"], body: plain });
  assert.equal(plain[RUN_KEY], undefined);
});
