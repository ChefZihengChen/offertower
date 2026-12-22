// Marking a job as applied keeps the months its resume was showing (lib/keep-sent.ts), by every way a job gets marked, so that the
// page and the PDF stay what was handed in. A real database (PGlite) with the real SQL files. Everybody is invented.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

const R = await import("../src/lib/resume.ts");
const T = await import("../src/lib/track-core.ts");
const { keepSentWith } = await import("../src/lib/keep-sent.ts");

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const pg = await PGlite.create({ extensions: { pg_trgm } });
for (const f of ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => `parts/${n}`)])
  await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
const db = { q: async (sql, p = []) => (await pg.query(sql, p)).rows, one: async (sql, p = []) => (await pg.query(sql, p)).rows[0] ?? null };
const U = "00000000-0000-4000-8000-0000000000f4";
await pg.query("insert into auth.users (id, email) values ($1, 'lin.zhou@example.com') on conflict do nothing", [U]);

const ORG = "Lakeview University";
const facts = [{ id: 1, kind: "education", section: ORG, source_turn: null, confirmed: true, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
  content: { org: ORG, role: "M.S. in Statistics", statement: "M.S. in Statistics at Lakeview University", quote: "M.S. in Statistics at Lakeview University", numbers: [], start: "2025-09", end: "2027-05" } }];
const read = async () => ({ facts, who: null });
const K = T.trackWith({ ...db, onApplied: keepSentWith(db, read) });
const before = T.trackWith(db);   // the app as it was: a job marked applied then has nothing kept
const written = { education: [{ school: ORG, degree: "M.S. in Statistics", location: null, start: "2025", end: "2027", details: [], fact_ids: [1] }], experience: [], projects: [], skills: [] };
const day = new Date().toISOString().slice(0, 10), clock = { today: day, tz: "UTC" };

let n = 0;
async function job() {
  const key = `j${++n}`;
  await pg.query(`insert into jobs (job_key, group_key, company, title, url, ats, status, first_seen, jd_text) values ($1, $1, $2, 'Data Analyst', 'https://example.com/' || $1, 'greenhouse', 'open', current_date, 'x')`, [key, `Quillstone ${n}`]);
  const card = (await db.one("insert into cards (user_id, job_key, source, decision, apply_clicked) values ($1, $2, 'search', 'want', now()) returning id::int", [U, key])).id;
  await pg.query("insert into packs (card_id, user_id, mode, resume, updated_at) values ($1, $2, 'agent', $3::jsonb, '2026-12-02T00:00:00Z')", [card, U, JSON.stringify(written)]);
  return { card, company: `Quillstone ${n}` };
}
/** The pack as the page shows it (asKept, told whether the job is applied to). */
async function page(card) {
  const p = await db.one(`select p.resume, p.version, p.updated_at = '2026-12-02T00:00:00Z' as untouched, c.applied_at is not null as sent from packs p join cards c on c.id = p.card_id where p.card_id = $1`, [card]);
  const e = R.asKept(p.resume, facts, null, { sent: p.sent }).education[0];
  return { dates: [e.start, e.end], stored: [p.resume.education[0].start, p.resume.education[0].end], version: p.version, untouched: p.untouched, sent: p.sent };
}
const kept = { dates: ["Sep 2025", "May 2027"], stored: ["Sep 2025", "May 2027"], version: 1, untouched: true, sent: true };
const letter = (company) => ({ company, job_title: "Data Analyst", to_stage: "applied", source: "ai_email", summary: "They received the application.", email_subject: `Thank you for applying to ${company}`, email_date: day, sure: true });

test("every way a job is marked as applied keeps the months that were shown", async () => {
  const ways = {
    "the page's button": (j) => K.markApplied(U, j.card, "user"),
    "the extension's report": (j) => K.markApplied(U, j.card, "extension"),
    "the daily question": (j) => K.askAnswer(U, j.card, true),
    "told in the chat (track submit)": (j) => K.submit(U, [{ card: j.card, to_stage: "applied", source: "ai_chat", summary: "The user said they applied." }], clock),
    "a confirmation email": (j) => K.submit(U, [letter(j.company)], clock, { runId: "r1" }),
    "a taken-back mark with nothing kept (reapply)": (j) => K.reapply(U, j.card),
  };
  for (const [way, mark] of Object.entries(ways)) {
    const j = await job();
    assert.deepEqual((await page(j.card)).dates, kept.dates, `${way}: shown before`);
    await mark(j);
    assert.deepEqual(await page(j.card), kept, way);
  }
});

test("a confirmation email the user places by hand keeps them too", async () => {
  const j = await job();
  const row = await db.one(`insert into card_updates (user_id, to_stage, source, status, email_date, candidates, new_job)
    values ($1, 'applied', 'ai_email', 'proposed', $2::date, array[$3::bigint], $4::jsonb) returning id::int`, [U, day, j.card, JSON.stringify({ company: j.company, title: "Data Analyst" })]);
  assert.equal((await K.confirmUpdate(U, row.id, j.card)).ok, true);
  assert.deepEqual(await page(j.card), kept);
});

test("undo, mark again, \"not applied after all\" and back: the resume stays right and is never counted as changed", async () => {
  const j = await job();
  await K.markApplied(U, j.card, "user");
  await K.undoMark(U, j.card);
  assert.deepEqual(await page(j.card), { ...kept, sent: false });
  await K.markApplied(U, j.card, "user");
  await K.unapply(U, j.card);
  assert.deepEqual((await page(j.card)).dates, kept.dates);
  await K.reapply(U, j.card);
  assert.deepEqual(await page(j.card), kept);
  const stored = (await db.one("select resume from packs where card_id = $1", [j.card])).resume;
  assert.deepEqual(R.issuesNow({ mode: "agent", resume: stored, issues: [], stale: true, at: "2026-12-02T00:00:00Z" }, facts, null), []);
});

test("a job applied to before this change keeps only the year, also through \"not applied after all\" and back", async () => {
  const j = await job();
  await before.markApplied(U, j.card, "user");
  const old = { dates: ["2025", "2027"], stored: ["2025", "2027"], version: 1, untouched: true, sent: true };
  assert.deepEqual(await page(j.card), old);
  assert.deepEqual(await K.markApplied(U, j.card, "extension"), { changed: false });
  assert.deepEqual(await page(j.card), old);
  await K.unapply(U, j.card);
  await K.reapply(U, j.card);
  assert.deepEqual(await page(j.card), old);
});

test("a failure to keep them does not stop the job from being marked", async () => {
  const j = await job();
  const broken = T.trackWith({ ...db, onApplied: keepSentWith(db, async () => { throw new Error("no facts"); }) });
  assert.deepEqual(await broken.markApplied(U, j.card, "user"), { changed: true });
  assert.equal((await page(j.card)).sent, true);
});
