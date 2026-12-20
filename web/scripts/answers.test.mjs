// The saved answers to the common form questions (lib/answers.ts): which question is which (by the whole sentence, never a sponsorship, work
// authorization, identity ... question), the salary choices, the store (versions, undo, expiry) on a real embedded Postgres, and how the form rules
// (lib/form.ts classify) use them. Invented data. What the AI command and the page do through a real server is in answers-flow.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { answerStore, catOf, CATS, cleanSalary, EXPIRES_DAYS, isoDay, isPastPay, NEVER, recognizeAnswer, salaryFill, salaryText, sentenceOf, yesNo } from "../src/lib/answers.ts";
import { classify, forModel, withCheck } from "../src/lib/form.ts";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const parts = fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort();
const pg = await PGlite.create({ extensions: { pg_trgm } });
for (const f of ["local_auth.sql", "schema.sql", ...parts.map((p) => `parts/${p}`)]) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
void new AsyncLocalStorage();
const db = { q: async (sql, p = []) => (await pg.query(sql, p)).rows };
const store = answerStore(db);
const U = "00000000-0000-4000-8000-0000000000c1";
await pg.query("insert into auth.users (id, email) values ($1, 'x@localhost')", [U]);
const reset = () => db.q("delete from answer_memory where user_id = $1", [U]);
const one = async (key) => (await store.list(U, "UTC")).items.find((i) => i.key === key);

// ------------------------------------------------------------------------------------------------ which question is which

const IS = {
  relocate: ["Are you willing to relocate?", "Would you be willing to relocate for this role?", "Are you open to relocation?", "Are you willing to relocate if required?",
    "Would you consider relocating?", "Are you willing to relocate for this position? *", "Will you relocate?", "Are you willing to move?", "Are you willing to relocate (Yes/No)"],
  travel: ["Are you willing to travel?", "Are you able to travel for work?", "Are you willing to travel as needed?", "Can you travel?", "Would you be willing to travel for business?"],
  night_weekend: ["Are you able to work nights and weekends?", "Are you willing to work evenings and/or weekends?", "Are you available to work weekends?",
    "Are you willing to work on weekends as needed?", "Are you able to work night shifts?", "Will you be able to work holidays?"],
  return_school: ["Will you be returning to school after this internship?", "Do you plan to return to school after the internship?", "Are you planning to return to school in the fall?",
    "Are you returning to school after your internship?", "Will you be going back to school after the summer?"],
  full_time: ["Are you available to work full-time?", "Are you available for full time employment?", "Are you looking for a full-time position?", "Are you willing to work full time hours?",
    "Are you available to work full-time during the internship?"],
  part_time: ["Are you available to work part-time?", "Are you looking for a part time role?"],
  onsite: ["Are you willing to work on-site?", "Are you able to work in the office?", "Are you open to a hybrid work schedule?", "Are you willing to work in person?"],
  remote: ["Are you willing to work remotely?", "Are you open to remote work?", "Are you able to work from home?"],
  driver_license: ["Do you have a valid driver's license?", "Do you have a driver’s license?", "Do you hold a valid US driver's license?", "Are you a licensed driver?"],
  own_car: ["Do you have reliable transportation?", "Do you have a car?", "Do you own a vehicle?", "Do you have access to a car?"],
  start_date: ["What is your earliest start date?", "Earliest start date", "Available start date", "When can you start?", "When are you available to start?", "Desired start date",
    "What is your availability to start?".replace("What is your ", ""), "Date available", "How soon can you start?"],
  work_location: ["Where would you like to work?", "Preferred work location", "What is your preferred location?", "Desired location", "In which city would you like to work?"],
  references: ["References", "Professional references", "Please provide professional references", "List of references"],
};
test("each common question is known by its whole sentence", () => {
  for (const [key, labels] of Object.entries(IS)) for (const l of labels) assert.equal(recognizeAnswer(l), key, l);
  // every kind of the list is covered by these cases
  for (const c of CATS) if (c.key !== "salary") assert.ok(IS[c.key]?.length >= 2, c.key);
});

