// Questions about which status the user holds ("Do you have a green card?", "Are you currently on an F-1 visa?", a list of
// statuses) and sponsorship questions whose brackets count an OPT extension as sponsorship. They are answered from the one
// status of the profile, never guessed: Yes when it is among the statuses the question names, No when it is another of the
// seven, blank (with a word to set the status in the profile) when the profile has none or says "other". The web app (src/lib/form.ts) and
// the extension (extension/fill.js, for Workday, told only the status word) follow the same rules. Everyone here is invented.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
const F = await import("../src/lib/form.ts");
const W = await import("../src/lib/workday-pack.ts");

const STATUSES = ["citizen", "green_card", "f1_student", "f1_opt", "f1_stem_opt", "h1b", "h4_ead"];
const known = (visa, needs = visa !== "citizen" && visa !== "green_card", f1_work) => F.knownOf({ visa_status: visa, needs_sponsor: needs, resume_header: {}, onboarding: f1_work ? { f1_work } : {} },
  { degree: "", grad: "", salary: "", authorized: "Yes", sponsor: needs === null ? "" : needs ? "Yes" : "No" });
const ask = (label, k, options = ["Yes", "No"], extra = {}) =>
  F.classify([{ id: "q", label, type: options.length ? "select" : "text", required: true, options, section: extra.section ?? "", description: extra.description ?? "" }], k, { country: "US" })[0];
const said = (label, k, options, extra) => { const q = ask(label, k, options, extra); return q.kind === "profile" ? q.value : ""; };

const J = (() => {
  const ctx = { setTimeout, Event: class {}, HTMLInputElement: class {}, HTMLTextAreaElement: class {}, HTMLSelectElement: class {} };
  ctx.globalThis = ctx;
  vm.runInNewContext(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "extension", "fill.js"), "utf8"), ctx);
  return ctx.__jh;
})();
const pack = (visa) => W.workdayProfile({ display_name: "Ana Reyes", school: "", degree: "", needs_sponsor: visa === "citizen" || visa === "green_card" ? false : true, visa_status: visa }, {}, true, visa === "citizen" || visa === "green_card");
const ext = (label, visa, options = ["Yes", "No"]) => { const r = J.legalWant(label, pack(visa), { options }); return r && r.answer ? r.answer : ""; };

// [question, the statuses for which the truthful answer is Yes]
const HOLDS = [
  ["Do you have a green card?", ["green_card"]], ["Are you a U.S. permanent resident?", ["green_card"]], ["Are you a lawful permanent resident of the United States?", ["green_card"]],
  ["Are you a green card holder?", ["green_card"]], ["Do you hold U.S. permanent residency?", ["green_card"]],
  ["Are you currently on an F-1 visa?", ["f1_student", "f1_opt", "f1_stem_opt"]], ["Are you an F-1 student?", ["f1_student", "f1_opt", "f1_stem_opt"]], ["Do you hold an F-1 visa?", ["f1_student", "f1_opt", "f1_stem_opt"]],
  ["Are you currently on OPT?", ["f1_opt", "f1_stem_opt"]], ["Are you on STEM OPT?", ["f1_stem_opt"]], ["Are you currently on an H-1B visa?", ["h1b"]], ["Do you have an H-4 EAD?", ["h4_ead"]],
];

test("a question about holding a status: Yes for the statuses it names, No for the other six, the same on the web page and in the extension", () => {
  for (const [label, yes] of HOLDS) for (const v of STATUSES) {
    // an F-1 student asked about OPT (or CPT) has no sure answer unless they said it is not approved yet
    if (v === "f1_student" && !yes.includes(v) && /opt|cpt/i.test(label)) continue;
    const want = yes.includes(v) ? "Yes" : "No";
    const q = ask(label, known(v));
    assert.equal(q.kind, "profile", `${v}: ${label}`);
    assert.equal(q.value, want, `${v}: ${label}`);
    assert.equal(q.hint?.code, "status", `${v}: ${label}`);
    assert.equal(F.withCheck([q])[0].check, "legal", "marked yellow like every legal answer");
    assert.equal(ext(label, v), want, `extension, ${v}: ${label}`);
  }
});

test("an F-1 student asked whether they are on OPT: No only when they said their CPT or OPT is not approved yet", () => {
  for (const label of ["Are you currently on OPT?", "Are you on STEM OPT?"]) {
    assert.equal(said(label, known("f1_student", true, "not_yet")), "No", label);
    for (const f1 of ["approved", "unsure", undefined]) assert.equal(said(label, known("f1_student", true, f1)), "", `${label} / ${f1}`);
    assert.equal(ext(label, "f1_student"), "", `extension: ${label}`);
  }
  assert.equal(said("Are you currently on an F-1 visa?", known("f1_student", true)), "Yes");
});

