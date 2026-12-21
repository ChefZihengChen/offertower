// The cover letter as text and as a PDF (lib/cover.ts, pdf.ts), the notes on what a posting asks for and the facts lack (lib/gaps.ts), and the call that only
// names what a work-authorization question asks (lib/tailor-run-core.ts). Invented data; no server, no AI.
import assert from "node:assert/strict";
import test from "node:test";
const { bodyOf, fullLetter, fileNames } = await import("../src/lib/cover.ts");
const { gapNotes, nearest } = await import("../src/lib/gaps.ts");
const C = await import("../src/lib/tailor-run-core.ts");
const { coverDoc } = await import("../src/lib/pdf.ts");

const FACTS = [
  { id: 1, kind: "accomplishment", org: "Brightline Retail", role: "Data Analyst Intern", statement: "每周做一张归因报表，给三个渠道的负责人看", en: "Built a weekly attribution report for three channel owners" },
  { id: 2, kind: "education", org: "Lakeview University", role: "M.S. in Statistics", statement: "M.S. in Statistics, thesis on forecasting models" },
  { id: 3, kind: "skill", statement: "Python, SQL" },
];

test("the letter: the AI's own greeting and closing go, the app's are put around it, once", () => {
  const said = "Dear Hiring Manager,\n\nI am applying for this job.\n\nI built a weekly report in SQL.\n\nSincerely,\nLin Zhou";
  assert.equal(bodyOf(said), "I am applying for this job.\n\nI built a weekly report in SQL.");
  const full = fullLetter(said, "Lin Zhou");
  assert.equal(full, "Dear Hiring Team,\n\nI am applying for this job.\n\nI built a weekly report in SQL.\n\nSincerely,\nLin Zhou");
  assert.equal(bodyOf(full), bodyOf(said));
  assert.equal(fullLetter("  ", "Lin Zhou"), "");
  assert.deepEqual(fileNames("Lin Zhou", "Maple, Inc."), { resume: "LinZhou_Resume_MapleInc.pdf", cover: "LinZhou_Cover_Letter_MapleInc.pdf" });
});

test("the letter's PDF: one page, also at the greatest length; no name in English letters or no e-mail, no file", async () => {
  const h = { name: "Lin Zhou", email: "lin@example.edu", phone: "617 555 0123" };
  const small = await coverDoc(fullLetter("I am applying for this job.\n\nI built a weekly report.", h.name), h);
  assert.equal(small.pages, 1);
  assert.equal(Buffer.from(small.bytes).subarray(0, 5).toString(), "%PDF-");
  const long = await coverDoc(fullLetter(Array.from({ length: 5 }, () => "I built a weekly stock report in SQL for the store managers. ".repeat(11).trim()).join("\n\n").slice(0, 3500), h.name), h);
  assert.equal(long.pages, 1);
  await assert.rejects(coverDoc("x", { ...h, email: "" }));
  await assert.rejects(coverDoc("x", { ...h, name: "周林" }));
});

test("the owner's example: an attribution report on file is not \"no metrics experience\"", () => {
  const asks = "metrics, dashboards and trackers";
  // the AI says there is none: the fact that comes near is shown, and the note does not deny it
  const [denied] = gapNotes([{ asks, have: "", lack: "metrics 经历", fact_ids: [] }], FACTS, false);
  assert.match(denied, /归因报表/);
  assert.doesNotMatch(denied, /没有相近的/);
  // a plain sentence that denies it gets the fact beside it
  assert.match(gapNotes(["No experience with metrics or dashboards"], FACTS, true)[0], /Nearest fact: "Built a weekly attribution report/);
  // said as it should be: have X, lack Y
  assert.equal(gapNotes([{ asks, have: "每周的归因报表", lack: "dashboard 工具", fact_ids: [1] }], FACTS, false)[0],
    "岗位要 metrics, dashboards and trackers：你有每周的归因报表，还缺dashboard 工具（对照的事实：「每周做一张归因报表，给三个渠道的负责人看」）");
});

test("a gap never says the user has what no fact says", () => {
  for (const g of [{ asks: "Tableau dashboards", have: "Tableau dashboards for 12 teams", lack: "", fact_ids: [1] }, { asks: "Tableau dashboards", have: "Built dashboards", lack: "", fact_ids: [99] }]) {
    const [s] = gapNotes([g], FACTS, true);
    assert.doesNotMatch(s, /you have/, JSON.stringify(g));
  }
  const [none] = gapNotes([{ asks: "a commercial driver's license", have: "", lack: "the license", fact_ids: [] }], FACTS, true);
  assert.match(none, /checked against all your facts, nothing comes close$/);
  assert.deepEqual(nearest("machine learning", FACTS), [], "a degree is not work with models: it is near only by its own words");
});

test("given in again (the app does so before each step), a note stays as it is", () => {
  const once = gapNotes(["No metrics experience", { asks: "dashboards", have: "", lack: "x" }, { asks: "a driver's license" }, { asks: "reports", have: "每周的归因报表", lack: "Looker", fact_ids: [1] }], FACTS, false);
  assert.equal(once.length, 4);
  assert.deepEqual(gapNotes(once, FACTS, false), once);
});

const ASKED = [{ id: "q1", question: "Would the company have to sponsor you at any point?", options: ["Yes", "No"] }, { id: "q2", question: "Can you work here?", options: ["Yes", "No"] }];
test("the call that names what a question asks sees its words and options, nothing else", () => {
  const sent = JSON.parse(C.legalInput(ASKED.map((q) => ({ ...q, value: "Yes", visa: "f1_opt" }))));
  assert.deepEqual(sent, { questions: ASKED });
  assert.doesNotMatch(C.LEGAL_SYSTEM, /f-1|opt\b|visa_status/i);
});

test("only the words of the list come back from it, for the questions that were asked", () => {
  const read = (questions) => C.readLegal({ questions }, ASKED);
  assert.deepEqual(read([{ id: "q1", kind: "need_sponsor", when: "any", answer: "No" }]), [{ id: "q1", kind: "need_sponsor", when: "any" }], "an answer it adds is dropped");
  assert.deepEqual(read([{ id: "q1", kind: "Yes", when: "any" }, { id: "zz", kind: "authorized", when: "now" }]), []);
  assert.deepEqual(read([{ id: "q1", kind: "need_sponsor", when: "any" }, { id: "q1", kind: "no_sponsor", when: "any" }]), [], "said in two ways: nobody knows");
  assert.deepEqual(C.readLegal(null, ASKED), []);
});