test("what is not one of them is not taken for one: sponsorship, authorization, who the user is, a question about somewhere else, a longer sentence", () => {
  const NOT = [
    // legal and identity questions, in their usual words
    "Do you require sponsorship?", "Will you now or in the future require visa sponsorship to work in the United States?", "Are you legally authorized to work in the US?",
    "Are you willing to relocate without sponsorship?", "Are you a US citizen?", "Have you ever been convicted of a felony?", "Are you related to anyone who works here?",
    "Are you subject to a non-compete agreement?", "Are you a veteran?", "Do you have a disability?", "Signature", "I agree to travel as required by the privacy policy",
    // one word different, the other meaning
    "Are you currently located in the United States?", "Are you currently located in Seattle?", "Do you currently live in California?", "Where are you located?",
    "Do you require relocation assistance?", "Have you relocated before?", "Are you willing to relocate to Chicago?", "Are you willing to relocate to the Bay Area?",
    "Are you willing to travel up to 25% of the time?", "Do you have any restrictions on travel?", "Are you willing to travel to our office for an interview?",
    "Are you willing to work on-site 3 days a week?", "Do you have any weekend commitments?", "Are you currently enrolled in school?", "Will you be graduating in 2027?",
    "Do you have a car and a valid driver's license?", "Start date", "Start Date (MM/YYYY)", "End date", "Date of birth", "Previous employer", "Current location",
    "Which location are you applying for?", "Reference name", "Reference email", "Reference 1 phone", "Are you a reference for anyone?", "Are you available on weekends for a call?",
    "Please describe your ideal work environment", "Why do you want to relocate?", "Notice period", "Desired salary", "Are you available to work full-time? If not, explain.",
    "Tell us about a time you had to travel. Were you willing to?", "Are you willing to relocate?\nPlease explain.", "Are you a licensed driver in another country?",
  ];
  for (const l of NOT) assert.equal(recognizeAnswer(l), null, l);
  // a note under the question may change what is asked ("Select Yes if ..."): not one of them then
  assert.equal(recognizeAnswer("Are you willing to relocate?", false), null);
  // none of the kinds that are never kept is a kind here
  for (const n of NEVER) assert.equal(catOf(n.key), undefined, n.key);
});

test("the sentence: one plain sentence, or nothing", () => {
  assert.equal(sentenceOf("Are you willing to relocate? *"), "are you willing to relocate");
  assert.equal(sentenceOf("Do you have a driver’s license?"), "do you have a drivers license");
  assert.equal(sentenceOf("Are you able to work nights and/or weekends?"), "are you able to work nights and weekends");
  assert.equal(sentenceOf("Willing to travel (optional)"), "willing to travel");
  assert.equal(sentenceOf("One. Two."), null);
  assert.equal(sentenceOf("Are you willing (explain below) to relocate?"), null);
  assert.equal(sentenceOf(""), null);
  assert.equal(sentenceOf("a\nb"), null);
});

test("yes and no, and a day", () => {
  assert.deepEqual(["Yes", "y", " NO ", "是", "否", "maybe", "", null].map(yesNo), ["Yes", "Yes", "No", "Yes", "No", null, null, null]);
  assert.deepEqual(["2027-06-01", "June 1, 2027", "Jun 1 2027", "6/1/2027", "2027-6-1"].map(isoDay), Array(5).fill("2027-06-01"));
  for (const bad of ["after graduation", "2027-02-30", "13/1/2027", "June 2027", ""]) assert.equal(isoDay(bad), null, bad);
});

// ------------------------------------------------------------------------------------------------ the salary

