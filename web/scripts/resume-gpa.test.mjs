// Resumes leave the GPA out unless the user turned it on (lib/resume.ts withoutGpa, gpaShown, asKept, monthsKept; settings, profile-save).
// Sent resumes stay what was handed in, honours told in the same sentence stay, and forms that ask for the GPA still get it.
// Everybody here is invented.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

const R = await import("../src/lib/resume.ts");
const { eduOf } = await import("../src/lib/form.ts");
const T = await import("../src/lib/track-core.ts");
const { keepSentWith } = await import("../src/lib/keep-sent.ts");
const WEB = path.join(import.meta.dirname, "..");

test("withoutGpa: the GPA and its joining word go, an honour or a rank in the same words stays, anything else is untouched", () => {
  for (const [said, left] of [
    ["GPA: 3.8/4.0", ""], ["3.8/4.0 GPA", ""], ["3.92 GPA", ""], ["Major GPA: 3.9", ""], ["Cumulative GPA 3.85", ""], ["G.P.A. 3.5", ""],
    ["GPA 3.9/4.0, Dean's List", "Dean's List"],
    ["Dean's List (GPA 3.9)", "Dean's List"],
    ["Cumulative GPA 3.85; Dean's List all semesters", "Dean's List all semesters"],
    ["Honors: Dean's List; GPA 3.7 out of 4.0", "Honors: Dean's List"],
    ["Overall GPA of 3.5/4.0 | Scholarship recipient", "Scholarship recipient"],
    ["Graduated with a 3.9 GPA and summa cum laude", "Graduated summa cum laude"],
    ["GPA 3.8 (top 5%)", "top 5%"],
    ["B.S. in Computer Science, GPA 3.8", "B.S. in Computer Science"],
    ["绩点 3.6/4.0", ""], ["GPA：3.6/4.0，专业前 5%", "专业前 5%"], ["均分 88/100, 一等奖学金", "一等奖学金"],
    // no GPA: as it was
    ["Relevant coursework: Statistics, Machine Learning", "Relevant coursework: Statistics, Machine Learning"],
    ["Dean's List, 2024", "Dean's List, 2024"],
    ["Coursework: GPA Analysis Methods 101", "Coursework: GPA Analysis Methods 101"],
    ["Teaching assistant for STAT 3.01", "Teaching assistant for STAT 3.01"],
  ]) assert.equal(R.withoutGpa(said), left, said);
});

const ORG = "Lakeview University";
const fact = (id, statement, extra = {}) => ({ id, kind: "education", section: ORG, source_turn: null, confirmed: true, created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z",
  content: { org: ORG, role: "M.S. in Statistics", statement, quote: statement, numbers: [], start: "2025-09", end: "2027-05", ...extra } });
const facts = [
  fact(1, "M.S. in Statistics at Lakeview University"),
  fact(2, "GPA 3.9/4.0, Dean's List", { role: "GPA" }),
  fact(3, "Relevant coursework: Bayesian Statistics, Survey Sampling", { role: "Coursework" }),
];
const written = { education: [{ school: ORG, degree: "M.S. in Statistics", location: null, start: "Sep 2025", end: "May 2027",
  details: ["GPA: 3.9/4.0", "Dean's List (GPA 3.9)", "Relevant coursework: Bayesian Statistics, Survey Sampling"], fact_ids: [1, 2, 3] }], experience: [], projects: [], skills: [] };
const off = { onboarding: {} }, on = { onboarding: { resume_gpa: true } };

test("asKept: no GPA by default, the GPA when the user wants it, and a sent resume as it was handed in", () => {
  assert.equal(R.gpaShown(null), false);
  assert.equal(R.gpaShown(off), false);
  assert.equal(R.gpaShown({ onboarding: { resume_gpa: "yes" } }), false, "only true turns it on");
  assert.equal(R.gpaShown(on), true);
  const hidden = R.asKept(written, facts, off).education[0];
  assert.deepEqual(hidden.details, ["Dean's List", "Relevant coursework: Bayesian Statistics, Survey Sampling"]);
  assert.deepEqual(R.asKept(written, facts, null).education[0].details, hidden.details, "no profile: off");
  assert.deepEqual(R.asKept(written, facts, on).education[0].details, written.education[0].details);
  assert.deepEqual(R.asKept(written, facts, off, { sent: true }).education[0].details, written.education[0].details, "sent: unchanged");
  // what is stored is never changed by showing it
  assert.equal(written.education[0].details.length, 3);
  // nothing else of the resume moves
  const r2 = { ...written, experience: [{ org: "Harbor Analytics", title: "Intern", location: null, start: "May 2025", end: "Aug 2025", fact_ids: [9], bullets: [{ heading: "x", text: "Raised the team's GPA of tickets closed", fact_ids: [9] }] }] };
  assert.deepEqual(R.asKept(r2, facts, off).experience, r2.experience, "only the education entries are looked at");
});

