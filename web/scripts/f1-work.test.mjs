// DEC-016: an F-1 student answers "legally authorized to work in the US?" with Yes only after saying their CPT or OPT is approved. "Not yet", "not sure" and
// no answer all leave the question to the user (never a No for them); other statuses are unchanged. Everything here is invented.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
const W = await import("../src/lib/work-auth.ts");
const F = await import("../src/lib/form.ts");
const WD = await import("../src/lib/workday-pack.ts");

const P = { display_name: "Lin Zhou", school: "Lakeview University", degree: "master", needs_sponsor: true };
const H = { name: "Lin Zhou", email: "lin@example.edu", phone: "617-555-0100", location: "Boston, MA" };
const known = (visa, onboarding) => F.knownOf({ visa_status: visa, needs_sponsor: true, resume_header: H, onboarding }, { degree: "", grad: "", salary: "", sponsor: "Yes",
  authorized: W.mayWork(visa, onboarding) ? "Yes" : "" });
const ask = (label, k, o = {}) => {
  const r = F.withCheck(F.classify([{ id: "q", label, type: "select", required: true, options: ["Yes", "No"], section: "", description: "" }], k, { country: "US", company: o.company ?? "Acme" }))[0];
  return r.kind === "profile" ? r.value : "";
};

test("mayWork: F-1 student only when approved; every other status as before", () => {
  assert.equal(W.mayWork("f1_student", {}), false);
  assert.equal(W.mayWork("f1_student", { f1_work: "not_yet" }), false);
  assert.equal(W.mayWork("f1_student", { f1_work: "unsure" }), false);
  assert.equal(W.mayWork("f1_student", { f1_work: "approved" }), true);
  assert.equal(W.mayWork("f1_student", { f1_work: "Yes" }), false, "a value we do not know is no answer");
  assert.equal(W.mayWork("f1_student", null), false);
  for (const v of ["f1_opt", "f1_stem_opt", "h1b", "h4_ead", "green_card", "citizen"]) assert.equal(W.mayWork(v, {}), true, v);
  for (const v of ["other", "", null, undefined, "needs_sponsor"]) assert.equal(W.mayWork(v, { f1_work: "approved" }), false, String(v));
  assert.equal(W.f1WorkMissing("f1_student", {}), true);
  assert.equal(W.f1WorkMissing("f1_student", { f1_work: "unsure" }), false);
  assert.equal(W.f1WorkMissing("f1_opt", {}), false);
});

test("the Workday basic fields follow mayWork", () => {
  const wd = (visa, onb) => WD.workdayProfile(P, H, W.mayWork(visa, onb)).authorized;
  assert.equal(wd("f1_student", {}), "");
  assert.equal(wd("f1_student", { f1_work: "not_yet" }), "");
  assert.equal(wd("f1_student", { f1_work: "approved" }), "Yes");
  for (const v of ["f1_opt", "f1_stem_opt", "h1b", "h4_ead", "green_card", "citizen"]) assert.equal(wd(v, {}), "Yes", v);
  // the route hands the extension the rule's answer, not the status
  const route = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "app", "api", "cards", "[id]", "handoff", "route.ts"), "utf8");
  assert.match(route, /workdayProfile\(p, header, mayWork\(p\.visa_status, p\.onboarding\)\)/);
});

test("the forms: Yes only when approved; the sponsorship answers do not move", () => {
  const q = "Are you legally authorized to work in the United States?";
  const bothQ = "Are you authorized to work in the US and will you not require sponsorship?";
  const sp = "Will you now or in the future require sponsorship?";
  assert.equal(ask(q, known("f1_student", { f1_work: "approved" })), "Yes");
  for (const onb of [{}, { f1_work: "not_yet" }, { f1_work: "unsure" }]) {
    assert.equal(ask(q, known("f1_student", onb)), "", JSON.stringify(onb));
    assert.equal(ask(bothQ, known("f1_student", onb)), "", "needs the authorization too");
    assert.equal(ask(sp, known("f1_student", onb)), "Yes", "sponsorship unchanged");
  }
  assert.equal(ask(q, known("f1_opt", {})), "Yes");
});