test("the salary: default, a figure of the user's own, or always theirs; a figure only with its unit", () => {
  assert.deepEqual(cleanSalary({ mode: "default" }), { ok: true, data: { mode: "default" } });
  assert.deepEqual(cleanSalary({ mode: "self" }), { ok: true, data: { mode: "self" } });
  assert.deepEqual(cleanSalary({ mode: "fixed", min: "120,000", max: 130000, period: "year" }), { ok: true, data: { mode: "fixed", period: "year", min: 120000, max: 130000 } });
  assert.deepEqual(cleanSalary({ mode: "fixed", min: 45, period: "hour" }), { ok: true, data: { mode: "fixed", period: "hour", min: 45 } });
  assert.deepEqual(cleanSalary({ mode: "fixed", max: 90000, period: "year" }), { ok: true, data: { mode: "fixed", period: "year", min: 90000 } });
  for (const bad of [{ mode: "fixed", min: 120000 }, { mode: "fixed", period: "year" }, { mode: "fixed", min: 12, period: "year" }, { mode: "fixed", min: 5000, period: "hour" },
    { mode: "fixed", min: 130000, max: 120000, period: "year" }, { mode: "fixed", min: "lots", period: "year" }, { mode: "other" }, {}, { mode: "fixed", min: 0, period: "year" }])
    assert.equal(cleanSalary(bad).ok, false, JSON.stringify(bad));
  const fixed = cleanSalary({ mode: "fixed", min: 120000, max: 130000, period: "year" }).data;
  assert.equal(salaryText(fixed), "$120,000–$130,000 per year");
  assert.equal(salaryText(cleanSalary({ mode: "fixed", min: 45, period: "hour" }).data), "$45 per hour");
});

test("a question about the pay the person has or had is never filled, whatever the salary choice; the desired one is as before", () => {
  const past = ["Current salary", "Current compensation", "What is your current annual salary?", "Most recent salary", "Previous compensation", "Present base salary",
    "Last salary", "What was your salary at your last job?", "Current pay (USD)", "Current Salary/Compensation", "Existing CTC", "What is your current hourly rate of pay?", "Current or most recent compensation"];
  const fine = ["Desired salary", "Expected salary", "Desired compensation", "What are your salary expectations?", "Expected annual base salary", "Desired hourly pay", "Salary expectations (USD)", "Compensation expectations"];
  for (const l of past) assert.equal(isPastPay(l), true, l);
  for (const l of fine) assert.equal(isPastPay(l), false, l);
  // not about pay at all
  for (const l of ["Are you currently located in the United States?", "Current employer", "Current job title", "Your last day of work", "Present address"]) assert.equal(isPastPay(l), false, l);
  const none = [undefined, { salary: { answer: "", data: { mode: "default" }, expired: false } }, { salary: { answer: "", data: { mode: "fixed", min: 125000, period: "year" }, expired: false } }, { salary: { answer: "", data: { mode: "self" }, expired: false } }];
  const ctx = { pay: { min: 100000, max: 140000, period: "year", currency: "USD" }, country: "US" };
  for (const l of past) for (const m of none) {
    const x = classify([{ id: "p1", label: l, type: "text", required: true, options: [], section: "" }], { ...K, memory: m }, ctx)[0];
    assert.deepEqual([l, x.kind, x.value], [l, "user", ""], "left to the person");
  }
  // the desired salary: the default still gives the posting's first quartile
  const d = classify([{ id: "p2", label: "Desired salary", type: "text", required: true, options: [], section: "" }], { ...K }, ctx)[0];
  assert.deepEqual([d.kind, d.value], ["profile", "110000"]);
});

test("the salary in a box: the unit must fit the question; a past or current pay is not the expected one; a number box takes one figure", () => {
  const range = { mode: "fixed", min: 120000, max: 130000, period: "year" }, one = { mode: "fixed", min: 125000, period: "year" }, hour = { mode: "fixed", min: 45, max: 55, period: "hour" };
  assert.deepEqual(salaryFill("Desired salary", "text", one), { value: "125000" });
  assert.deepEqual(salaryFill("Desired salary", "text", range), { value: "120000-130000" });
  assert.deepEqual(salaryFill("Desired salary", "number", one), { value: "125000" });
  assert.deepEqual(salaryFill("Desired salary", "number", range), { code: "memory_salary_box" });
  assert.deepEqual(salaryFill("Desired hourly rate", "text", range), { code: "memory_salary_period" });
  assert.deepEqual(salaryFill("Desired annual salary", "text", hour), { code: "memory_salary_period" });
  assert.deepEqual(salaryFill("Desired hourly rate", "text", hour), { value: "$45–$55 per hour" });
  assert.deepEqual(salaryFill("Desired salary", "number", hour), { code: "memory_salary_box" });
  for (const l of ["Current salary", "Previous salary", "What was your last salary?", "Present compensation"]) assert.deepEqual(salaryFill(l, "text", one), { code: "memory_salary_current" }, l);
});

