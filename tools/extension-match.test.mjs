// The extension's strict matcher for degree, school and major lists (extension/fill.js: match, bestKind). The rule under
// test: an option is chosen only when exactly one fits; none or several fit means no choice (the Workday filler then
// leaves the field empty and marks it). Option lists are made up and mimic how companies spell things differently.
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";

const J = createRequire(import.meta.url)(path.join(import.meta.dirname, "..", "extension", "fill.js"));
const pick = (kind, want, options) => { const r = J.match(kind, want, options); return r.status === "match" ? options[r.index] : r.status; };

const DEGREES_PLAIN = ["High School Diploma or GED", "Associate's Degree", "Bachelor's Degree", "Master's Degree", "Doctorate (Ph.D.)"];
const DEGREES_KINDS = ["Associate of Arts", "B.A.", "B.S.", "Bachelor of Engineering", "M.S.", "M.A.", "MBA", "Ph.D."];
const DEGREES_SPELLED = ["Bachelor of Arts", "Bachelor of Science", "Master of Science", "Master of Arts"];

test("degree: exact and spelling variants reach the one level option", () => {
  assert.equal(pick("degree", "Master's Degree", DEGREES_PLAIN), "Master's Degree");
  for (const w of ["Bachelor's", "Bachelors", "BS", "B.S.", "BSc", "Bachelor of Science", "BA", "B.A."]) {
    assert.equal(pick("degree", w, DEGREES_PLAIN), "Bachelor's Degree", w);
  }
  for (const w of ["MS", "M.S.", "MSc", "MEng", "MBA", "MA", "Masters"]) assert.equal(pick("degree", w, DEGREES_PLAIN), "Master's Degree", w);
  for (const w of ["PhD", "Ph.D.", "Doctorate"]) assert.equal(pick("degree", w, DEGREES_PLAIN), "Doctorate (Ph.D.)", w);
  assert.equal(pick("degree", "Associate", DEGREES_PLAIN), "Associate's Degree");
  assert.equal(pick("degree", "High School", DEGREES_PLAIN), "High School Diploma or GED");
});

test("degree: when the list tells Science from Arts and the user said which, that one; the other kind is never taken", () => {
  assert.equal(pick("degree", "Bachelor of Science", DEGREES_KINDS), "B.S.");
  assert.equal(pick("degree", "BS", DEGREES_SPELLED), "Bachelor of Science");
  assert.equal(pick("degree", "B.A.", DEGREES_SPELLED), "Bachelor of Arts");
  assert.equal(pick("degree", "MS", DEGREES_SPELLED), "Master of Science");
  assert.equal(pick("degree", "Master of Arts", DEGREES_KINDS), "M.A.");
  // only an Arts bachelor on offer, the user has a Science one: not taken
  assert.equal(pick("degree", "BS", ["Associate's Degree", "Bachelor of Arts", "Master's Degree"]), "none");
});

test("degree: several fit or none fit means no choice", () => {
  assert.equal(pick("degree", "Bachelor's", DEGREES_SPELLED), "ambiguous", "a bare Bachelor's with both kinds offered");
  assert.equal(pick("degree", "Bachelor's", ["Bachelor's Degree (4 years)", "Bachelor's Degree (5 years)"]), "ambiguous");
  assert.equal(pick("degree", "PhD", DEGREES_SPELLED), "none");
  assert.equal(pick("degree", "Professional certificate", DEGREES_PLAIN), "none");
  assert.equal(pick("degree", "", DEGREES_PLAIN), "none");
  assert.equal(pick("degree", "Bachelor's", []), "none");
  assert.equal(pick("degree", "Bachelor's", ["Bachelor's or Master's"]), "none", "an option naming two levels is not one level");
});

const SCHOOLS = ["Lakeview University", "Saint Clair College", "Northfield State University", "Massachusetts Institute of Technology",
  "University of California, Berkeley", "University of California, Los Angeles", "New York University", "Carnegie Mellon University",
  "Georgia Institute of Technology", "University of Texas at Austin", "University of Illinois at Urbana-Champaign"];

test("school: exact match ignores case, punctuation, St/Saint, & and a leading The", () => {
  assert.equal(pick("school", "lakeview university", SCHOOLS), "Lakeview University");
  assert.equal(pick("school", "St. Clair College", SCHOOLS), "Saint Clair College");
  assert.equal(pick("school", "St Clair College", SCHOOLS), "Saint Clair College");
  assert.equal(pick("school", "The Lakeview University", SCHOOLS), "Lakeview University");
  assert.equal(pick("school", "Lakeview University", ["The Lakeview University", "Other College"]), "The Lakeview University");
  assert.equal(pick("school", "Fairmont A&M", ["Fairmont A and M", "Other"]), "Fairmont A and M");
  assert.equal(pick("school", "Lakeview Univ.", SCHOOLS), "Lakeview University");
});

