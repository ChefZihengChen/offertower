// Following the jobs the user applied to (docs/specs/投递跟进.md): the upgrade of an existing database, stage changes and
// undo, the AI's suggestions (checked, kept for the user to confirm, never confirmed by the AI), the reminders, the number
// on the navigation, the daily "did you apply?" question, and that no email text is kept (DEC-007). The real database
// (PGlite) with the real SQL files and lib/track-core.ts. Everyone and everything here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import * as T from "../src/lib/track-core.ts";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const parts = fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort();
const read = (f) => fs.readFileSync(path.join(SQL, f), "utf8");
const pg = await PGlite.create({ extensions: { pg_trgm } });
const db = { q: async (sql, p = []) => (await pg.query(sql, p)).rows, one: async (sql, p = []) => (await pg.query(sql, p)).rows[0] ?? null };
const K = T.trackWith(db);

const U = "00000000-0000-4000-8000-0000000000a1";
const OTHER = "00000000-0000-4000-8000-0000000000a2";
const TZ = "America/New_York";
const day = (offset = 0) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const clock = () => ({ today: day(0), tz: "UTC" });

test("an existing database is upgraded: old applied jobs count as 'applied', and it can run again", async () => {
  const all = ["local_auth.sql", "schema.sql", ...parts.map((n) => path.join("parts", n))];
  for (const f of all.filter((n) => !n.includes("90_track"))) await pg.exec(read(f));
  // a database from before this feature: take the new columns and table away again, then put an applied job in it
  await pg.exec(`drop table if exists card_updates; alter table cards drop column if exists stage, drop column if exists stage_at, drop column if exists note,
    drop column if exists next_step, drop column if exists due_on, drop column if exists snooze_until, drop column if exists ask_dismissed_at`);
  await pg.query("insert into auth.users (id, email) values ($1, 'a@demo.local'), ($2, 'b@demo.local') on conflict do nothing", [U, OTHER]);
  await pg.query(`insert into jobs (job_key, group_key, company, title, url, ats, status, first_seen, jd_text)
    values ('old', 'old', 'Lumenfield Analytics', 'Data Analyst', 'https://example.com/old', 'greenhouse', 'open', current_date, 'x')`);
  await pg.query("insert into cards (user_id, job_key, source, decision, applied_at) values ($1, 'old', 'search', 'want', now() - interval '3 days')", [U]);
  for (let i = 0; i < 2; i++) for (const f of all) await pg.exec(read(f));   // twice: safe to run again
  const c = await db.one("select stage, stage_at is not null as at from cards where user_id = $1", [U]);
  assert.deepEqual(c, { stage: "applied", at: true });
  assert.equal((await db.q("select 1 from information_schema.tables where table_name = 'card_updates'")).length, 1);
});

async function reset() {
  await pg.exec("delete from card_updates; delete from events; delete from cards; delete from jobs;");
  const jobs = [["j1", "Lumenfield Analytics", "Data Analyst"], ["j2", "Quillstone Software", "Product Analyst"], ["j3", "Quillstone Software", "Associate PM"], ["j4", "Harborpoint Health", "Operations Analyst"]];
  for (const [k, co, ti] of jobs) await pg.query(`insert into jobs (job_key, group_key, company, title, url, ats, status, first_seen, jd_text)
    values ($1, $1, $2, $3, 'https://example.com/' || $1, 'greenhouse', 'open', current_date, 'x')`, [k, co, ti]);
  const ids = {};
  for (const [k] of jobs) ids[k] = (await db.one("insert into cards (user_id, job_key, source, decision) values ($1, $2, 'search', 'want') returning id::int", [U, k])).id;
  return ids;
}
const applyAt = (id, daysAgo) => pg.query("update cards set applied_at = now() - ($2 || ' days')::interval, stage = 'applied', stage_at = now() - ($2 || ' days')::interval where id = $1", [id, String(daysAgo)]);
const stageOf = async (id) => (await db.one("select stage from cards where id = $1", [id])).stage;

test("changing the stage is recorded and can be undone; undo refuses once the job moved on", async () => {
  const c = await reset();
  assert.equal(await K.setStage(U, c.j1, "interview"), null, "a job not applied to has no stage");
  await K.markApplied(U, c.j1, "user");
  assert.equal(await stageOf(c.j1), "applied");
  const a = await K.setStage(U, c.j1, "assessment");
  assert.equal(a.changed, true);
  assert.equal((await K.setStage(U, c.j1, "assessment")).changed, false, "same stage: nothing recorded");
  await K.setStage(U, c.j1, "interview");
  assert.deepEqual(await K.undoUpdate(U, a.id), { ok: false, code: "moved_on" });
  assert.deepEqual(await K.undoLast(U, c.j1), { ok: true });
  assert.equal(await stageOf(c.j1), "assessment");
  assert.deepEqual(await K.undoLast(U, c.j1), { ok: true });
  assert.equal(await stageOf(c.j1), "applied");
  assert.deepEqual(await K.undoLast(U, c.j1), { ok: false, code: "nothing" }, "the first record (applied) is taken back with unapply, not undo");
  const h = await K.history(U, c.j1);
  assert.deepEqual(h.map((x) => [x.to_stage, x.undone, x.source]), [["applied", false, "user"], ["assessment", true, "user"], ["interview", true, "user"]]);
  // somebody else's job
  assert.equal(await K.setStage(OTHER, c.j1, "offer"), null);
});

