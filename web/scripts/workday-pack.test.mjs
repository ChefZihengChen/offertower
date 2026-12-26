// lib/workday-pack.ts: what the apply page hands the extension for a Workday job (experimental). Only the user's own
// data; the two work-authorization answers only from what the profile says; the key the extension will look for.
import test from "node:test";
import assert from "node:assert/strict";
import { isWorkdayKey, workdayProfile, workdayUrl } from "../src/lib/workday-pack.ts";
import { freeToWork, MAY_WORK, mayWork } from "../src/lib/work-auth.ts";

const P = { display_name: null, school: "Lakeview University", degree: "master", visa_status: "f1_student", needs_sponsor: true };
// the route passes the one rule's answer in (DEC-016): an F-1 student counts only when the user said the CPT or OPT is approved
const wd = (p, h) => workdayProfile(p, h, mayWork(p.visa_status, { f1_work: "approved" }), freeToWork(p.visa_status));
const H = { name: "Alex Q Sample", email: "alex@example.com", phone: "555-123-4567", location: "Seattle, WA" };

test("the basic fields come from the profile and the resume header", () => {
  assert.deepEqual(wd(P, H), {
    first: "Alex", last: "Q Sample", email: "alex@example.com", phone: "555-123-4567", address1: "", city: "Seattle", postal: "",
    school: "Lakeview University", degree: "Master's Degree", authorized: "Yes", sponsor: "Yes", free: false, status: "f1_student" });
  // whether the status is free to work, and the status word itself (for "Do you have a green card?" and lists of statuses), nothing more about it
  assert.equal(wd({ ...P, visa_status: "citizen" }, H).free, true);
  assert.equal(wd({ ...P, visa_status: "green_card" }, H).free, true);
  for (const v of ["f1_student", "f1_opt", "h1b", "other", null]) assert.equal(wd({ ...P, visa_status: v }, H).free, false, String(v));
  for (const v of ["citizen", "green_card", "f1_student", "f1_opt", "f1_stem_opt", "h1b", "h4_ead"]) assert.equal(wd({ ...P, visa_status: v }, H).status, v);
  // "other", none, or a word that is not one of the seven: no status at all
  for (const v of ["other", null, "", "f1_student; drop table"]) assert.equal(wd({ ...P, visa_status: v }, H).status, "", String(v));
});

test("authorization and sponsorship carry only what the profile says", () => {
  // on F-1 the forms always say sponsorship is needed; the other statuses say what the user answered
  for (const v of ["f1_student", "f1_opt", "f1_stem_opt"]) for (const n of [true, false, null]) assert.equal(wd({ ...P, visa_status: v, needs_sponsor: n }, H).sponsor, "Yes", `${v}/${n}`);
  for (const v of ["h1b", "h4_ead", "green_card", "citizen", "other", null]) for (const [n, a] of [[true, "Yes"], [false, "No"], [null, ""]])
    assert.equal(wd({ ...P, visa_status: v, needs_sponsor: n }, H).sponsor, a, `${v}/${n}`);
  assert.equal(wd({ ...P, visa_status: null }, H).authorized, "");
  assert.equal(wd({ ...P, visa_status: "other" }, H).authorized, "");
  for (const v of MAY_WORK) assert.equal(wd({ ...P, visa_status: v }, H).authorized, "Yes", v);
  assert.equal(wd({ ...P, degree: "other" }, {}).degree, "");
  assert.equal(wd({ ...P, display_name: "Alex" }, {}).last, "");
});

test("Workday job keys: the pipeline's form, and the key the extension reads from the page address", () => {
  const key = "workday:quillhaven/wd5/QuillhavenCareers:Data-Analyst_R1001";   // pipeline/boards.py, as in pipeline/test_run.py
  assert.ok(isWorkdayKey(key));
  // extension/workday.js keyOf on .../QuillhavenCareers/job/US-WA-Seattle/Data-Analyst_R1001/apply (extension-workday.test.mjs)
  assert.equal(key.toLowerCase(), "workday:quillhaven/wd5/quillhavencareers:data-analyst_r1001");
  for (const k of ["greenhouse:acme:1", "workday:acme:1", "workday:acme/wd5:1", null, ""]) assert.equal(isWorkdayKey(k), false, String(k));
});

test("only a Workday address is handed over as the place to apply", () => {
  const ok = "https://quillhaven.wd5.myworkdayjobs.com/QuillhavenCareers/job/US-WA-Seattle/Data-Analyst_R1001";
  assert.equal(workdayUrl(ok), ok);
  for (const u of ["http://quillhaven.wd5.myworkdayjobs.com/x", "https://evil.example/https://a.wd5.myworkdayjobs.com/", "https://a.wd5.myworkdayjobs.com.evil.example/",
    "javascript:alert(1)", null, ""]) assert.equal(workdayUrl(u), null, String(u));
});