test("the resume the app writes without AI, and the check: the GPA left out passes the check, the honour stays cited", () => {
  const plain = R.plainResume(facts);
  assert.ok(plain.education[0].details.some((d) => /GPA/.test(d)), "written with it (the writer still may)");
  const shown = R.asKept(plain, facts, off);
  assert.ok(shown.education[0].details.every((d) => !/GPA|3\.9/.test(d)));
  assert.ok(shown.education[0].details.includes("Dean's List"));
  assert.deepEqual(R.check(shown, facts).filter((i) => i.where?.startsWith("education")), [], "nothing to fix after it is taken out");
});

test("marking a job applied writes what was shown (no GPA) into its resume; the switch turned on later does not change it", async () => {
  const kept = R.monthsKept(written, facts, off);
  assert.deepEqual(kept.education[0].details, ["Dean's List", "Relevant coursework: Bayesian Statistics, Survey Sampling"]);
  assert.equal(R.monthsKept(written, facts, on), written, "with the GPA wanted and the months there: nothing to write");
  // on a real database: the user had it off, applied, then turned it on
  const SQL = path.join(WEB, "..", "db");
  const pg = await PGlite.create({ extensions: { pg_trgm } });
  for (const f of ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => `parts/${n}`)])
    await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
  const db = { q: async (sql, p = []) => (await pg.query(sql, p)).rows, one: async (sql, p = []) => (await pg.query(sql, p)).rows[0] ?? null };
  const U = "00000000-0000-4000-8000-0000000000f7";
  await pg.query("insert into auth.users (id, email) values ($1, 'x@localhost')", [U]);
  let who = off;
  const K = T.trackWith({ ...db, onApplied: keepSentWith(db, async () => ({ facts, who })) });
  const card = (await db.one("insert into cards (user_id, custom, source, decision) values ($1, '{\"company\":\"Quillstone\",\"title\":\"Analyst\"}'::jsonb, 'custom', 'want') returning id::int", [U])).id;
  await pg.query("insert into packs (card_id, user_id, mode, resume) values ($1, $2, 'agent', $3::jsonb)", [card, U, JSON.stringify(written)]);
  await K.markApplied(U, card, "user");
  const stored = (await db.one("select resume from packs where card_id = $1", [card])).resume;
  assert.deepEqual(stored.education[0].details, ["Dean's List", "Relevant coursework: Bayesian Statistics, Survey Sampling"]);
  who = on;
  assert.deepEqual(R.asKept(stored, facts, who, { sent: true }).education[0].details, stored.education[0].details, "what was sent stays without it");
});

test("a form that asks for the GPA still gets it, whatever the switch says", () => {
  assert.equal(eduOf(facts.filter((f) => f.id !== 2).concat([fact(1, "M.S. in Statistics at Lakeview University, GPA 3.9/4.0")]).slice(-1)).gpa, "3.9/4.0");
});

test("the switch: in Settings under How resumes are written, saved at once, off by default; the profile takes only yes or no", () => {
  const page = fs.readFileSync(path.join(WEB, "src/app/settings/page.tsx"), "utf8");
  assert.match(page, /<Section \{\.\.\.at\("resume-style"\)\}[\s\S]{0,300}<ResumeGpa locale=\{locale\} initial=\{gpaShown\(p\)\} \/>/);
  const save = fs.readFileSync(path.join(WEB, "src/lib/profile-save.ts"), "utf8");
  assert.match(save, /if \("resume_gpa" in b\) \{\n\s+if \(typeof b\.resume_gpa !== "boolean"\) return bad\("bad_resume_gpa"\);\n\s+onb\.resume_gpa = b\.resume_gpa;/);
  const ui = fs.readFileSync(path.join(WEB, "src/app/settings/ResumeGpa.tsx"), "utf8");
  assert.match(ui, /send\("\/api\/profile", \{ resume_gpa: next \}\)/);
  assert.match(ui, /默认不写/);
});