test("the question comes back red with the F-1 reason, in both languages, and only for F-1 students", async () => {
  const one = (visa, onb, label = "Are you legally authorized to work in the United States?") => F.classify([{ id: "q", label, type: "select", required: true, options: ["Yes", "No"],
    section: "", description: "" }], known(visa, onb), { country: "US", company: "Acme" })[0];
  for (const onb of [{}, { f1_work: "not_yet" }, { f1_work: "unsure" }]) {
    const r = one("f1_student", onb);
    assert.equal(r.kind, "user");
    assert.equal(r.value, "");
    assert.equal(r.hint?.code, "f1_work");
    const both = one("f1_student", onb, "Are you legally authorized to work in the United States without sponsorship?");
    // read as a sponsorship question (for someone who needs sponsorship the true answer is No whatever the CPT or OPT says): never a Yes
    assert.notEqual(both.value, "Yes");
    assert.equal(both.value, one("f1_student", { f1_work: "approved" }, "Are you legally authorized to work in the United States without sponsorship?").value);
    // a wording the rules do not recognise is never a Yes either (its hint may be "legal")
    const odd = one("f1_student", onb, "Are you authorized to work in the US and do not require sponsorship?");
    assert.equal(odd.kind, "user");
    assert.equal(odd.value, "");
    assert.ok(["legal", "f1_work"].includes(odd.hint?.code), String(odd.hint?.code));
  }
  assert.notEqual(one("f1_student", { f1_work: "approved" }).hint?.code, "f1_work");
  assert.notEqual(one("h1b", {}).hint?.code, "f1_work");
});

test("the extension's pack carries the F-1 question as a legal one (source check)", () => {
  const pack = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "app", "apply", "form-pack.ts"), "utf8");
  assert.match(pack, /y\.hint\.code === "f1_work" \? "legal"/);
});

test("the shared table of legal questions, F-1 student approved and not approved: never the opposite, never a Yes to authorization when not approved", () => {
  const T = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "fixtures", "legal-questions.json"), "utf8"));
  const run = (row, k) => { const r = F.withCheck(F.classify([{ id: "q", label: row.label, type: "select", required: true, options: row.options ?? ["Yes", "No"], section: row.section ?? "",
    description: row.description ?? "" }], k, { country: "US", company: row.company ?? "" }))[0]; return r.kind === "profile" && r.value ? (/^yes/i.test(r.value) ? "Yes" : /^no/i.test(r.value) ? "No" : "?") : ""; };
  let answeredApproved = 0;
  for (const row of T) {
    const yes = run(row, known("f1_student", { f1_work: "approved" })), no = run(row, known("f1_student", { f1_work: "not_yet" })), none = run(row, known("f1_student", {}));
    assert.equal(no, none, row.label);
    const aboutWork = !/sponsor|visa|immigration|petition/i.test(row.label);
    // a sponsorship question is the same either way
    if (!aboutWork && !/authori|eligible|right to work|work (permit|status)|legally/i.test(row.label)) assert.equal(no, yes, row.label);
    // when not approved, the profile never says Yes to "may you work"
    if (aboutWork && /authori|eligible|right to work|legally/i.test(row.label)) assert.notEqual(no, "Yes", row.label);
    // a sponsorship answer of a student who needs sponsorship is never the opposite of what the table says
    if (!aboutWork && yes && row.expect.need_sponsor && !/authori|eligible|right to work|legally/i.test(row.label)) assert.equal(yes, row.expect.need_sponsor, row.label);
    if (yes) answeredApproved++;
  }
  assert.ok(answeredApproved > 50);
});

test("the answer is read-only for the AI and cleared when the status changes (source check)", () => {
  const save = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "lib", "profile-save.ts"), "utf8");
  assert.match(save, /f1_work/);
  assert.match(save, /fromAgent[^\n]*\n?[^\n]*user_only|user_only[^\n]*f1_work|f1_work[\s\S]{0,400}user_only/);
  assert.match(save, /onboarding - 'f1_work'/);
  const route = fs.readFileSync(path.join(import.meta.dirname, "..", "src", "app", "api", "agent", "[...cmd]", "route.ts"), "utf8");
  assert.match(route, /"f1_work" in body/);
});