test("note, next step and date are the user's own words; bad input is refused; snooze; unapply", async () => {
  const c = await reset();
  await K.markApplied(U, c.j1, "user");
  assert.equal(await K.editCard(U, c.j1, { note: "HR is Alex", next_step: "Do the test", due_on: "2026-12-22" }), true);
  assert.deepEqual(await db.one("select note, next_step, due_on::text from cards where id = $1", [c.j1]), { note: "HR is Alex", next_step: "Do the test", due_on: "2026-12-22" });
  assert.deepEqual(await K.editCard(U, c.j1, { due_on: "22/12" }), { problem: "due_on" });
  assert.deepEqual(await K.editCard(U, c.j1, { note: "x".repeat(2001) }), { problem: "note_too_long" });
  await K.editCard(U, c.j1, { due_on: "", note: null });
  assert.deepEqual(await db.one("select note, due_on from cards where id = $1", [c.j1]), { note: null, due_on: null });
  assert.equal(await K.editCard(OTHER, c.j1, { note: "no" }), false);
  assert.equal(await K.snooze(U, c.j1, { today: "2026-12-14", tz: "UTC" }), "2026-12-28");
  assert.equal(await K.unapply(U, c.j1), true);
  assert.deepEqual(await db.one("select applied_at, stage, snooze_until from cards where id = $1", [c.j1]), { applied_at: null, stage: null, snooze_until: null });
});

test("reminders: 14 quiet days unless snoozed, dates within 7 days or past; the list shows same-company counts", async () => {
  const c = await reset();
  for (const [id, d] of [[c.j1, 20], [c.j2, 20], [c.j3, 3], [c.j4, 3]]) await applyAt(id, d);
  await K.setStage(U, c.j4, "interview");
  await K.editCard(U, c.j4, { due_on: day(2) });
  await K.snooze(U, c.j2, clock());
  let list = await K.appliedList(U, clock());
  const by = (id) => list.find((i) => i.id === id);
  assert.equal(by(c.j1).reminder.kind, "quiet");
  assert.equal(by(c.j2).reminder, null, "snoozed");
  assert.equal(by(c.j3).reminder, null);
  assert.deepEqual(by(c.j4).reminder, { kind: "due_soon", days: 2 });
  assert.deepEqual([by(c.j2).same_company, by(c.j3).same_company, by(c.j1).same_company], [2, 2, 1]);
  assert.equal(list[0].id, c.j4, "dates first, then the quiet ones");
  await K.editCard(U, c.j4, { due_on: day(-1) });
  assert.deepEqual((await K.appliedList(U, clock())).find((i) => i.id === c.j4).reminder, { kind: "due_past", days: 1 });
  await K.editCard(U, c.j4, { due_on: day(30) });
  assert.equal((await K.appliedList(U, clock())).find((i) => i.id === c.j4).reminder, null);
  assert.deepEqual(K.countsOf(await K.appliedList(U, clock())), { all: 4, active: 4, remind: 1, applied: 3, assessment: 0, interview: 1, offer: 0, rejected: 0, dropped: 0 });
  // the reminder rule alone
  assert.equal(T.reminderOf({ stage: "rejected", quietDays: 99, snoozeUntil: null, dueIn: 1 }, "2026-12-14"), null);
  assert.equal(T.reminderOf({ stage: "applied", quietDays: 14, snoozeUntil: "2026-12-14", dueIn: null }, "2026-12-14").kind, "quiet", "the snooze day itself is over");
});

const good = (c, o = {}) => ({ card: c, to_stage: "interview", source: "ai_email", summary: "They invite you to a phone interview.", email_subject: "Interview invitation", email_date: day(-1), ...o });

test("DEC-013: an email that names one job changes it at once (with a mark when unsure); the same email is never taken twice, even after undo", async () => {
  const c = await reset();
  for (const id of [c.j1, c.j2, c.j3]) await K.markApplied(U, id, "user");
  await db.q("update cards set applied_at = now() - interval '10 days'");   // (an email older than the application is asked about: see the test at the end)
  const r = await K.submit(U, [good(c.j1, { due_on: day(5) }), good(c.j2, { to_stage: "rejected", summary: "They decided not to go on.", sure: false })], clock());
  assert.deepEqual({ ok: r.ok, proposed: r.proposed, recorded: r.recorded, auto: r.auto, autoCards: r.autoCards }, { ok: true, proposed: 0, recorded: 0, auto: 2, autoCards: [c.j1, c.j2] });
  assert.deepEqual(await db.one("select stage, due_on::text from cards where id = $1", [c.j1]), { stage: "interview", due_on: day(5) });
  assert.equal(await stageOf(c.j2), "rejected");
  assert.deepEqual(await db.q("select card_id::int as card, status, auto, unsure from card_updates where source = 'ai_email' order by id"),
    [{ card: c.j1, status: "confirmed", auto: true, unsure: false }, { card: c.j2, status: "confirmed", auto: true, unsure: true }]);
  assert.equal(await K.navCount(U), 1, "only the close date counts; nothing waits");
  // what the page shows: the change the email made, for seven days
  const item = (await K.appliedList(U, clock())).find((i) => i.id === c.j2);
  assert.deepEqual([item.mail_change.from, item.mail_change.to, item.mail_change.subject, item.mail_change.unsure], ["applied", "rejected", "Interview invitation", true]);
  // the same email again is not taken twice; one that says what the job already is is dropped
  const again = await K.submit(U, [good(c.j1, { due_on: day(5) }), good(c.j3, { to_stage: "applied" })], clock());
  assert.deepEqual(again.skipped.map((s) => s.reason), ["duplicate", "same_stage"]);
  // undo: the job is as it was, the change does not go back to waiting, and that email is never taken again
  const h = (await K.history(U, c.j1)).at(-1);
  assert.deepEqual(await K.undoUpdate(U, h.id), { ok: true });
  assert.deepEqual(await db.one("select stage, due_on from cards where id = $1", [c.j1]), { stage: "applied", due_on: null });
  assert.deepEqual(await db.one("select status, undone_at is not null as undone from card_updates where id = $1", [h.id]), { status: "confirmed", undone: true });
  assert.equal((await K.proposals(U)).length, 0);
  assert.equal((await K.appliedList(U, clock())).find((i) => i.id === c.j1).mail_change, null);
  assert.deepEqual((await K.submit(U, [good(c.j1, { due_on: day(5) })], clock())).skipped.map((s) => s.reason), ["duplicate"]);
  assert.equal(await stageOf(c.j1), "applied");
  // the user changes the stage afterwards: the mark goes away
  await K.setStage(U, c.j2, "dropped");
  assert.equal((await K.appliedList(U, clock())).find((i) => i.id === c.j2).mail_change, null);
});

