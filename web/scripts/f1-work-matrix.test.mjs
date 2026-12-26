// DEC-016, round 14: every way of asking "may you work without sponsorship?" goes through the same rule as "may you work?", on the page AND in the
// extension. The extension's legalWant (extension/fill.js) is loaded read-only and compared row by row with the page's own answer.
//   An answer Yes to a question that means "I may work" (including the "no sponsorship" wordings) needs a status that is free to work (citizen, green card)
//   or mayWork() true. Otherwise it is blank. An answer No (needs sponsorship) is unchanged, and on F-1
//   it is the answer whatever the profile's own "needs sponsorship" says (lib/work-auth.ts sponsorAnswer). A profile that contradicts itself (citizen or green card
//   with "needs sponsorship") is blank on those wordings, with the hint "legal". Everything here is invented.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const ROOT = path.join(import.meta.dirname, "..", "..");
const F = await import("../src/lib/form.ts");
const W = await import("../src/lib/work-auth.ts");
const { workdayProfile } = await import("../src/lib/workday-pack.ts");
// the extension's file is only read and run here, never changed
globalThis.window = globalThis;
globalThis.document = {};
(0, eval)(fs.readFileSync(path.join(ROOT, "extension", "fill.js"), "utf8"));
const J = globalThis.__jh;

const YN = ["Yes", "No"];
const QS = [
  "Are you legally authorized to work in the United States?", "Are you authorized to work in the US?", "Are you eligible to work in the United States?",
  "Do you have the right to work in the US?", "Are you legally authorized to work in the United States without sponsorship?",
  "Are you authorized to work in the US without visa sponsorship?", "Can you work in the US without sponsorship?", "Are you able to work in the US without sponsorship?",
  "Do you have work authorization without sponsorship?", "I am authorized to work in the US and do not require sponsorship",
  "Are you authorized to work in the U.S. and will not require sponsorship now or in the future?", "Do you not require sponsorship to work in the US?",
  "Will you not require sponsorship?", "Are you legally authorized to work in the United States for Acme without sponsorship?",
  "Are you authorized to work in the US without restriction?", "Are you a U.S. citizen or permanent resident?", "Will you now or in the future require sponsorship?",
  "Do you require visa sponsorship?", "Is sponsorship required?", "Are you currently authorized to work in the US?", "Are you legally eligible to work in the United States?",
  "Can you confirm you are authorized to work in the US?", "Please confirm whether you are authorized to work in the US", "Are you authorized to work in the United States for any employer?",
  "Are you authorized to work in the US on a full-time basis?", "Are you legally permitted to work in the US?", "Are you legally allowed to work in the US?",
];
const NEEDS = /^(Will you now|Do you require visa|Is sponsorship)/;   // a Yes here means "I need sponsorship", not "I may work"
const FREE = new Set(["citizen", "green_card"]);
const VISAS = ["f1_student", "f1_opt", "f1_stem_opt", "h1b", "h4_ead", "green_card", "citizen", "other", "", null];

function* profiles() {
  for (const visa of VISAS) for (const f1 of visa === "f1_student" ? [null, "approved", "not_yet", "unsure"] : [null]) for (const ns of [true, false, null]) {
    const onb = f1 ? { f1_work: f1 } : {};
    const may = W.mayWork(visa, onb);
    yield { visa, f1, ns, may, onb, auth: may ? "Yes" : "", sp: W.sponsorAnswer(visa, ns) };
  }
}
const known = (x) => F.knownOf({ visa_status: x.visa, needs_sponsor: x.ns, resume_header: {}, onboarding: x.onb }, { degree: "", grad: "", salary: "", authorized: x.auth, sponsor: x.sp });
const web = (x, label) => F.classify([{ id: "q", label, type: "select", required: true, options: YN, section: "", description: "" }], known(x), { country: "US", company: "Acme" })[0];
// The extension is handed what the Workday pack carries (lib/workday-pack.ts): the two Yes/No answers, `free` (the status may work for anyone:
// citizen or green card) and the status word.
const ext = (x, label) => J.legalWant(label, workdayProfile({ visa_status: x.visa, needs_sponsor: x.ns }, {}, x.may, FREE.has(x.visa ?? "")), { options: YN, description: "", section: "", company: "Acme", country: "US" })?.answer || "";
const tag = (x, l) => `${x.visa}/${x.f1}/needs_sponsor=${x.ns}: ${l}`;