// ------------------------------------------------------------------------------------------------ the store

test("a kind with no answer shows its default; set, list, same answer again, a new version", async () => {
  await reset();
  const l = await store.list(U, "UTC");
  assert.equal(l.items.length, CATS.length);
  assert.ok(l.items.every((i) => !i.set && i.version === 0 && i.by === null && i.fallback.zh && i.fallback.en && i.name.zh && i.name.en));
  assert.equal(l.count, 0);
  const a = await store.set(U, "relocate", { answer: "yes" }, undefined, "ai", "I can move anywhere", "UTC");
  assert.deepEqual([a.ok, a.item?.answer, a.item?.by, a.item?.said, a.item?.version, a.item?.expires_on], [true, "Yes", "ai", "I can move anywhere", 1, null]);
  // an answer already there needs the version it was read at
  assert.equal((await store.set(U, "relocate", { answer: "No" }, undefined, "user", undefined, "UTC")).code, "version_required");
  assert.equal((await store.set(U, "relocate", { answer: "No" }, 0, "user", undefined, "UTC")).code, "changed");
  const same = await store.set(U, "relocate", { answer: "Yes" }, 1, "user", undefined, "UTC");
  assert.deepEqual([same.ok, same.unchanged, same.item.version, same.item.by], [true, true, 1, "ai"], "nothing changed, nothing written");
  const b = await store.set(U, "relocate", { answer: "No" }, 1, "user", undefined, "UTC");
  assert.deepEqual([b.ok, b.item.answer, b.item.by, b.item.version, b.item.said], [true, "No", "user", 2, null]);
  assert.equal((await store.set(U, "relocate", { answer: "Yes" }, 1, "user", undefined, "UTC")).code, "changed", "a stale save is turned away");
  assert.equal((await store.list(U, "UTC")).count, 1);
});

test("values: yes or no only for a yes-or-no kind; words for a text kind (200 characters, no key); the profile's kind and the never-kept ones are refused", async () => {
  await reset();
  assert.equal((await store.set(U, "travel", { answer: "sometimes" }, undefined, "user", undefined, "UTC")).code, "bad_value");
  assert.equal((await store.set(U, "start_date", { answer: "  " }, undefined, "user", undefined, "UTC")).code, "empty");
  assert.equal((await store.set(U, "start_date", { answer: "x".repeat(201) }, undefined, "user", undefined, "UTC")).code, "too_long");
  assert.equal((await store.set(U, "references", { answer: "sk-ant-" + "a1B2c3D4".repeat(4) }, undefined, "user", undefined, "UTC")).code, "key_shaped");
  assert.equal((await store.set(U, "references", { answer: "Available on request" }, undefined, "user", "sk-ant-" + "a1B2c3D4".repeat(4), "UTC")).code, "key_shaped", "words that look like a key in `said` too");
  assert.equal((await store.set(U, "work_location", { answer: "Seattle" }, undefined, "user", undefined, "UTC")).code, "from_profile");
  for (const k of ["sponsorship", "work_authorization", "criminal", "relatives", "non_compete", "signature", "voluntary", "visa_status", "citizenship"])
    assert.equal((await store.set(U, k, { answer: "No" }, undefined, "ai", "x", "UTC")).code, "never_stored", k);
  assert.equal((await store.set(U, "nothing_like_it", { answer: "No" }, undefined, "ai", "x", "UTC")).code, "unknown_key");
  assert.equal((await store.list(U, "UTC")).count, 0, "nothing of that was kept");
});