test("DEC-013: a change that moves a job backwards, or over what the user set after the email's day, waits for the user", async () => {
  const c = await reset();
  for (const id of [c.j1, c.j2, c.j3]) await K.markApplied(U, id, "user");
  // out of "rejected" and back from "offer": backwards
  await K.setStage(U, c.j1, "rejected");
  await K.setStage(U, c.j3, "offer");
  const r = await K.submit(U, [good(c.j1), good(c.j3, { to_stage: "assessment", email_subject: "A test" })], clock());
  assert.deepEqual([r.proposed, r.auto], [2, 0]);
  assert.equal(await stageOf(c.j1), "rejected");
  assert.equal(await K.navCount(U), 2);
  const p = (await K.proposals(U)).find((x) => x.card.id === c.j1);
  assert.deepEqual([p.source, p.to_stage, p.card.stage, p.regress, p.user_changed], ["ai_email", "interview", "rejected", true, true], "the user set 'rejected' today, after the email's day");
  assert.equal(await K.dismissUpdate(OTHER, p.id), false, "another user cannot answer it");
  // the user says yes: it is changed, and can be undone (and does not wait again)
  assert.deepEqual(await K.confirmUpdate(U, p.id), { ok: true, changed: true, card: c.j1 });
  assert.equal(await stageOf(c.j1), "interview");
  assert.deepEqual(await K.undoUpdate(U, p.id), { ok: true, reopened: true });
  assert.equal(await stageOf(c.j1), "rejected");
  assert.equal((await K.proposals(U)).length, 2, "the question waits again (the user's own answer, taken back)");
  // "no": nothing changes; the same email does not come back; undo of the "no" brings the question back
  const q = (await K.proposals(U)).find((x) => x.card.id === c.j3);
  assert.equal(await K.dismissUpdate(U, q.id), true);
  assert.equal(await stageOf(c.j3), "offer");
  assert.equal((await K.proposals(U)).length, 1, "only the reopened question of the first job is left");
  assert.deepEqual((await K.submit(U, [good(c.j3, { to_stage: "assessment", email_subject: "A test" })], clock())).skipped.map((s) => s.reason), ["duplicate"]);
  assert.deepEqual(await K.undoUpdate(U, q.id), { ok: true, reopened: true });
  assert.equal((await K.proposals(U)).length, 2);
  // answering a question that was already answered (another tab): refused with its own reason, nothing changes twice
  assert.deepEqual(await K.confirmUpdate(U, p.id), { ok: false, code: "already_done" });
  const dead = await db.one("select id::int from card_updates where status = 'dismissed' or undone_at is not null order by id limit 1");
  assert.equal(await K.dismissUpdate(U, dead.id), "already_done");
  assert.equal(await K.dismissUpdate(U, 999999), false, "no such question");
  assert.equal((await K.proposals(U)).length, 2);
  // the user set the stage themselves after the day of the email: the email does not overwrite it (an older email, an older day)
  await K.setStage(U, c.j2, "assessment");
  const old = await K.submit(U, [good(c.j2, { to_stage: "offer", email_date: day(-3), email_subject: "Old news" })], clock());
  assert.deepEqual([old.proposed, old.auto], [1, 0]);
  assert.equal(await stageOf(c.j2), "assessment");
  assert.equal((await K.proposals(U)).find((x) => x.card.id === c.j2).user_changed, true);
  // the job moves to the stage some other way: the suggestion disappears by itself
  await K.setStage(U, c.j2, "offer");
  assert.equal((await K.proposals(U)).filter((x) => x.card.id === c.j2).length, 0);
});

