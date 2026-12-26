// What the job details say about a match score (lib/score-fit.ts): the words are true for what lib/match.ts scored. Run with `npm test`.
import test from "node:test";
import assert from "node:assert/strict";
import { fixtureJobs, fixtureProfiles } from "./match-fixtures.mjs";
import { loadMatch } from "./match-load.mjs";

const { M, L } = await loadMatch(async () => []);
const { scoreFit } = await import("../src/lib/score-fit.ts");
const TODAY = new Date();
const day = (n) => new Date(TODAY.getTime() - n * 86400000).toISOString().slice(0, 10);
const NO_FB = { companies: new Set(), functions: new Map(), states: new Map(), tooSenior: 0, sponsorUnclear: 0 };
const [A] = fixtureProfiles(TODAY);
const base = { job_key: "j", company: "Fictional Co", title: "Data Analyst", function: "data_analytics", states: ["NY"], workplace: "onsite", skills: ["SQL"], skills_preferred: [], majors: [],
  seniority: "entry", employment_type: "full_time", exp_min: null, sponsor_detail: {}, posted: day(1), first_seen: day(1) };
const fit = (job = {}, profile = {}, fb = NO_FB) => {
  const p = { ...A.profile, target_places: ["NY"], degree: "master", ...profile }, j = { ...base, ...job };
  return scoreFit(M.score(j, p, M.meOf(p, A.facts, TODAY), fb, TODAY, { inDirection: (p.target_roles ?? []).includes(j.function) }).parts, j, p, TODAY);
};

test("place: one the user chose, one they did not, none set, none in the posting", () => {
  assert.equal(fit().parts.place, "strong");
  assert.equal(fit({ states: ["MA"] }).parts.place, "weak");
  assert.equal(fit({ states: ["MA"] }, { target_places: ["anywhere"] }).parts.place, "any");
  assert.equal(fit({ states: ["MA"] }, { target_places: [] }).parts.place, "any");
  assert.equal(fit({ states: [] }).parts.place, "unsaid");
  assert.equal(fit({ states: [], workplace: "remote" }, { target_places: ["remote"] }).parts.place, "strong");
});

test("what the posting or the profile does not say is not called weak", () => {
  assert.equal(fit({ seniority: null }).parts.level, "unsaid");
  assert.equal(fit({ skills: [], skills_preferred: [] }).parts.skills, "unsaid");
  assert.equal(fit().parts.major, "unsaid");
  assert.equal(fit({ function: null }).parts.role, "unsaid");
  assert.equal(fit({}, { target_roles: [] }).parts.role, "any");
  assert.deepEqual([fit().parts.role, fit({ function: "legal_compliance" }).parts.role, fit({ majors: ["Nursing"] }).parts.major], ["strong", "weak", "weak"]);
});

test("skills: all of the listed ones is strong, however few; some is not", () => {
  assert.ok(M.meOf(A.profile, A.facts, TODAY).skills.has("SQL"));
  assert.equal(fit({ skills: ["SQL"] }).parts.skills, "strong");
  assert.equal(fit({ skills: [], skills_preferred: ["SQL"] }).parts.skills, "strong");
  assert.equal(fit({ skills: ["SQL", "COBOL", "Fortran", "Ada"] }).parts.skills, "partial");
  assert.equal(fit({ skills: ["COBOL"] }).parts.skills, "weak");
});

test("level: the kind of job the user does not look for is weak; one that asks for years is never strong", () => {
  const grad = { seeking: "full_time", grad_date: day(60) }, intern = { seeking: "internship", grad_date: day(-500) };
  assert.equal(fit({}, grad).parts.level, "strong");
  assert.equal(fit({ exp_min: 5 }, grad).parts.level, "partial");
  assert.equal(fit({ seniority: "internship", title: "Data Analyst Intern", employment_type: "internship" }, grad).parts.level, "weak");
  assert.equal(fit({ seniority: "internship", title: "Data Analyst Intern", employment_type: "internship" }, intern).parts.level, "strong");
  assert.equal(fit({}, intern).parts.level, "weak");
});

test("why a score is lower: only what is true of this job and this user", () => {
  const marks = { ...NO_FB, functions: new Map([["data_analytics", 30]]) };
  assert.deepEqual(fit().lower, []);
  assert.deepEqual(fit({ posted: day(9) }).lower, [], "a week or two is not worth a sentence");
  assert.deepEqual(fit({ posted: day(45) }).lower, ["old"]);
  assert.deepEqual(fit({ source: "stapply", posted: null }).lower, ["undated"]);
  assert.deepEqual(fit({ ugrad_only: true }).lower, ["ugrad"]);
  assert.deepEqual(fit({ ugrad_only: true }, {}, marks).lower, ["ugrad", "marks"]);
  assert.deepEqual(fit({ ugrad_only: true }, { degree: "bachelor" }, marks).lower, ["marks"], "an undergraduate loses nothing for a posting for undergraduates");
});

test("every fixture job gets a word for every part, and no points", () => {
  for (const u of fixtureProfiles(TODAY)) for (const j of fixtureJobs(TODAY)) {
    const s = scoreFit(M.score(j, u.profile, M.meOf(u.profile, u.facts, TODAY), NO_FB, TODAY).parts, j, u.profile, TODAY);
    assert.deepEqual(Object.keys(s.parts), ["role", "skills", "level", "place", "major"]);
    assert.doesNotMatch(JSON.stringify(s), /\d/);
    assert.equal(s.parts.level === "unsaid", L.levelOf(j) === "unclear");
  }
});
