// Eleventh QA round: more of the user's own wordings, a link box whose title is only its id (Lever), and the count of "yours to answer" on the apply page,
// which counts a required personal-information question and not an optional voluntary one. Everything here is invented.
import assert from "node:assert/strict";
import test from "node:test";
const F = await import("../src/lib/form.ts");

const known = {
  ...F.knownOf({ visa_status: "f1_opt", needs_sponsor: true, resume_header: { name: "Lin Zhou", email: "lin@example.edu", phone: "617-555-0100", location: "Boston, MA",
    linkedin: "linkedin.com/in/example", website: "lin.example.com" } }, { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: "Yes" }),
  github: "github.com/lin-example", voluntary: {},
};
const row = (label, o = {}) => ({ id: o.id ?? "question_1", label, type: o.options?.length ? "select" : "text", required: o.required ?? true, options: o.options ?? [],
  section: o.section ?? "", description: o.description ?? "" });
const cls = (label, o = {}) => F.withCheck(F.classify([row(label, o)], known, { country: "US", company: "Acme" }))[0];
const filled = (label, o) => { const r = cls(label, o); return r.kind === "profile" ? r.value : ""; };

test("a phone box that says it wants the country code is the user's own phone", () => {
  for (const label of ["Mobile phone (with country code)", "Mobile phone number (with country code)", "Cell phone (with country code)", "Phone number (with country code)"])
    assert.equal(filled(label), "617-555-0100", label);
  assert.equal(filled("Phone number (with country code of your reference)"), "");
});

test("a link box whose title is only its id is read by the id; a title that says whose link it is is not", () => {
  assert.equal(filled("urls[LinkedIn]", { id: "urls[LinkedIn]" }), "linkedin.com/in/example");
  assert.equal(filled("urls[GitHub]", { id: "urls[GitHub]" }), "github.com/lin-example");
  assert.equal(filled("urls[Portfolio]", { id: "urls[Portfolio]" }), "lin.example.com");
  assert.equal(filled("urls[Other]", { id: "urls[Other]" }), "lin.example.com");
  assert.equal(filled("Reference LinkedIn", { id: "urls[LinkedIn]" }), "");
  assert.equal(filled("Reference LinkedIn", { id: "urls[Reference LinkedIn]" }), "");
  assert.equal(filled("Company website", { id: "urls[Other]" }), "");
});

test("'yours to answer' counts every required question the user must answer, and no optional voluntary one", () => {
  const rows = [
    { ...row("Place of birth", { section: "EEO" }), kind: "user", value: "", source: "voluntary" },
    { ...row("Nationality", { section: "EEO" }), kind: "user", value: "", source: "voluntary" },
    { ...row("Gender", { section: "EEO", required: false }), kind: "user", value: "", source: "voluntary" },
    { ...row("Race", { section: "Demographic", required: false }), kind: "user", value: "", source: "voluntary" },
    { ...row("Why us?"), kind: "user", value: "", source: "" },
    { ...row("Phone"), kind: "profile", value: "617-555-0100", source: "phone" },
  ];
  assert.equal(F.mineCount(rows), 3);
  // the real classifier: a required identity question is counted, an optional one is not
  const qs = F.classify([row("Place of birth"), row("Where were you born?", { required: false }), row("Nationality")], known, { country: "US" });
  assert.equal(F.mineCount(qs), 2);
});