test("DEC-013: the same stage with a new date sets the date (and can be undone); the same stage without one changes nothing", async () => {
  const c = await reset();
  await K.markApplied(U, c.j1, "user");
  await db.q("update cards set applied_at = now() - interval '10 days'");
  await K.setStage(U, c.j1, "assessment");
  await K.editCard(U, c.j1, { next_step: "Do the test" });
  const r = await K.submit(U, [good(c.j1, { to_stage: "assessment", due_on: day(4), email_subject: "Reminder: your test" })], clock());
  assert.deepEqual([r.auto, r.proposed], [1, 0]);
  assert.deepEqual(await db.one("select stage, due_on::text, next_step from cards where id = $1", [c.j1]), { stage: "assessment", due_on: day(4), next_step: "Do the test" });
  assert.equal((await K.submit(U, [good(c.j1, { to_stage: "assessment", email_subject: "Another reminder" })], clock())).skipped[0].reason, "same_stage");
  assert.equal((await K.submit(U, [good(c.j1, { to_stage: "assessment", due_on: day(4), email_subject: "Third" })], clock())).skipped[0].reason, "same_stage", "the same date again");
  const h = (await K.history(U, c.j1)).at(-1);
  assert.deepEqual(await K.undoUpdate(U, h.id), { ok: true });
  assert.deepEqual(await db.one("select stage, due_on, next_step from cards where id = $1", [c.j1]), { stage: "assessment", due_on: null, next_step: "Do the test" });
});

test("an unsure suggestion lists the candidates and needs the user to pick one of them", async () => {
  const c = await reset();
  await K.markApplied(U, c.j2, "user");
  await K.markApplied(U, c.j3, "user");
  await K.markApplied(U, c.j4, "user");
  const r = await K.submit(U, [{ candidates: [c.j2, c.j3], to_stage: "assessment", source: "ai_email", summary: "An online assessment from Quillstone.", email_subject: "Assessment", email_date: day(-2) }], clock());
  assert.equal(r.proposed, 1);
  const p = (await K.proposals(U))[0];
  assert.equal(p.card, null);
  assert.deepEqual(p.candidates.map((x) => x.id).sort(), [c.j2, c.j3].sort());
  assert.deepEqual(await K.confirmUpdate(U, p.id), { ok: false, code: "pick_card" });
  assert.deepEqual(await K.confirmUpdate(U, p.id, c.j4), { ok: false, code: "pick_card" }, "a job that is not a candidate");
  assert.deepEqual(await K.confirmUpdate(U, p.id, c.j3), { ok: true, changed: true, card: c.j3 });
  assert.equal(await stageOf(c.j3), "assessment");
  assert.equal(await stageOf(c.j2), "applied");
});

test("a job the user dropped is never a candidate of an unsure suggestion", async () => {
  const c = await reset();
  for (const id of [c.j2, c.j3, c.j4]) await K.markApplied(U, id, "user");
  await K.setStage(U, c.j3, "dropped");
  const item = (cands) => ({ candidates: cands, to_stage: "assessment", source: "ai_email", summary: "An online assessment.", email_subject: "Assessment", email_date: day(-1) });
  const r = await K.submit(U, [item([c.j2, c.j3])], clock());
  assert.deepEqual([r.ok, r.problems[0].where], [false, "candidates"]);
  assert.equal((await K.submit(U, [item([c.j2, c.j4])], clock())).proposed, 1);
  // dropped after it was suggested: the page's list no longer offers it, and it cannot be picked
  await K.setStage(U, c.j4, "dropped");
  const p = (await K.proposals(U))[0];
  assert.deepEqual(p.candidates.map((x) => x.id), [c.j2]);
  assert.deepEqual(await K.confirmUpdate(U, p.id, c.j4), { ok: false, code: "pick_card" });
  assert.equal((await K.confirmUpdate(U, p.id, c.j2)).ok, true);
});

test("what the user says in the chat is recorded at once and can be undone; the AI has no way to confirm", async () => {
  const c = await reset();
  await K.markApplied(U, c.j1, "user");
  const r = await K.submit(U, [{ card: c.j1, to_stage: "offer", source: "ai_chat", summary: "The user said they got an offer." }], clock());
  assert.deepEqual([r.proposed, r.recorded], [0, 1]);
  assert.equal(await stageOf(c.j1), "offer");
  assert.equal((await K.proposals(U)).length, 0);
  const h = (await K.history(U, c.j1)).at(-1);
  assert.deepEqual([h.source, h.status], ["ai_chat", "confirmed"]);
  assert.deepEqual(await K.undoLast(U, c.j1), { ok: true });
  assert.equal(await stageOf(c.j1), "applied");
  // the exported surface has no function that confirms for the AI; an email that cannot tell which job is stored as 'proposed' (DEC-013: one that names a job is made at once)
  await K.markApplied(U, c.j2, "user");
  await K.submit(U, [{ candidates: [c.j1, c.j2], to_stage: "assessment", source: "ai_email", summary: "A test.", email_subject: "Test", email_date: day(-1) }], clock());
  assert.deepEqual(await db.q("select status, source from card_updates where source = 'ai_email'"), [{ status: "proposed", source: "ai_email" }]);
  // the user said it in the chat but gave no job: refused
  const noJob = await K.submit(U, [{ candidates: [c.j1, c.j2], to_stage: "offer", source: "ai_chat" }], clock());
  assert.equal(noJob.ok, false);
});