test("a kind that goes stale expires after 90 days unless a day is said; the form rules read an expired one as expired", async () => {
  await reset();
  const today = new Date().toISOString().slice(0, 10);
  const plus = (n) => { const t = new Date(`${today}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10); };
  const a = await store.set(U, "start_date", { answer: "Two weeks after an offer" }, undefined, "user", undefined, "UTC");
  assert.equal(a.item.expires_on, plus(EXPIRES_DAYS));
  assert.equal((await store.set(U, "relocate", { answer: "Yes" }, undefined, "user", undefined, "UTC")).item.expires_on, null, "a kind that does not go stale has no end");
  const c = await store.set(U, "return_school", { answer: "No", expires_on: "2099-01-31" }, undefined, "user", undefined, "UTC");
  assert.equal(c.item.expires_on, "2099-01-31");
  assert.equal((await store.set(U, "return_school", { answer: "No", expires_on: "2001-01-01" }, 1, "user", undefined, "UTC")).code, "bad_value", "a day that has passed");
  assert.equal((await store.set(U, "start_date", { answer: "Two weeks after an offer", expires_on: "none" }, 1, "user", undefined, "UTC")).item.expires_on, null);
  await db.q("update answer_memory set expires_on = '2001-01-01' where user_id = $1 and key = 'start_date'", [U]);
  const m = await store.forForm(U, "UTC");
  assert.equal(m.start_date.expired, true);
  assert.equal(m.relocate.expired, false);
  assert.equal((await one("start_date")).expired, true);
  // saved again, it is fresh again
  const fresh = await store.set(U, "start_date", { answer: "June 1, 2027" }, (await one("start_date")).version, "user", undefined, "UTC");
  assert.deepEqual([fresh.item.expired, fresh.item.expires_on], [false, plus(EXPIRES_DAYS)]);
});

test("delete keeps the row, the default way is back, undo brings it back; the salary is stored as a choice", async () => {
  await reset();
  const s = await store.set(U, "salary", { mode: "fixed", min: 120000, max: 130000, period: "year" }, undefined, "user", undefined, "UTC");
  assert.deepEqual([s.item.answer, s.item.data.mode], ["$120,000–$130,000 per year", "fixed"]);
  assert.equal((await store.forForm(U, "UTC")).salary.data.min, 120000);
  assert.equal((await store.remove(U, "salary", undefined, "user", undefined, "UTC")).code, "version_required");
  assert.equal((await store.remove(U, "salary", 0, "user", undefined, "UTC")).code, "changed");
  const rm = await store.remove(U, "salary", 1, "ai", "go back to the default", "UTC");
  assert.deepEqual([rm.ok, rm.removed.version], [true, 2]);
  assert.equal((await one("salary")).set, false);
  assert.equal((await store.forForm(U, "UTC")).salary, undefined, "the form rules see nothing");
  assert.equal((await store.remove(U, "salary", 2, "user", undefined, "UTC")).code, "gone");
  assert.equal((await store.restore(U, "salary", 1, "user", "UTC")).code, "changed", "only the version the delete answered");
  const un = await store.restore(U, "salary", 2, "user", "UTC");
  assert.deepEqual([un.ok, un.item.set, un.item.answer, un.item.version], [true, true, "$120,000–$130,000 per year", 3]);
  // setting again after a delete works with the version the list gave
  await store.remove(U, "salary", 3, "user", undefined, "UTC");
  assert.equal((await store.set(U, "salary", { mode: "self" }, 4, "user", undefined, "UTC")).item.data.mode, "self");
  assert.equal((await store.set(U, "salary", { mode: "default" }, 5, "user", undefined, "UTC")).item.data.mode, "default", "agreeing to the default is an answer too");
  assert.equal((await store.list(U, "UTC")).ai_today.removed, 0, "the last change was the user's");
});

// ------------------------------------------------------------------------------------------------ the form rules

const K = { first: "Lin", last: "Zhou", full: "Lin Zhou", email: "lin@example.com", phone: "", linkedin: "", website: "", github: "", location: "Seattle, WA", school: "Lakeview University",
  degree: "Master's", major: "Business Analytics", grad: "May 2026", authorized: "Yes", sponsor: "Yes", salary: "", twitter: "", visa: "f1_student", needsSponsor: true };
const raw = (id, label, type = "text", options = [], extra = {}) => ({ id, label, type, required: true, options, section: "", description: "", ...extra });
const ask = (r, memory, ctx = {}) => classify([r], { ...K, memory }, ctx)[0];
const MEM = {
  relocate: { answer: "Yes", data: null, expired: false }, travel: { answer: "No", data: null, expired: false },
  start_date: { answer: "June 1, 2027", data: null, expired: false }, return_school: { answer: "No", data: null, expired: true },
  references: { answer: "Available upon request", data: null, expired: false }, work_location: { answer: "California (CA); Remote", data: null, expired: false },
};

test("a saved answer fills the question as the user's own, marked to be checked; no AI, no fact check", () => {
  const q = ask(raw("q1", "Are you willing to relocate?", "select", ["Yes", "No"]), MEM);
  assert.deepEqual([q.kind, q.value, q.source, q.hint?.code, q.hint?.data], ["profile", "Yes", "memory", "memory", "relocate"]);
  assert.equal(withCheck([q])[0].check, "memory", "yellow: filled from an earlier answer");
  // a text box gets the word itself; an option that is the same word with more after it ("Yes, I am") is the one
  assert.equal(ask(raw("q2", "Are you willing to travel?"), MEM).value, "No");
  assert.equal(ask(raw("q3", "Are you willing to relocate?", "select", ["Yes, I am willing", "No"]), MEM).value, "Yes, I am willing");
  // the answer in words, in a text box and in a date box
  assert.equal(ask(raw("q4", "What is your earliest start date?"), MEM).value, "June 1, 2027");
  assert.equal(ask(raw("q5", "What is your earliest start date?", "date"), MEM).value, "2027-06-01");
  assert.equal(ask(raw("q6", "References", "textarea"), MEM).value, "Available upon request");
  // the preferred location is the profile's (put in the memory by the page that reads the form)
  assert.equal(ask(raw("q7", "Preferred work location"), MEM).value, "California (CA); Remote");
});

test("every wording of the list reaches the saved answer through the whole rules (no earlier rule takes it)", () => {
  const all = Object.fromEntries(CATS.map((c) => [c.key, { answer: c.kind === "yesno" ? "Yes" : "June 1, 2027", data: null, expired: false }]));
  for (const [key, labels] of Object.entries(IS)) for (const l of labels) {
    const yn = CATS.find((c) => c.key === key).kind === "yesno";
    const q = ask(raw("x", l, yn ? "select" : "text", yn ? ["Yes", "No"] : []), all);
    assert.deepEqual([l, q.source, q.value], [l, "memory", yn ? "Yes" : q.value], l);
  }
});

test("what is not settled stays the user's: no option says it, a date box without a day, an expired answer, a kind never answered", () => {
  const pick = ask(raw("q1", "Are you willing to relocate?", "select", ["Maybe", "Not sure"]), MEM);
  assert.deepEqual([pick.kind, pick.value, pick.hint?.code], ["user", "", "memory_option"], "no option says Yes: nothing is chosen");
  assert.equal(ask(raw("q1b", "Are you willing to relocate?", "select", ["Maybe"]), MEM, {}).kind, "user");
  assert.deepEqual([ask(raw("q2", "What is your earliest start date?", "date"), { ...MEM, start_date: { answer: "After graduation", data: null, expired: false } }).hint?.code], ["memory_option"]);
  const old = ask(raw("q3", "Will you be returning to school after this internship?", "select", ["Yes", "No"]), MEM);
  assert.deepEqual([old.kind, old.value, old.hint?.code, old.hint?.data], ["user", "", "memory_expired", "return_school"], "expired: not filled, the user is told to confirm again");
  assert.equal(ask(raw("q3b", "Will you be returning to school after this internship?", "select", ["Yes", "No"], { required: false }), MEM).kind, "skip", "optional and expired: not asked for");
  // a kind with no saved answer goes on as before (the AI)
  assert.equal(ask(raw("q4", "Are you willing to work remotely?"), MEM).kind, "ai");
  assert.equal(ask(raw("q5", "Are you willing to relocate?"), undefined).kind, "ai", "no memory at all");
  // a note under the question that may change what is asked: not read as the common question
  assert.equal(ask(raw("q6", "Are you willing to relocate?", "select", ["Yes", "No"], { description: "Select Yes only if you accept the Berlin office." }), MEM).kind, "ai");
  // an older stored form has no `description` at all: no crash, the question is read as one with no note
  const bare = { id: "q8", label: "Are you willing to relocate?", type: "text", required: true, options: [], section: "" };
  assert.equal(classify([bare], { ...K, memory: MEM })[0].value, "Yes");
  // a check box, a list to tick several from, a file: never
  for (const type of ["checkbox", "multi", "file", "location"]) assert.notEqual(ask(raw("q7", "Are you willing to relocate?", type, ["Yes"]), MEM).source, "memory", type);
});

test("sponsorship, authorization, voluntary and history questions are answered by their own rules, whatever is saved", () => {
  const all = Object.fromEntries(CATS.map((c) => [c.key, { answer: "Yes", data: null, expired: false }]));
  const q1 = ask(raw("a", "Do you require sponsorship?", "select", ["Yes", "No"]), all);
  assert.equal(q1.source, "sponsor");
  assert.equal(ask(raw("b", "Are you legally authorized to work in the United States?", "select", ["Yes", "No"]), all).source, "authorized");
  assert.notEqual(ask(raw("c", "Are you a veteran?", "select", ["Yes", "No"], { section: "EEO" }), all).source, "memory");
  assert.notEqual(ask(raw("d", "Have you ever been convicted of a felony?", "select", ["Yes", "No"]), all).source, "memory");
  assert.notEqual(ask(raw("e", "Are you willing to relocate without sponsorship?", "select", ["Yes", "No"]), all).source, "memory");
  assert.notEqual(ask(raw("f", "I agree to the terms", "checkbox", ["Yes"]), all).source, "memory");
  // nothing else changes: with and without the memory, the same questions come out the same
  const qs = [raw("n1", "First Name"), raw("n2", "Email"), raw("n3", "Do you require sponsorship?", "select", ["Yes", "No"]), raw("n4", "Describe a piece of work."), raw("n5", "Resume", "file")];
  assert.deepEqual(classify(qs, { ...K, memory: all }), classify(qs, K));
  void forModel;
});

test("the expected salary: the default way as before; the user's own figure; always the user's; the posting's range is not used for a figure of the user's", () => {
  const ctx = { pay: { min: 100000, max: 140000, period: "year", currency: "USD" }, country: "US" };
  const q = raw("s", "Desired salary");
  const def = ask(q, undefined, ctx);
  assert.deepEqual([def.kind, def.value, def.source], ["profile", "110000", "salary"], "the first quartile, as before");
  assert.equal(ask(q, { salary: { answer: "default", data: { mode: "default" }, expired: false } }, ctx).value, "110000", "agreed to the default");
  const own = ask(q, { salary: { answer: "", data: { mode: "fixed", min: 125000, period: "year" }, expired: false } }, ctx);
  assert.deepEqual([own.kind, own.value, own.source, own.hint?.code], ["profile", "125000", "memory", "memory"]);
  assert.equal(withCheck([own])[0].check, "memory");
  const self = ask(q, { salary: { answer: "", data: { mode: "self" }, expired: false } }, ctx);
  assert.deepEqual([self.kind, self.value, self.hint?.code], ["user", "", "salary_self"]);
  assert.equal(ask(raw("s2", "Desired salary", "text", [], { required: false }), { salary: { answer: "", data: { mode: "self" }, expired: false } }, ctx).kind, "skip");
  // no posted range at all: the user's figure still fills; the default leaves it to the user as before
  assert.equal(ask(q, { salary: { answer: "", data: { mode: "fixed", min: 90000, max: 95000, period: "year" }, expired: false } }, {}).value, "90000-95000");
  assert.equal(ask(q, undefined, {}).kind, "user");
  // a salary list: no option is picked from a figure
  assert.equal(ask(raw("s3", "Desired salary", "select", ["$100k-$120k", "$120k-$140k"]), { salary: { answer: "", data: { mode: "fixed", min: 125000, period: "year" }, expired: false } }, ctx).hint?.code, "memory_option");
  assert.equal(ask(raw("s4", "Current salary"), { salary: { answer: "", data: { mode: "fixed", min: 125000, period: "year" }, expired: false } }, ctx).hint?.code, "memory_salary_current");
});