test("no status in the profile, or 'other': blank, with a word to set it in the profile; never a guess", () => {
  for (const visa of ["", "other", null]) {
    for (const [label] of HOLDS) {
      const q = ask(label, known(visa, true));
      assert.equal(q.value, "", `${visa}: ${label}`);
      assert.equal(q.hint?.code, "status_missing", `${visa}: ${label}`);
      assert.equal(ext(label, visa ?? ""), "", `extension, ${visa}: ${label}`);
    }
    const q = ask("What is your current visa status?", known(visa, true), ["U.S. Citizen", "Green Card", "F-1 OPT", "H-1B", "Other"]);
    assert.equal(q.value, "");
    assert.equal(q.hint?.code, "status_missing");
  }
  const r = J.legalWant("Do you have a green card?", pack("other"), { options: ["Yes", "No"] });
  assert.equal(r.answer, null);
  assert.equal(r.missing, true);
  assert.equal(pack("other").status, "", "the extension is told no status for 'other'");
});

test("wordings that are not plain status questions stay as before (blank, never the AI's)", () => {
  for (const label of ["Are you an F-1 student graduating in 2027?", "Have you ever held an H-1B visa?", "Are you on a visa?", "Do you have an EAD?", "Did you have a green card before?",
    "Are you a permanent US resident?", "Are you a green card holder or will you become one?", "Do you or your spouse have a green card?", "Are you on F-1 (if yes, which program)?"]) {
    for (const v of ["f1_opt", "green_card", "citizen"]) {
      const q = ask(label, known(v));
      assert.equal(q.value, "", `${v}: ${label}`);
      assert.notEqual(q.kind, "ai", `${v}: ${label}`);
      assert.equal(ext(label, v), "", `extension, ${v}: ${label}`);
    }
  }
  // "and" asks whether the user holds both, which one status never says; kinds no profile holds can stand beside it (a green card holder may have come as a refugee)
  for (const label of ["Are you an F-1 student and on CPT?", "Are you on F-1 and OPT?", "Are you on OPT and CPT?", "Are you on H-1B and H-4?", "Are you an H-1B holder and a green card holder?",
    "Are you a refugee?", "Are you an asylee?", "Are you a refugee or asylee?", "Are you a TPS holder?", "Do you have DACA status?", "Are you a TN holder?", "Are you on a J-1 visa?", "Do you have a valid F-1 visa?"])
    for (const v of STATUSES) {
      assert.equal(said(label, known(v, true, "not_yet")), "", `${v}: ${label}`);
      assert.notEqual(ask(label, known(v)).kind, "ai", `${v}: ${label}`);
      assert.equal(ext(label, v), "", `extension, ${v}: ${label}`);
    }
  // wordings of a status the AI must never be handed
  for (const label of ["Are you a green-card holder?", "Are you a greencard holder?", "Are you an LPR?", "Are you on TN?", "Are you an H1-B holder?", "Are you a nonimmigrant?", "Are you on cap-gap?"])
    assert.notEqual(ask(label, known("f1_opt")).kind, "ai", label);
  // a note under it, a section title that narrows it, a job abroad: as for every legal question
  assert.equal(said("Do you have a green card?", known("green_card"), ["Yes", "No"], { description: "Answer for your spouse" }), "");
  assert.equal(said("Do you have a green card?", known("green_card"), ["Yes", "No"], { section: "About your spouse" }), "");
  assert.equal(said("Do you have a green card?", known("green_card"), ["Yes", "Yes, conditional", "No"]), "", "an option with more words: the user's");
});