test("a bad item refuses the whole hand-in and keeps nothing; the reasons come in English and Chinese", async () => {
  const c = await reset();
  await K.markApplied(U, c.j1, "user");
  const bads = [
    [{ ...good(c.j1), to_stage: "hired" }, "to_stage"],
    [{ ...good(c.j1), card: c.j2 }, "card"],                        // not applied to
    [{ ...good(c.j1), card: 999999 }, "card"],
    [{ ...good(c.j1), source: "user" }, "source"],
    [{ ...good(c.j1), summary: "" }, "summary"],                     // an email suggestion needs it
    [{ ...good(c.j1), summary: "y".repeat(301) }, "summary"],
    [{ ...good(c.j1), email_subject: "z".repeat(201) }, "email_subject"],
    [{ ...good(c.j1), email_date: day(2) }, "email_date"],           // in the future
    [{ ...good(c.j1), email_date: "yesterday" }, "email_date"],
    [{ ...good(c.j1), summary: "Mail from recruiter@example.com: you are invited" }, "summary"],   // a sender address
    [{ ...good(c.j1), email_subject: "Re: reach me at hr@example.com" }, "email_subject"],
  ];
  for (const [item, where] of bads) {
    const r = await K.submit(U, [good(c.j1, { to_stage: "assessment" }), item], clock());
    assert.equal(r.ok, false, JSON.stringify(item));
    assert.deepEqual([r.problems[0].index, r.problems[0].where], [1, where], JSON.stringify(item));
    assert.ok(r.problems[0].problem && r.problems[0].zh);
  }
  assert.equal((await db.q("select 1 from card_updates where status = 'proposed'")).length, 0, "one bad item: nothing kept");
  assert.equal((await K.submit(U, [], clock())).ok, false);
  assert.equal((await K.submit(U, { card: c.j1 }, clock())).ok, false);
});

test("no email text is kept: the columns are short and the check refuses long text", async () => {
  const c = await reset();
  await K.markApplied(U, c.j1, "user");
  await assert.rejects(() => pg.query("insert into card_updates (card_id, user_id, to_stage, source, summary) values ($1, $2, 'offer', 'ai_email', $3)", [c.j1, U, "x".repeat(301)]));
  await assert.rejects(() => pg.query("insert into card_updates (card_id, user_id, to_stage, source, email_subject) values ($1, $2, 'offer', 'ai_email', $3)", [c.j1, U, "x".repeat(201)]));
  const cols = (await db.q("select column_name from information_schema.columns where table_name = 'card_updates'")).map((r) => r.column_name);
  for (const bad of ["body", "email_body", "content", "text", "sender", "from_address", "email_from", "token", "access_token", "refresh_token", "password"]) assert.ok(!cols.includes(bad), bad);
});

test("the daily question: jobs opened before today, once a day, a 'no' stays until the next click, a 'yes' is dated the click day", async () => {
  const c = await reset();
  const click = (id, daysAgo) => pg.query("update cards set apply_clicked = now() - ($2 || ' days')::interval where id = $1", [id, String(daysAgo)]);
  await click(c.j1, 1); await click(c.j2, 2); await click(c.j3, 20);   // too old to ask about
  await pg.query("update cards set apply_clicked = now() where id = $1", [c.j4]);   // opened today: not yet
  let a = await K.askToday(U, clock());
  assert.deepEqual(a.cards.map((x) => x.id).sort(), [c.j1, c.j2].sort());
  assert.equal(a.closed, false);
  // "yes" for j1: dated the day the apply page was opened, one record kept
  const clicked = (await db.one("select apply_clicked::text as t from cards where id = $1", [c.j1])).t;
  await K.askAnswer(U, c.j1, true);
  assert.deepEqual(await db.one("select (applied_at = apply_clicked) as same, stage from cards where id = $1", [c.j1]), { same: true, stage: "applied" });
  assert.ok(clicked);
  assert.deepEqual((await K.history(U, c.j1)).map((h) => h.source), ["daily_ask"]);
  // "no" for j2: not asked again, not tomorrow either, until the user clicks "apply" again
  await K.askAnswer(U, c.j2, false);
  assert.equal((await K.askToday(U, clock())).cards.length, 0);
  const tomorrow = { today: day(1), tz: "UTC" };
  assert.equal((await K.askToday(U, tomorrow)).cards.length, 1, "j4, opened yesterday by then");
  await pg.query("update cards set apply_clicked = now() - interval '1 day', ask_dismissed_at = null where id = $1", [c.j2]);   // what a new click does (api/cards)
  assert.ok((await K.askToday(U, clock())).cards.some((x) => x.id === c.j2));
  // asked once a day: closing (or "none of them") ends it for today, and the day after it asks about what is left
  await K.askClose(U, clock());
  await K.askClose(U, clock());
  assert.deepEqual(await K.askToday(U, clock()), { day: clock().today, closed: true, cards: [], more: 0 });
  assert.equal((await db.q("select 1 from events where kind = 'track_ask_close'")).length, 1);
  assert.equal((await K.askToday(U, tomorrow)).closed, false);
  await K.askNone(U, tomorrow);
  assert.equal((await K.askToday(U, { today: day(2), tz: "UTC" })).cards.length, 0, "'none' means none are asked again");
  assert.equal((await K.askToday(U, tomorrow)).closed, true);
  // a "no" can be taken back
  await K.askUndoNo(U, c.j2);
  assert.ok((await K.askToday(U, { today: day(2), tz: "UTC" })).cards.some((x) => x.id === c.j2));
});

test("the daily question counts the day in the user's own time zone, and shows five at most", async () => {
  const c = await reset();
  await pg.query("update cards set apply_clicked = '2026-12-14 03:00:00+00' where id = $1", [c.j1]);   // 22:00 on 12/13 in New York
  // on 12/14 in New York it was opened "yesterday": asked; in UTC it was opened today: not asked
  assert.equal((await K.askToday(U, { today: "2026-12-14", tz: TZ })).cards[0]?.clicked_on, "2026-12-13");
  assert.equal((await K.askToday(U, { today: "2026-12-14", tz: "UTC" })).cards.length, 0);
  for (let i = 0; i < 6; i++) {
    const id = (await db.one("insert into cards (user_id, source, decision, custom, apply_clicked) values ($1, 'paste', 'want', $2::jsonb, now() - interval '2 days') returning id::int", [U, JSON.stringify({ company: `Red Maple ${i}`, title: "Clerk" })])).id;
    assert.ok(id);
  }
  const a = await K.askToday(U, clock());
  assert.deepEqual([a.cards.length, a.more], [5, a.more]);
  assert.ok(a.more >= 1);
});