test("school: well-known abbreviations", () => {
  assert.equal(pick("school", "MIT", SCHOOLS), "Massachusetts Institute of Technology");
  assert.equal(pick("school", "UCLA", SCHOOLS), "University of California, Los Angeles");
  assert.equal(pick("school", "UC Berkeley", SCHOOLS), "University of California, Berkeley");
  assert.equal(pick("school", "NYU", SCHOOLS), "New York University");
  assert.equal(pick("school", "CMU", SCHOOLS), "Carnegie Mellon University");
  assert.equal(pick("school", "UIUC", SCHOOLS), "University of Illinois at Urbana-Champaign");
  assert.equal(pick("school", "UT Austin", SCHOOLS), "University of Texas at Austin");
  assert.equal(pick("school", "Georgia Tech", SCHOOLS), "Georgia Institute of Technology");
  assert.equal(pick("school", "Massachusetts Institute of Technology", ["MIT", "Other"]), "MIT", "the list may be the short one");
});

test("school: an abbreviation with two schools behind it is chosen only when exactly one is listed", () => {
  const both = ["University of Southern California", "University of South Carolina", "Lakeview University"];
  assert.equal(pick("school", "USC", both), "ambiguous");
  assert.equal(pick("school", "USC", ["University of Southern California", "Lakeview University"]), "University of Southern California");
  assert.equal(pick("school", "USC", ["University of South Carolina", "Lakeview University"]), "University of South Carolina");
  assert.equal(pick("school", "USC", ["Lakeview University"]), "none");
});

test("school: no guessing from a similar name; University of X is not X University", () => {
  assert.equal(pick("school", "Lakeview", SCHOOLS), "none");
  assert.equal(pick("school", "University of Washington", ["Washington University", "Lakeview University"]), "none");
  assert.equal(pick("school", "Lakeview University", ["Lakeview University", "Lakeview University"]), "ambiguous");
  assert.equal(pick("school", "Somewhere Else College", SCHOOLS), "none");
});

const MAJORS = ["Computer Sciences", "Electrical Engineering", "Mechanical Engineering", "Statistics", "Economics", "Information Systems", "Business Administration"];

test("major: abbreviations and plural spellings", () => {
  assert.equal(pick("major", "Computer Science", MAJORS), "Computer Sciences");
  assert.equal(pick("major", "CS", MAJORS), "Computer Sciences");
  assert.equal(pick("major", "EE", MAJORS), "Electrical Engineering");
  assert.equal(pick("major", "ME", MAJORS), "Mechanical Engineering");
  assert.equal(pick("major", "Stats", MAJORS), "Statistics");
  assert.equal(pick("major", "Econ", MAJORS), "Economics");
  assert.equal(pick("major", "IS", ["Information Systems", "Biology"]), "Information Systems");
  assert.equal(pick("major", "ECE", ["Electrical & Computer Engineering", "Biology"]), "Electrical & Computer Engineering");
  assert.equal(pick("major", "Computer Sciences", ["Computer Science", "Biology"]), "Computer Science");
});

test("major: ambiguous or unknown leaves no choice", () => {
  assert.equal(pick("major", "CE", ["Civil Engineering", "Computer Engineering"]), "ambiguous");
  assert.equal(pick("major", "CE", ["Civil Engineering", "Biology"]), "Civil Engineering");
  assert.equal(pick("major", "IS", ["Information Systems", "Information Science"]), "ambiguous");
  assert.equal(pick("major", "Computer Science", ["Computer Science (BS)", "Computer Science (BA)"]), "none", "not the same words: no guess");
  assert.equal(pick("major", "Underwater Basket Weaving", MAJORS), "none");
  assert.equal(pick("major", "Economics", ["Economics", "Economics"]), "ambiguous");
});

test("bestKind returns the element or null, and an unknown kind chooses nothing", () => {
  const items = [{ t: "Bachelor's Degree" }, { t: "Master's Degree" }];
  assert.equal(J.bestKind("degree", items, "B.S.", (x) => x.t), items[0]);
  assert.equal(J.bestKind("degree", items, "PhD", (x) => x.t), null);
  assert.equal(J.match("nonsense", "x", ["x"]).status, "none");
});