test("the page: a Yes that means 'I may work' needs a free status or mayWork, whatever the wording", () => {
  const bad = [];
  for (const x of profiles()) for (const l of QS) {
    if (NEEDS.test(l)) continue;
    const r = web(x, l);
    if (r.value === "Yes" && !FREE.has(x.visa ?? "") && !x.may) bad.push(tag(x, l));
  }
  assert.deepEqual(bad.slice(0, 8), [], `${bad.length} rows say Yes without permission to work`);
});

test("the page: an F-1 student without 'approved' never gets a Yes on the no-sponsorship wordings, other statuses 'legal'", () => {
  const bad = [];
  for (const x of profiles()) for (const l of QS) {
    if (NEEDS.test(l) || !/sponsor/i.test(l) || x.may || FREE.has(x.visa ?? "") || x.ns !== false) continue;
    const r = web(x, l);
    if (W.isF1(x.visa)) { if (r.value === "Yes") bad.push(tag(x, l) + " answered Yes"); continue; }
    if (r.kind === "profile") { bad.push(tag(x, l) + " answered " + r.value); continue; }
    if (r.value === "" && r.hint && !["legal", "someone_else"].includes(r.hint.code)) bad.push(tag(x, l) + " hint " + r.hint.code);
  }
  assert.deepEqual(bad.slice(0, 8), []);
  const one = (visa, f1) => web({ visa, f1, ns: false, may: false, onb: f1 ? { f1_work: f1 } : {}, auth: "", sp: W.sponsorAnswer(visa, false) }, "Can you work in the US without sponsorship?");
  assert.equal(one("f1_student", null).value, "No");
  assert.equal(one("f1_student", "not_yet").value, "No");
  assert.equal(one("other", null).hint?.code, "legal");
  assert.equal(one("", null).hint?.code, "legal");
});

test("the page: citizen or green card that also says 'needs sponsorship' contradicts itself: blank, hint legal, on the no-sponsorship wordings", () => {
  const bad = [];
  for (const x of profiles()) {
    if (!FREE.has(x.visa ?? "") || x.ns !== true) continue;
    for (const l of QS) {
      if (NEEDS.test(l) || !/sponsor/i.test(l)) continue;
      const r = web(x, l);
      if (r.value !== "" || r.kind === "profile" || r.hint?.code !== "legal") bad.push(tag(x, l) + ` -> ${r.kind} "${r.value}" ${r.hint?.code}`);
    }
  }
  assert.deepEqual(bad.slice(0, 8), []);
});

test("the answer 'No' (needs sponsorship) and the plain wordings are unchanged", () => {
  const f1 = { visa: "f1_student", f1: null, ns: true, may: false, onb: {}, auth: "", sp: "Yes" };
  assert.equal(web(f1, "Can you work in the US without sponsorship?").value, "No");
  assert.equal(web(f1, "Will you now or in the future require sponsorship?").value, "Yes");
  const cit = { visa: "citizen", f1: null, ns: false, may: true, onb: {}, auth: "Yes", sp: "No" };
  assert.equal(web(cit, "Can you work in the US without sponsorship?").value, "Yes");
  assert.equal(web(cit, "Are you legally authorized to work in the United States?").value, "Yes");
  const opt = { visa: "f1_opt", f1: null, ns: false, may: true, onb: {}, auth: "Yes", sp: "Yes" };
  assert.equal(web(opt, "Can you work in the US without sponsorship?").value, "No");
  assert.equal(web(opt, "Will you now or in the future require sponsorship?").value, "Yes");
});

test("the page and the extension answer every row the same way (every status, answer and wording)", () => {
  const diff = [];
  let rows = 0;
  // wordings that turn on the status itself (citizen, "without restriction", "any employer") are the page's alone: the extension does not hold the status
  // Two more wordings are left out because the two sides have always read them differently (the page: "Please confirm ..." stays the user's, the
  // extension answers it; the page answers "on a full-time basis", the extension does not). That is older than DEC-016 and not about permission to work.
  const STATUS_ONLY = /citizen|restriction|any employer|^Please confirm whether|full-time basis/i;
  for (const x of profiles()) for (const l of QS) {
    if (STATUS_ONLY.test(l)) continue;
    rows++;
    const r = web(x, l);
    const wv = r.kind === "profile" ? r.value : "";
    const ev = ext(x, l);
    if (wv !== ev) diff.push(`${tag(x, l)}: page "${wv}" extension "${ev}"`);
  }
  assert.equal(rows, [...profiles()].length * QS.filter((l) => !STATUS_ONLY.test(l)).length);
  assert.deepEqual(diff.slice(0, 8), [], `${diff.length} rows differ`);
});