test("the extension and the daily question record 'applied' once; the AI's list has what it needs to match an email", async () => {
  const c = await reset();
  assert.deepEqual(await K.markApplied(U, c.j1, "extension"), { changed: true });
  assert.deepEqual(await K.markApplied(U, c.j1, "extension"), { changed: false });
  assert.equal(await K.markApplied(OTHER, c.j1, "extension"), null, "not this user's job");
  assert.deepEqual((await db.q("select source, to_stage from card_updates")), [{ source: "extension", to_stage: "applied" }]);
  const [row] = await K.appliedForAi(U);
  assert.deepEqual(Object.keys(row).sort(), ["application_id", "applied_on", "ats", "card", "company", "due_on", "stage", "title"]);
  assert.deepEqual([row.card, row.company, row.ats, row.stage], [c.j1, "Lumenfield Analytics", "greenhouse", "applied"]);
});

test("the navigation number is one query and counts confirmations and close dates, not the quiet ones", async () => {
  const c = await reset();
  await applyAt(c.j1, 30);                                    // quiet for 30 days: not counted
  assert.equal(await K.navCount(U), 0);
  await K.setStage(U, c.j1, "assessment");
  await K.editCard(U, c.j1, { due_on: day(6) });
  assert.equal(await K.navCount(U), 1);
  await K.editCard(U, c.j1, { due_on: day(8) });
  assert.equal(await K.navCount(U), 0);
  assert.equal(await K.navCount(OTHER), 0);
});

test("DEC-007: no links or email addresses in a hand-in; an email suggestion needs its subject and date", async () => {
  const c = await reset();
  await K.markApplied(U, c.j1, "user");
  const bads = [
    [{ summary: "Apply at https://example.com/x" }, "summary"],
    [{ summary: "See www.example.com" }, "summary"],
    [{ summary: "Details on careers.example.com/job/12" }, "summary"],
    [{ summary: "Write to someone@example.com" }, "summary"],
    [{ email_subject: "Visit https://example.com" }, "email_subject"],
    [{ email_subject: undefined }, "email_subject"],
    [{ email_date: undefined }, "email_date"],
  ];
  for (const [patch, where] of bads) {
    const r = await K.submit(U, [good(c.j1, patch)], clock());
    assert.equal(r.ok, false, JSON.stringify(patch));
    assert.equal(r.problems[0].where, where, JSON.stringify(patch));
    assert.ok(r.problems[0].zh && r.problems[0].problem);
  }
  assert.match((await K.submit(U, [good(c.j1, { summary: "Go to https://example.com" })], clock())).problems[0].zh, /不要放链接/);
  // dates, times, money, numbers and ordinary words are fine (Zane, 2026-12-14: no phone check)
  const fine = await K.submit(U, [good(c.j1, { summary: "Phone screen on 2026-12-20 at 10:00, pay $120,000, Node.js and Ph.D. welcome, e.g. Python." })], clock());
  assert.equal(fine.ok, true);
  for (const s of ["Req 20261214 moved on", "Call 415-555-0123 to book"])
    assert.equal((await K.submit(U, [good(c.j1, { summary: s, email_subject: "Job ID: 4012345" })], clock())).ok, true, s);
});

test("a state change clears the old next step; a date stays only if the new state brings one", async () => {
  const c = await reset();
  await K.markApplied(U, c.j1, "user");
  await K.editCard(U, c.j1, { next_step: "Send the portfolio", due_on: day(5) });
  await K.setStage(U, c.j1, "assessment");
  assert.deepEqual(await db.one("select next_step, due_on::text from cards where id = $1", [c.j1]), { next_step: null, due_on: null });
  await K.editCard(U, c.j1, { next_step: "Practice SQL" });
  await K.setStage(U, c.j1, "interview", { dueOn: day(3) });
  assert.deepEqual(await db.one("select next_step, due_on::text from cards where id = $1", [c.j1]), { next_step: null, due_on: day(3) });
  // the same through "yes" on a suggestion
  await K.editCard(U, c.j1, { next_step: "Prepare questions" });
  await K.submit(U, [good(c.j1, { to_stage: "offer" })], clock());
  const [p] = await K.proposals(U);
  await K.confirmUpdate(U, p.id);
  assert.deepEqual(await db.one("select next_step, due_on::text from cards where id = $1", [c.j1]), { next_step: null, due_on: null });
});