const LIST = ["U.S. Citizen", "Permanent Resident (Green Card)", "F-1 Student", "F-1 OPT", "F-1 STEM OPT Extension", "F-1 CPT", "H-1B", "H-4 EAD", "TN", "Other"];
test("a list of statuses: the one option that names the profile's status, the most precise one; the same in the extension", () => {
  const want = { citizen: "U.S. Citizen", green_card: "Permanent Resident (Green Card)", f1_opt: "F-1 OPT", f1_stem_opt: "F-1 STEM OPT Extension", h1b: "H-1B", h4_ead: "H-4 EAD" };
  for (const label of ["What is your current work authorization status?", "Which of the following best describes your current visa status?", "Visa status", "Please select your immigration status", "Citizenship status"]) {
    for (const [v, o] of Object.entries(want)) {
      const q = ask(label, known(v), LIST);
      assert.equal(q.value, o, `${v}: ${label}`);
      assert.equal(q.hint?.code, "status");
      assert.equal(F.withCheck([q])[0].check, "legal");
      assert.equal(ext(label, v, LIST), o, `extension (radios), ${v}: ${label}`);
    }
    // an F-1 student before CPT or OPT, with a list that also has CPT and OPT: only when they said not yet
    assert.equal(said(label, known("f1_student", true, "not_yet"), LIST), "F-1 Student");
    assert.equal(said(label, known("f1_student", true), LIST), "");
    assert.equal(ext(label, "f1_student", LIST), "");
  }
  // the list's own words decide; an F-1 OPT student with only "F-1" offered gets it, two options as precise are the user's
  assert.equal(said("Visa status", known("f1_opt"), ["US Citizen", "Green Card Holder", "F-1", "H-1B", "Other"]), "F-1");
  assert.equal(said("Visa status", known("f1_stem_opt"), ["Citizen / Permanent Resident", "F-1 (OPT / STEM OPT)", "H-1B"]), "F-1 (OPT / STEM OPT)");
  assert.equal(said("Visa status", known("green_card"), ["U.S. Citizen or Permanent Resident", "Visa holder"]), "U.S. Citizen or Permanent Resident");
  assert.equal(said("Visa status", known("f1_opt"), ["OPT", "F-1 OPT", "H-1B"]), "", "two options say the same: the user's");
  // an option with more to say than the status ("current", "need transfer"): not one of the names, so the user's
  assert.equal(said("Visa status", known("h1b"), ["US Citizen", "Green Card", "H-1B (current)", "H-1B (need transfer)", "F-1 OPT"]), "");
  // no option that names it, or options that say more than a status: blank, "choose it yourself" (the plain legal note when no option names a status at all)
  for (const [options, code] of [[["Authorized to work without sponsorship (Citizen, Green Card)", "Will require sponsorship (H-1B, F-1 OPT)"], "legal"], [["Citizen", "Green card", "Other"], "visa_option"], [["Yes", "No"], "legal"]]) {
    const q = ask("What is your current work authorization status?", known("f1_opt"), options);
    assert.equal(q.value, "", options.join("|"));
    assert.equal(q.hint?.code, code);
    assert.equal(ext("What is your current work authorization status?", "f1_opt", options), "", `extension: ${options.join("|")}`);
  }
  // a text box: the user's
  assert.equal(said("What is your current visa status?", known("f1_opt"), []), "");
});

test("the extension's Workday drop-down: an unopened list of statuses is picked later by the status word alone", () => {
  const r = J.legalWant("What is your current visa status?", pack("f1_opt"), {});
  assert.equal(r.pick, true);
  assert.equal(r.answer, null);
  assert.equal(LIST[J.statusOption(LIST, "f1_opt")], "F-1 OPT");
  assert.equal(J.statusOption(LIST, ""), -1);
  assert.equal(J.statusOption(LIST, "other"), -1);
  for (const v of STATUSES) assert.equal(J.statusOption(LIST, v), F.statusOption(LIST, v), v);
  for (const s of [...LIST, "Lawful Permanent Resident (LPR)", "F-1 (OPT/CPT)", "Student visa", "U.S. Citizen or National", "H-1B / H-4"])
    assert.deepEqual([...(J.statusSet(s) ?? [])].sort(), [...(F.statusSet(s) ?? [])].sort(), s);
  // the pack carries one status word and nothing else about the status
  for (const v of STATUSES) assert.equal(pack(v).status, v);
  assert.equal(pack(null).status, "");
});

test("a sponsorship question whose brackets count an OPT extension as sponsorship: needs-sponsorship stands, needs-none only with no end date", () => {
  for (const label of ["Will you now or in the future require sponsorship (including OPT extension)?", "Will you now or in the future require visa sponsorship (e.g., H-1B, OPT extension)?",
    "Will you require sponsorship (e.g. STEM OPT extension)?", "Will you require employer sponsorship (e.g. OPT or CPT) to work legally in the United States?"]) {
    for (const v of ["f1_opt", "f1_stem_opt", "h1b"]) {
      const q = ask(label, known(v, true));
      assert.equal(q.value, "Yes", `${v}: ${label}`);
      assert.equal(q.hint?.code, v === "h1b" ? "wide_opt" : "wide_opt_f1");
      assert.equal(ext(label, v), "Yes", `extension, ${v}: ${label}`);
    }
    for (const v of ["citizen", "green_card"]) {
      assert.equal(said(label, known(v, false)), "No", `${v}: ${label}`);
      assert.equal(ext(label, v), "No", `extension, ${v}: ${label}`);
    }
    // on F-1 it is Yes whatever the profile says under "needs sponsorship"; another status that says no: the extension may be what they need
    for (const needs of [false, null]) assert.equal(ask(label, known("f1_opt", needs)).value, "Yes", label);
    const q = ask(label, known("h1b", false));
    assert.equal(q.value, "", label);
    assert.equal(q.hint?.code, "wide_opt_no");
  }
  // "i.e.", "only", "if", "excluding", a lone "(OPT)": they narrow the question or say who it is about; as before, the user's
  for (const label of ["Will you require sponsorship (i.e. OPT extension)?", "Will you require sponsorship (OPT extension only)?", "Will you require sponsorship (e.g., if you are on OPT)?",
    "Will you need sponsorship (excluding OPT)?", "Will you require sponsorship (OPT)?"])
    for (const v of ["f1_opt", "citizen"]) {
      if (v === "f1_opt") assert.equal(said(label, known(v)), "", `${v}: ${label}`);
      assert.equal(ext(label, v), "", `extension, ${v}: ${label}`);
    }
});