test("the AI can say a job was applied to when the user opened its apply page; not for a job the user never opened or wanted", async () => {
  const c = await reset();
  await pg.query("update cards set apply_clicked = now() - interval '2 days' where id in ($1, $2)", [c.j1, c.j2]);
  await pg.query("update cards set decision = 'skip' where id = $1", [c.j2]);
  await pg.query("update cards set decision = 'pending' where id = $1", [c.j3]);
  const ctx = { today: day(0), tz: "UTC" };
  const list = await K.openedNotApplied(U, ctx);
  assert.deepEqual(list.map((x) => Object.keys(x).sort()), [["card", "company", "opened_on", "title"], ]);
  assert.deepEqual([list[0].card, list[0].opened_on], [c.j1, day(-2)]);
  // j3 (pending, never opened) is refused; j2 (skipped) is not in the list
  assert.equal((await K.submit(U, [{ card: c.j3, to_stage: "applied", source: "ai_chat" }], ctx)).ok, false);
  assert.equal((await K.submit(U, [{ card: 999999, to_stage: "applied", source: "ai_chat" }], ctx)).ok, false);
  assert.equal((await K.submit(U, [{ card: c.j1, to_stage: "applied", source: "ai_email", summary: "x", email_subject: "x", email_date: day(-1) }], ctx)).ok, false, "an email cannot do it");
  const r = await K.submit(U, [{ card: c.j1, to_stage: "applied", source: "ai_chat", summary: "The user said they applied." }], ctx);
  assert.deepEqual([r.ok, r.recorded], [true, 1]);
  assert.deepEqual(await db.one("select (applied_at = apply_clicked) as same, stage from cards where id = $1", [c.j1]), { same: true, stage: "applied" });
  assert.deepEqual((await K.history(U, c.j1)).map((h) => h.source), ["ai_chat"]);
  assert.equal((await K.openedNotApplied(U, ctx)).length, 0);
  // saying it twice is "same stage", not a second record
  const again = await K.submit(U, [{ card: c.j1, to_stage: "applied", source: "ai_chat" }], ctx);
  assert.deepEqual([again.recorded, again.skipped.map((s) => s.reason)], [0, ["same_stage"]]);
});

test("today's applied count is by the user's day: a 'yes' to the daily question is dated earlier and does not add to today", async () => {
  const c = await reset();
  await pg.query("update cards set decision = 'want', prep = 'ready' where user_id = $1", [U]);
  await pg.query("update cards set apply_clicked = now() - interval '1 day' where id = $1", [c.j1]);
  const ny = { today: day(0), tz: TZ };
  const before = await K.appliedToday(U, ny);
  await K.askAnswer(U, c.j1, true);
  assert.equal(await K.appliedToday(U, ny), before, "dated yesterday: not counted today");
  await K.markApplied(U, c.j2, "extension");
  await K.markApplied(U, c.j3, "user");
  assert.equal(await K.appliedToday(U, ny), before + 2, "the extension and the tick count today");
  // the day is the user's: a job applied to at 02:00 UTC is "today" in UTC but, in New York, the evening before
  await pg.query("update cards set applied_at = date_trunc('day', now() at time zone 'UTC') at time zone 'UTC' + interval '2 hours' where id = $1", [c.j4]);
  const dayOf = async (z) => (await db.one("select (applied_at at time zone $1)::date = (now() at time zone $1)::date as s from cards where id = $2", [z, c.j4])).s;
  const others = await K.appliedToday(U, { today: day(0), tz: "Pacific/Kiritimati" });   // far from both: only used to see the count moves with the zone
  assert.ok(others >= 0);
  const withJ4 = (z) => K.appliedToday(U, { today: day(0), tz: z });
  await pg.query("update cards set decision = 'skip' where id = $1", [c.j4]);   // take j4 out to get the base
  const baseNy = await withJ4(TZ), baseUtc = await withJ4("UTC");
  await pg.query("update cards set decision = 'want' where id = $1", [c.j4]);
  assert.equal(await withJ4(TZ) - baseNy, (await dayOf(TZ)) ? 1 : 0);
  assert.equal(await withJ4("UTC") - baseUtc, (await dayOf("UTC")) ? 1 : 0);
});

test("unapply also forgets the click on apply; the navigation number ignores unsure suggestions whose candidates are all dropped", async () => {
  const c = await reset();
  await pg.query("update cards set apply_clicked = now() - interval '1 day' where id = $1", [c.j1]);
  await K.markApplied(U, c.j1, "user");
  assert.equal(await K.unapply(U, c.j1), true);
  assert.deepEqual(await db.one("select apply_clicked, applied_at from cards where id = $1", [c.j1]), { apply_clicked: null, applied_at: null });
  await K.markApplied(U, c.j2, "user"); await K.markApplied(U, c.j3, "user");
  await K.submit(U, [{ candidates: [c.j2, c.j3], to_stage: "interview", source: "ai_email", summary: "An interview invitation.", email_subject: "Interview", email_date: day(-1) }], clock());
  assert.equal(await K.navCount(U), 1);
  await K.setStage(U, c.j2, "dropped");
  assert.equal(await K.navCount(U), 1, "one candidate is still open");
  await K.setStage(U, c.j3, "dropped");
  assert.equal(await K.navCount(U), 0);
  assert.equal((await K.proposals(U)).length, 0);
});

test("undo puts back the next step and the date the job had before the change", async () => {
  const c = await reset();
  await K.markApplied(U, c.j1, "user");
  await db.q("update cards set applied_at = now() - interval '10 days'");
  await K.editCard(U, c.j1, { next_step: "Do the test", due_on: "2026-12-22" });
  const r = await K.setStage(U, c.j1, "interview");
  assert.deepEqual(await db.one("select next_step, due_on from cards where id = $1", [c.j1]), { next_step: null, due_on: null }, "the change cleared them");
  assert.deepEqual(await K.undoUpdate(U, r.id), { ok: true });
  assert.deepEqual(await db.one("select stage, next_step, due_on::text from cards where id = $1", [c.j1]), { stage: "applied", next_step: "Do the test", due_on: "2026-12-22" });
  // an email change that brought its own date (made at once), then taken back
  await K.submit(U, [good(c.j1, { due_on: "2026-12-30" })], clock());
  const p = (await K.history(U, c.j1)).at(-1);
  assert.equal((await db.one("select due_on::text from cards where id = $1", [c.j1])).due_on, "2026-12-30");
  assert.deepEqual(await K.undoUpdate(U, p.id), { ok: true });
  assert.deepEqual(await db.one("select next_step, due_on::text from cards where id = $1", [c.j1]), { next_step: "Do the test", due_on: "2026-12-22" });
});

test("'I did not apply' keeps the waiting suggestions; taking it back restores the day, stage and dates", async () => {
  const c = await reset();
  await applyAt(c.j1, 5);
  await K.setStage(U, c.j1, "assessment");
  await K.editCard(U, c.j1, { due_on: "2026-12-22" });
  await K.snooze(U, c.j1, clock());
  await pg.query("update cards set apply_clicked = now() - interval '6 days' where id = $1", [c.j1]);
  const before = await db.one("select applied_at::text, apply_clicked::text, stage, stage_at::text, due_on::text, snooze_until::text from cards where id = $1", [c.j1]);
  await K.submit(U, [good(c.j1, { to_stage: "interview" })], clock());
  assert.equal((await K.proposals(U)).length, 1);
  assert.equal(await K.unapply(U, c.j1), true);
  assert.equal((await db.one("select count(*)::int as n from card_updates where card_id = $1 and status = 'proposed'", [c.j1])).n, 1, "the suggestion is kept");
  assert.equal((await K.proposals(U)).length, 0, "hidden while the job is not applied");
  assert.equal(await K.navCount(U), 0);
  assert.deepEqual(await K.reapply(U, c.j1), { changed: true });
  assert.deepEqual(await db.one("select applied_at::text, apply_clicked::text, stage, stage_at::text, due_on::text, snooze_until::text from cards where id = $1", [c.j1]), before, "not 'applied, today'");
  assert.equal((await K.proposals(U)).length, 1, "the suggestion is back");
  assert.equal(await K.navCount(U) >= 1, true);
  // nothing kept (never unapplied): marked applied now, as before
  assert.deepEqual(await K.reapply(U, c.j1), { changed: false });
  await K.unapply(U, c.j2); // not applied: nothing happens
  assert.deepEqual(await K.reapply(U, c.j2), { changed: true });
  assert.equal(await stageOf(c.j2), "applied");
});

test("what the user says in the chat marks the job applied and reports it, so its tailor task can be closed", async () => {
  const c = await reset();
  await pg.query("update cards set apply_clicked = now() - interval '1 day' where id = $1", [c.j1]);
  const r = await K.submit(U, [{ card: c.j1, to_stage: "applied", source: "ai_chat", summary: "The user said they applied." }], clock());
  assert.deepEqual([r.ok, r.recorded, r.applied], [true, 1, [c.j1]]);
  const again = await K.submit(U, [{ card: c.j1, to_stage: "applied", source: "ai_chat", summary: "The user said they applied." }], clock());
  assert.deepEqual(again.applied, []);
});

test("every way of marking a job applied closes its tailor task", () => {
  const src = (f) => fs.readFileSync(path.join(import.meta.dirname, "..", "src", f), "utf8");
  assert.match(src("app/api/ext/applied/route.ts"), /markApplied[\s\S]*closeTailorTask/);
  assert.match(src("app/api/track/cards/[id]/route.ts"), /case "reapply"[\s\S]*closeTailorTask/);
  assert.match(src("lib/agent.ts"), /r\.applied[^\n]*closeTailorTask|closeTailorTask[^\n]*\n[^\n]*r\.applied/);
});

test("taking back a 'yes' of the daily question keeps the click and asks again; only while it is the latest change and from that question", async () => {
  const c = await reset();
  await pg.query("update cards set apply_clicked = now() - interval '2 days' where id = $1", [c.j1]);
  const clicked = (await db.one("select apply_clicked::text as a from cards where id = $1", [c.j1])).a;
  assert.deepEqual(await K.askAnswer(U, c.j1, true), { changed: true });
  assert.equal(await K.askUndoYes(U, c.j1), true);
  assert.deepEqual(await db.one("select applied_at, stage, stage_at, ask_dismissed_at, apply_clicked::text as a from cards where id = $1", [c.j1]), { applied_at: null, stage: null, stage_at: null, ask_dismissed_at: null, a: clicked });
  assert.equal((await db.one("select count(*)::int as n from card_updates where card_id = $1", [c.j1])).n, 0, "the record of that answer is gone");
  assert.ok((await K.askToday(U, clock())).cards.some((x) => x.id === c.j1), "asked again");
  // answering yes again is dated the same click day, not today
  await K.askAnswer(U, c.j1, true);
  assert.equal((await db.one("select applied_at::text as a from cards where id = $1", [c.j1])).a, clicked);
  // after another change it is refused
  await K.setStage(U, c.j1, "assessment");
  assert.equal(await K.askUndoYes(U, c.j1), false);
  assert.equal(await stageOf(c.j1), "assessment");
  // an applied job from the page's tick (not the daily question), a job not applied, and another user's job are refused
  await K.markApplied(U, c.j2, "user");
  assert.equal(await K.askUndoYes(U, c.j2), false);
  assert.equal(await K.askUndoYes(U, c.j3), false);
  await K.askAnswer(U, c.j4, true);
  assert.equal(await K.askUndoYes(OTHER, c.j4), false);
});
