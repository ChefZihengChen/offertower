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
import { ANSWER_NAMES } from "../src/components/guard-text.ts";
import { answerStore, catOf, CATS, cleanSalary, dayInSaid, EXPIRES_DAYS, handoffSettingsHash, isoDay, isPastPay, NEVER, NEVER_NOTE, plainYesNo, recognizeAnswer, recognizeAnswers, salaryFill, salaryText, sentenceOf, startAnswerOk, yesNo } from "../src/lib/answers.ts";
import { classify, forModel, withCheck, withoutPlans } from "../src/lib/form.ts";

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
  night_shift: ["Are you able to work night shifts?", "Are you willing to work nights?", "Are you willing to work overnight shifts as needed?"],
  weekend_work: ["Are you available to work weekends?", "Are you willing to work on weekends as needed?", "Are you able to work weekend shifts?"],
  return_school: ["Will you be returning to school after this internship?", "Do you plan to return to school after the internship?", "Are you planning to return to school in the fall?",
    "Are you returning to school after your internship?", "Will you be going back to school after the summer?",
    "Do you plan to return to school after the internship ends?", "Do you plan to return to school after your internship ends?"],
  full_time: ["Are you available to work full-time?", "Are you available for full time employment?", "Are you looking for a full-time position?", "Are you willing to work full time hours?",
    "Are you available to work full-time during the internship?"],
  part_time: ["Are you available to work part-time?", "Are you looking for a part time role?"],
  onsite: ["Are you willing to work on-site?", "Are you able to work in the office?", "Are you willing to work in person?"],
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
  // "nights and weekends" asks two kinds at once: no single kind, both of the two
  for (const l of ["Are you able to work nights and weekends?", "Are you willing to work nights and/or weekends?", "Are you able to work overnight shifts and weekends?"]) {
    assert.deepEqual(recognizeAnswers(l), ["night_shift", "weekend_work"], l);
    assert.equal(recognizeAnswer(l), null, l);
  }
  // evenings and holidays are neither kind: alone or among the others, the question is not answered from the saved ones
  for (const l of ["Can you work evenings?", "Will you be able to work holidays?", "Are you willing to work weekends and holidays?", "Are you able to work nights, weekends and holidays?", "Are you willing to work evenings and/or weekends?"]) {
    assert.deepEqual(recognizeAnswers(l), ["other_shift"], l);
    assert.equal(recognizeAnswer(l), "other_shift", l);
  }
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
    "Are you willing to work in the office full-time?", "Are you willing to work on-site full time?", "Are you open to a hybrid work schedule?", "Are you willing to work hybrid?",
    "Do you plan to return to work after the internship ends?", "Will you return to the office after the internship ends?",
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

test("a list takes only an option that says exactly Yes or No: one with a condition added is the user's", () => {
  const MEMY = { relocate: { answer: "Yes", data: null, expired: false }, travel: { answer: "No", data: null, expired: false }, start_date: { answer: "June 1, 2027", data: null, expired: false } };
  const pick = (label, options, mem = MEMY) => classify([{ id: "o1", label, type: "select", required: true, options, section: "" }], { ...K, memory: mem }, {})[0];
  const rel = "Are you willing to relocate?";
  for (const opts of [["Yes, anywhere in the US", "Only within my current state", "No"], ["Yes, within the US only", "No"], ["Yes, but only to the West Coast", "No"], ["Yes, if the company pays for it", "No"], ["Maybe", "No"]]) {
    const x = pick(rel, opts);
    assert.deepEqual([opts[0], x.kind, x.value, x.hint?.code], [opts[0], "user", "", "memory_option"], "no exact Yes in the list: left to the user");
  }
  for (const [opts, want] of [[["Yes", "No"], "Yes"], [["yes", "no"], "yes"], [["Yes.", "No."], "Yes."], [["Yes, I am willing", "No"], "Yes, I am willing"], [["Yes - anywhere in the US", "Yes", "No"], "Yes"], [["Yes", "Yes, with conditions"], "Yes"]]) {
    const x = pick(rel, opts);
    assert.deepEqual([opts.join("|"), x.value], [opts.join("|"), want]);
  }
  assert.equal(pick("Are you willing to travel?", ["No", "No, not at all", "Yes"]).value, "No", "the plain No, not the longer one");
  assert.equal(pick("Are you willing to travel?", ["No, I do not travel for personal reasons", "Yes"]).kind, "user");
  // a list of days is not guessed at either
  assert.equal(pick("What is your earliest start date?", ["Immediately", "Within two weeks", "June 1, 2027"]).value, "June 1, 2027", "the same words");
  assert.equal(pick("What is your earliest start date?", ["Immediately", "Within two weeks"]).kind, "user");
  assert.equal(pick("What is your earliest start date?", ["Immediately", "June 1, 2027 or later"]).kind, "user", "not exactly the day");
});

test("an AI saves a yes or no only from a plain yes or no to this question, the same way as its answer; anything else is turned away", () => {
  // [kind, what the user said, the answer the AI sends]
  const turnedAway = [["relocate", "德州除外", "Yes"], ["relocate", "看具体情况", "Yes"], ["relocate", "公司报销就行", "Yes"], ["relocate", "Yes, not Texas", "Yes"], ["relocate", "湾区可以", "Yes"],
    ["night_shift", "周末可以，夜班不行", "Yes"], ["night_shift", "周末可以，夜班不行", "No"], ["weekend_work", "周末可以，夜班不行", "No"], ["night_shift", "周末可以上班", "Yes"], ["weekend_work", "夜班不行", "No"], ["relocate", "愿意搬到湾区", "Yes"], ["relocate", "湾区可以，其他地方就算了", "Yes"], ["relocate", "Bay Area or Seattle is fine", "Yes"],
    ["relocate", "应该可以吧", "Yes"], ["relocate", "我想留在西雅图", "Yes"], ["relocate", "不愿意搬家", "Yes"], ["relocate", "愿意搬", "No"],
    // the old list of condition words, still turned away
    ["relocate", "I can relocate, but only to the Bay Area", "Yes"], ["relocate", "yes, as long as it is in California", "Yes"], ["relocate", "Yes except for New York", "Yes"], ["relocate", "it depends on the city", "Yes"],
    ["relocate", "only if they pay for the move", "Yes"], ["relocate", "sure, unless the pay is low", "Yes"], ["relocate", "maybe", "Yes"], ["travel", "I am willing to travel up to 25% of the time", "Yes"], ["relocate", "yes within the US", "Yes"],
    ["relocate", "愿意搬到湾区或西雅图，别的不行", "Yes"], ["relocate", "愿意，但是只去加州", "Yes"], ["relocate", "只愿意在美国境内", "Yes"], ["relocate", "愿意，除了纽约", "Yes"], ["relocate", "如果给搬家费就愿意", "Yes"],
    ["relocate", "要看城市", "Yes"], ["relocate", "不一定，也许可以", "Yes"], ["travel", "可以出差，不过最好少一点", "Yes"],
    // another topic, nothing said, no direction, a "yes" for a "no"
    ["relocate", "可以出差", "Yes"], ["travel", "", "Yes"], ["travel", "出差", "Yes"], ["travel", "please", "Yes"], ["travel", "yes", "No"], ["travel", "no", "Yes"], ["travel", "yes", "maybe"], ["travel", "yes no", "Yes"]];
  for (const [kind, said, answer] of turnedAway) assert.equal(plainYesNo(kind, said, answer), false, `${kind} | ${said} | ${answer}`);
  const kept = [["relocate", "可以", "Yes"], ["relocate", "可以啊没问题", "Yes"], ["relocate", "愿意", "Yes"], ["relocate", "愿意搬家", "Yes"], ["relocate", "愿意，哪里都行", "Yes"], ["relocate", "都可以", "Yes"], ["relocate", "yes", "Yes"],
    ["relocate", "yes sure", "Yes"], ["relocate", "Yes, anywhere", "Yes"], ["relocate", "sure, no problem", "Yes"], ["relocate", "I'm willing to relocate", "Yes"], ["relocate", "不愿意", "No"], ["relocate", "no", "No"], ["relocate", "不行", "No"],
    ["relocate", "不愿意搬家", "No"], ["return_school", "是的，实习完要回学校", "Yes"], ["return_school", "不回学校了", "No"],
    ["relocate", "Yes, I am willing to relocate", "Yes"], ["relocate", "No, I do not want to relocate", "No"], ["travel", "I can travel", "Yes"], ["travel", "可以出差", "Yes"], ["return_school", "I will not go back to school", "No"],
    ["travel", "No travel please", "No"], ["own_car", "Yes, I have a car", "Yes"], ["night_shift", "可以，夜班周末都行", "Yes"], ["weekend_work", "可以，夜班周末都行", "Yes"], ["night_shift", "夜班可以", "Yes"], ["weekend_work", "周末可以上班", "Yes"], ["remote", "愿意远程", "Yes"], ["full_time", "yes, full-time", "Yes"],
    // the plain answer to "每张表都答是，还是都答否？", for any yes-or-no question
    ...["都答是", "每张表都答是", "全部答是", "每次都答是", "都选是", "都填是", "答是", "都答是吧", "都答“是”", "都答是，谢谢", "都是 yes", "都 yes", "yes to all", "yes for every form", "Yes, always", "every form yes", "always yes", "yes", "是"]
      .flatMap((s) => ["relocate", "travel", "night_shift", "weekend_work", "return_school", "onsite"].map((k) => [k, s, "Yes"])),
    ...["都答否", "always no", "都答不愿意", "否", "都否", "都不", "不", "no"].flatMap((s) => ["relocate", "night_shift", "return_school"].map((k) => [k, s, "No"])),
    // back to school: 回 / 不回 / 要回学校 / 不回去
    ["return_school", "回", "Yes"], ["return_school", "不回", "No"], ["return_school", "要回学校", "Yes"], ["return_school", "不回去", "No"], ["return_school", "4 回", "Yes"], ["return_school", "会回去", "Yes"],
    ["return_school", "要回去继续读", "Yes"], ["return_school", "I'll go back to school", "Yes"], ["return_school", "yes, I will return to school", "Yes"], ["return_school", "不回学校了", "No"], ["return_school", "要", "Yes"],
    // with the number of the question in front
    ["relocate", "3 愿意", "Yes"], ["relocate", "3. 可以", "Yes"], ["relocate", "3、愿意搬家", "Yes"], ["travel", "2) 不行", "No"],
    ["relocate", "没意见", "Yes"], ["relocate", "Yes, I'm willing to relocate anywhere in the US", "Yes"]];
  for (const [kind, said, answer] of kept) assert.equal(plainYesNo(kind, said, answer), true, `${kind} | ${said} | ${answer}`);
});

test("more yes-or-no words turned away: double no, doubts, a driver who has no license, 'all the time', 'ok', and a number that is a quantity", () => {
  const away = [["relocate", "不是不愿意", "Yes"], ["relocate", "不是不愿意", "No"], ["relocate", "I'm not unwilling", "Yes"], ["relocate", "not unwilling", "Yes"], ["relocate", "不会不愿意", "Yes"], ["relocate", "没有不愿意", "No"],
    ["return_school", "不是不回学校", "No"], ["return_school", "不是不回学校", "Yes"], ["driver_license", "I can drive", "Yes"], ["driver_license", "我会开车", "Yes"], ["onsite", "I can not work in the office all the time", "No"],
    ["onsite", "I can work in the office all the time", "Yes"], ["onsite", "yes any time", "Yes"], ["relocate", "ok", "Yes"], ["relocate", "还行", "Yes"], ["relocate", "不一定", "Yes"], ["relocate", "not sure", "No"],
    ["relocate", "还没想好", "No"], ["relocate", "可以不搬", "Yes"], ["relocate", "可以不搬", "No"], ["relocate", "no problem", "No"], ["relocate", "没问题", "No"], ["relocate", "yes, not for a while", "Yes"],
    ["relocate", "no, I am open to it", "No"], ["relocate", "No, I'd rather stay", "No"], ["travel", "25% travel", "Yes"], ["travel", "25 percent travel", "Yes"], ["travel", "5 days a year", "Yes"],
    ["return_school", "还要读书吗", "Yes"], ["return_school", "回，明年还要上学", "Yes"], ["relocate", "要去哪里", "Yes"], ["relocate", "3", "Yes"], ["relocate", "3 湾区可以", "Yes"]];
  for (const [k, s, a] of away) assert.equal(plainYesNo(k, s, a), false, `${k} | ${s} | ${a}`);
  const kept = [["driver_license", "有驾照", "Yes"], ["driver_license", "Yes, I have a valid driver's license", "Yes"], ["driver_license", "没有驾照", "No"], ["driver_license", "yes", "Yes"],
    ["onsite", "yes, I can work in the office", "Yes"], ["onsite", "不能到办公室", "No"], ["own_car", "有车", "Yes"], ["own_car", "没有车", "No"]];
  for (const [k, s, a] of kept) assert.equal(plainYesNo(k, s, a), true, `${k} | ${s} | ${a}`);
});

test("nights and weekends are two kinds: each is saved and filled on its own; a question that asks both is filled only when both say the same", () => {
  assert.deepEqual(CATS.map((c) => c.key).filter((k) => /night|weekend/.test(k)), ["night_shift", "weekend_work"]);
  assert.equal(CATS.some((c) => c.key === "night_weekend"), false);
  const yes = { answer: "Yes", data: null, expired: false }, no = { answer: "No", data: null, expired: false };
  const weekendOnly = { weekend_work: yes }, nightNo = { night_shift: no };
  const fill = (label, mem) => ask(raw("w", label, "select", ["Yes", "No"]), mem);
  // "weekends can work" does not answer the night-shift question, and "no nights" does not answer the weekend one
  for (const l of ["Are you able to work night shifts?", "Are you willing to work nights?"]) { const x = fill(l, weekendOnly); assert.deepEqual([x.kind !== "profile", x.value, x.source !== "memory"], [true, "", true], l); }
  for (const l of ["Are you willing to work weekends?", "Are you available to work weekends?"]) { const x = fill(l, nightNo); assert.deepEqual([x.kind !== "profile", x.value, x.source !== "memory"], [true, "", true], l); }
  assert.equal(fill("Are you willing to work weekends?", weekendOnly).value, "Yes");
  assert.equal(fill("Are you able to work night shifts?", nightNo).value, "No");
  // both asked at once
  const both = "Are you able to work nights and weekends?";
  assert.deepEqual([fill(both, { night_shift: yes, weekend_work: yes }).value, fill(both, { night_shift: yes, weekend_work: yes }).source], ["Yes", "memory"]);
  assert.equal(fill(both, { night_shift: no, weekend_work: no }).value, "No");
  for (const m of [weekendOnly, nightNo, { night_shift: yes, weekend_work: no }, { night_shift: yes, weekend_work: { ...yes, expired: true } }]) {
    const x = fill(both, m);
    assert.deepEqual([x.kind, x.value, x.hint?.code], ["user", "", "memory_both"], JSON.stringify(m));
  }
  // nothing saved for either: as before (no hint from here)
  assert.notEqual(fill(both, {}).hint?.code, "memory_both");
  // each saves its own words: "weekends are fine" cannot be the saved night-shift answer, and "nights and weekends are fine" may be both
  assert.equal(plainYesNo("night_shift", "周末可以上班", "Yes"), false);
  assert.equal(plainYesNo("night_shift", "夜班周末都可以", "Yes"), true);
  assert.equal(plainYesNo("weekend_work", "夜班周末都可以", "Yes"), true);
});

test("a start date that is a phrase is saved only when the user's words are just that phrase; a month needs the same year and month", () => {
  const T = "2026-12-20";
  const ok = (a, s) => assert.equal(startAnswerOk(a, s, T).ok, true, `${a} <- ${s}`);
  const no = (a, s) => assert.equal(startAnswerOk(a, s, T).ok, false, `${a} <- ${s}`);
  ok("Immediately", "随时可以"); ok("Immediately", "尽快"); ok("Immediately", "我可以马上到岗"); ok("As soon as possible", "尽快"); ok("Immediately", "ASAP, thanks"); ok("Immediately", "I can start immediately");
  ok("Two weeks after an offer", "录用后两周"); ok("Two weeks after an offer", "拿到offer后两周"); ok("2 weeks notice", "提前两周通知"); ok("2 weeks notice", "two weeks");
  no("As soon as possible", "毕业后尽快"); no("Anytime", "6 月以后随时可以"); no("Immediately", "6 月以后随时可以"); no("Immediately", "不能马上，要等五月"); no("Immediately", "随时都可能变，先别填");
  no("Two weeks after an offer", "两周后要考试，考完再说"); no("Two weeks after an offer", "两周后"); no("Immediately", "毕业后立刻"); no("Immediately", "after graduation, asap"); no("Immediately", "I can start immediately if the visa is done");
  no("Immediately", "两周"); no("Two weeks after an offer", "尽快");
  // a month: the same year and month; "明年一月" counts from today
  ok("January 2027", "明年一月"); ok("January 2027", "2027 年 1 月"); ok("January 2027", "Jan 2027");
  no("January 2027", "今年一月"); no("January 2026", "明年一月"); no("February 2027", "明年一月"); no("January 2027", "一月");
  // a full day with more than the day in the words is a condition
  ok("May 20, 2027", "最早 2027 年 5 月 20 号"); ok("May 20, 2027", "I can start on May 20, 2027"); ok("June 1, 2027", "明年六月一号");
  no("May 20, 2027", "5月20号以后不行，之前可以"); no("May 20, 2027", "May 20, 2027, if the visa is done"); no("May 20, 2027", "May 20, 2027 or June 1, 2027"); no("June 1, 2027", "明年六月");
});

test("a start date: a day written the usual ways in the words", () => {
  const ok = [["2027-05-20", "最早 2027 年 5 月 20 号"], ["2027-05-20", "2027年5月20日可以到岗"], ["2027-05-20", "I can start on 5/20/2027"], ["2027-05-20", "May 20, 2027"], ["2027-05-20", "I could start May 20th, 2027."],
    ["2027-05-20", "20 May 2027"], ["2027-05-20", "starting 2027-05-20"], ["2027-05-20", "2027/5/20"], ["2027-05-20", "5 月 20 号到岗"], ["2027-05-20", "I can start May 20"], ["2027-01-05", "Jan 5, 2027"], ["2027-06-01", "6/1/2027 or so"],
    ["2027-05-20", "五月二十号"], ["2027-05-20", "二〇二七年五月二十日"], ["2027-06-01", "六月一号"], ["2027-01-05", "1/5/27"], ["2027-05-31", "五月三十一号"]];
  for (const [day, said] of ok) assert.equal(dayInSaid(day, said), true, `${day} <- ${said}`);
  const no = [["2027-01-05", "最早 2027 年 5 月 20 号"], ["2027-05-20", "最早 2026 年 5 月 20 号"], ["2027-05-20", "May 21, 2027"], ["2027-05-20", "I can start in May 2027"], ["2027-05-20", "尽快"], ["2027-05-20", "5/21/2027"],
    ["2027-05-20", "20 million"], ["2027-05-20", "录用后两周"], ["2027-05-20", "二〇二六年五月二十日"], ["2027-05-20", "五月二十一号"]];
  for (const [day, said] of no) assert.equal(dayInSaid(day, said), false, `${day} <- ${said}`);
  // a day with no year in the words is only the NEXT such day from today
  assert.equal(dayInSaid("2027-05-20", "5月20号", "2026-12-20"), true);
  assert.equal(dayInSaid("2028-05-20", "5月20号", "2026-12-20"), false, "not the next one");
  assert.equal(dayInSaid("2026-05-20", "5月20号", "2026-12-20"), false, "already gone");
  assert.equal(dayInSaid("2026-12-20", "12月20号", "2026-12-20"), true, "today is the next one");
  assert.equal(dayInSaid("2027-12-20", "12月20号", "2026-12-20"), false);
});

test("the AI's start date: a full day in the user's words, a plain phrase they also said, or a month and year they named; every way of writing goes through the same check", () => {
  const T = "2026-12-20";
  const ok = (answer, said, want) => { const r = startAnswerOk(answer, said, T); assert.equal(r.ok, true, `${answer} <- ${said}: ${JSON.stringify(r)}`); assert.equal(r.answer, want, `${answer} <- ${said}`); };
  const no = (answer, said) => assert.equal(startAnswerOk(answer, said, T).ok, false, `${answer} <- ${said}`);
  // a day: written any usual way in the answer, it is stored one way, and must be in the words
  ok("June 1, 2027", "I can start on June 1, 2027", "June 1, 2027");
  ok("2027-05-20", "五月二十号", "May 20, 2027");
  ok("May 20, 2027", "二〇二七年五月二十日", "May 20, 2027");
  ok("June 1, 2027", "六月一号", "June 1, 2027");
  ok("5 January 2027", "1/5/27", "January 5, 2027");
  ok("2027/1/5", "Jan 5, 2027", "January 5, 2027");
  ok("1/5/27", "5 January 2027", "January 5, 2027");
  ok("Jan 5, 2027", "Jan 5", "January 5, 2027");
  no("5 January 2027", "最早 2027 年 5 月 20 号");
  no("2027/1/5", "Jan 6, 2027");
  no("1/5/27", "5月20号");
  no("May 20, 2028", "5月20号");      // not the next one
  no("May 20, 2026", "5月20号");      // gone
  no("Jan 5", "Jan 5");               // no year in the answer: a full day is needed
  no("May 20, 2027 or June 1, 2027", "May 20, 2027 or June 1, 2027");
  // a plain phrase only when the words say the same
  ok("Immediately", "尽快", "Immediately");
  ok("Immediately", "I can start right away", "Immediately");
  ok("As soon as possible", "ASAP please", "As soon as possible");
  ok("Two weeks after an offer", "录用后两周", "Two weeks after an offer");
  ok("2 weeks notice", "two weeks notice", "2 weeks notice");
  no("Immediately", "录用后两周");
  no("Two weeks after an offer", "我可以马上到岗");
  no("Two weeks after an offer", "12 weeks");
  no("Immediately", "after graduation");
  no("After graduation", "after graduation");   // not in the list
  no("Soon", "soon");
  no("Flexible", "我比较灵活");
  // a month and year only when the words name the same
  ok("January 2027", "Jan 2027", "January 2027");
  ok("January 2027", "2027年1月", "January 2027");
  ok("2027-01", "January 2027", "January 2027");
  no("January 2027", "Jan");
  no("January 2027", "February 2027");
  no("January 2027", "1月");
});

test("a start day that has gone by is not filled in, and is shown as expired", async () => {
  await reset();
  await store.set(U, "start_date", { answer: "January 5, 2020", expires_on: "none" }, undefined, "user", undefined, "UTC");
  const m = (await store.forForm(U, "UTC")).start_date;
  assert.equal(m.expired, true);
  const it = await one("start_date");
  assert.deepEqual([it.expired, it.expires_on], [true, "2020-01-05"]);
  const x = classify([{ id: "d1", label: "What is your earliest start date?", type: "text", required: true, options: [], section: "" }], { ...K, memory: { start_date: m } }, {})[0];
  assert.deepEqual([x.kind, x.value, x.hint?.code], ["user", "", "memory_expired"]);
  await reset();
});

test("the extension's panel link goes to Your answers when a saved answer fills the form and nothing there is the standard answers' own", () => {
  const memory = { source: "memory", section: "", hint: { code: "memory" } };
  assert.equal(handoffSettingsHash([{ source: "full" }, memory]), "your-answers");
  assert.equal(handoffSettingsHash([memory, { source: "sponsor" }]), "form-answers");
  assert.equal(handoffSettingsHash([memory, { source: "authorized" }]), "form-answers");
  assert.equal(handoffSettingsHash([memory, { source: "", section: "EEO" }]), "form-answers");
  assert.equal(handoffSettingsHash([memory, { source: "", section: "Demographic" }]), "form-answers");
  assert.equal(handoffSettingsHash([memory, { source: "x", hint: { code: "legal" } }]), "form-answers");
  assert.equal(handoffSettingsHash([memory, { source: "x", hint: { code: "voluntary_option" } }]), "form-answers");
  assert.equal(handoffSettingsHash([{ source: "full" }]), "form-answers", "nothing saved was used");
  assert.equal(handoffSettingsHash([]), "form-answers");
});

test("the expected salary goes into a text or number box only: a yes or no, or a list, is not asked for a figure, whatever the choice", () => {
  const ctx = { pay: { min: 100000, max: 140000, period: "year", currency: "USD" }, country: "US" };
  const modes = [undefined, { salary: { answer: "", data: { mode: "default" }, expired: false } }, { salary: { answer: "", data: { mode: "fixed", min: 125000, period: "year" }, expired: false } }, { salary: { answer: "", data: { mode: "self" }, expired: false } }];
  const yn = [raw("y1", "Is your expected salary within the posted range?", "select", ["Yes", "No"]), raw("y2", "Is your expected salary within the posted range?", "text"),
    raw("y3", "Does the salary range work for you?", "select", ["Yes", "No"]), raw("y4", "Are you comfortable with the posted compensation?", "text"), raw("y5", "Expected salary range acceptable?", "select", ["Yes", "No"])];
  for (const r of yn) for (const m of modes) {
    const x = ask(r, m, ctx);
    assert.equal(x.value, "", `${r.label} / ${JSON.stringify(m)}`);
    assert.notEqual(x.kind, "profile", r.label);
    assert.notEqual(x.source, "memory", r.label);
  }
  // the plain question in a text box is still answered as before
  assert.equal(ask(raw("t1", "Expected salary"), undefined, ctx).value, "110000");
  assert.equal(ask(raw("t2", "Expected salary", "number"), undefined, ctx).value, "110000");
  // a list of pay bands is not picked from
  assert.notEqual(ask(raw("t3", "Expected salary", "select", ["$100k-$120k", "$120k-$140k"]), undefined, ctx).kind, "profile");
});

test("a saved hourly figure is not typed on a yearly job (and the reverse) unless the question names its unit", () => {
  const hourly = { salary: { answer: "", data: { mode: "fixed", min: 45, max: 50, period: "hour" }, expired: false } };
  const yearly = { salary: { answer: "", data: { mode: "fixed", min: 120000, max: 130000, period: "year" }, expired: false } };
  const yearJob = { pay: { min: 100000, max: 140000, period: "year", currency: "USD" }, country: "US" }, hourJob = { pay: { min: 30, max: 40, period: "hour", currency: "USD" }, country: "US" };
  const a = ask(raw("h1", "Desired salary"), hourly, yearJob);
  assert.deepEqual([a.kind, a.value, a.hint?.code], ["user", "", "memory_salary_period"]);
  assert.equal(ask(raw("h2", "Desired salary"), hourly, hourJob).value, "$45–$50 per hour");
  const b = ask(raw("h3", "Desired salary"), yearly, hourJob);
  assert.deepEqual([b.kind, b.value, b.hint?.code], ["user", "", "memory_salary_period"]);
  assert.equal(ask(raw("h4", "Desired salary"), yearly, yearJob).value, "120000-130000");
  // the question names a unit: it is asked as it says
  assert.equal(ask(raw("h5", "Desired hourly salary"), hourly, yearJob).value, "$45–$50 per hour");
  // a job with no pay posted: as before
  assert.equal(ask(raw("h6", "Desired salary"), hourly, {}).value, "$45–$50 per hour");
  assert.deepEqual(salaryFill("Desired salary", "text", { mode: "fixed", min: 45, period: "hour" }, "year"), { code: "memory_salary_period" });
});

test("pay history and what the pay was or is are the person's: never filled", () => {
  for (const l of ["Salary history", "Compensation history", "Please provide your salary history", "What was your starting salary?", "Pay history", "Previous salary history", "What is your current base salary?",
    "What was your salary?", "How much do you make?", "How much did you earn at your last job?", "Beginning salary", "Final salary at your last employer", "Wage history"])
    assert.equal(isPastPay(l), true, l);
  for (const l of ["Salary expectations", "What are your salary expectations?", "What is your expected salary?", "What is your desired compensation?", "Minimum salary requirement", "What are your compensation requirements?", "Expected pay", "Is your expected salary within the posted range?"])
    assert.equal(isPastPay(l), false, l);
  for (const l of ["Salary history", "What was your starting salary?", "Compensation history"]) {
    for (const m of [undefined, { salary: { answer: "", data: { mode: "fixed", min: 125000, period: "year" }, expired: false } }]) {
      const x = ask(raw("ph", l), m, { pay: { min: 100000, max: 140000, period: "year", currency: "USD" }, country: "US" });
      assert.deepEqual([l, x.kind, x.value], [l, "user", ""]);
    }
  }
});

test("a figure typed against the wrong unit says so; the log names the kind by its number; the note does not say 'never remembered' twice", () => {
  const y = cleanSalary({ mode: "fixed", min: 45, max: 50, period: "year" });
  assert.equal(y.ok, false);
  assert.match(y.why, /per hour\? 按年的数字太小了，是不是按小时？/);
  const h = cleanSalary({ mode: "fixed", min: 90000, period: "hour" });
  assert.match(h.why, /是不是按年/);
  assert.equal(cleanSalary({ mode: "fixed", min: 45, max: 50, period: "hour" }).ok, true);
  // the log page names a kind from the number in the log (components/guard-text.ts keeps the names in the order of CATS)
  assert.deepEqual(ANSWER_NAMES.map((n) => n.en), CATS.map((c) => c.name.en));
  assert.deepEqual(ANSWER_NAMES.map((n) => n.zh), CATS.map((c) => c.name.zh));
  assert.doesNotMatch(NEVER_NOTE.en, /never remembered/i);
  assert.doesNotMatch(NEVER_NOTE.zh, /不会被记住/);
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

test("the pay the person hopes for is not the pay they had: starting / current / final salary EXPECTATIONS are filled as before; 'base' alone is not pay", () => {
  for (const l of ["Desired starting salary", "Expected starting salary", "Starting salary expectations", "What is your current salary expectation?", "What is your final salary expectations?", "What is your current/final salary expectation(s)?",
    "What are your current salary expectations?", "Desired base pay", "What is your base location?", "Current base location", "Base city", "Desired total comp"])
    assert.equal(isPastPay(l), false, l);
  for (const l of ["What was your starting salary?", "What is your base salary?", "Current base pay", "What do you currently earn?", "Current total comp", "CTC (current)", "What do you make?", "What did you earn at your last job?", "Current salary and desired salary"])
    assert.equal(isPastPay(l), true, l);
  const ctx = { pay: { min: 100000, max: 140000, period: "year", currency: "USD" }, country: "US" };
  const fixed = { salary: { answer: "", data: { mode: "fixed", min: 125000, period: "year" }, expired: false } };
  for (const l of ["Desired starting salary", "Starting salary expectations", "What is your current salary expectation?", "What is your final salary expectations?"]) {
    assert.equal(ask(raw("e1", l), undefined, ctx).value, "110000", `${l} (default)`);
    assert.equal(ask(raw("e2", l), fixed, ctx).value, "125000", `${l} (fixed)`);
  }
  for (const l of ["What was your starting salary?", "What do you currently earn?", "Current total comp", "CTC (current)"]) for (const m of [undefined, fixed]) {
    const x = ask(raw("e3", l), m, ctx);
    assert.deepEqual([l, x.kind, x.value], [l, "user", ""]);
  }
  // "base" in a place is not a pay: the question is not held back as one
  assert.notEqual(ask(raw("e4", "What is your base location?"), undefined, ctx).hint?.code, "memory_salary_current");
});

test("a pay question that is a list, a tick box, or asks whether the range fits is the user's under every salary choice; only a box asking for a figure is filled", () => {
  const ctx = { pay: { min: 100000, max: 140000, period: "year", currency: "USD" }, country: "US" };
  const modes = [undefined, { salary: { answer: "", data: { mode: "default" }, expired: false } }, { salary: { answer: "", data: { mode: "fixed", min: 125000, period: "year" }, expired: false } }, { salary: { answer: "", data: { mode: "self" }, expired: false } }];
  const mine = [raw("n1", "Our salary range is 100k-140k. Does this meet your expectations?", "text"), raw("n2", "Is your desired salary within the range?", "text"), raw("n3", "Are you comfortable with the posted compensation?", "text"),
    raw("n4", "Our salary range is 100k-140k. Does this meet your expectations?", "select", ["Yes", "No"]), raw("n5", "Desired salary", "select", ["$100k-$120k", "$120k-$140k"]), raw("n6", "Expected salary", "multi", []),
    raw("n7", "Desired salary", "radio", ["Under 100k", "100k+"]), raw("n8", "Is the salary range acceptable to you?", "textarea"), raw("n9", "Do you have salary expectations?", "text"), raw("n10", "Expected salary range acceptable?", "select", ["Yes", "No"])];
  for (const r of mine) for (const m of modes) {
    const x = ask(r, m, ctx);
    assert.deepEqual([r.label, r.type, x.kind, x.value], [r.label, r.type, "user", ""], JSON.stringify(m));
    assert.notEqual(x.source, "memory");
  }
  // a box that asks for a number is filled as before
  assert.equal(ask(raw("f1", "Desired salary"), undefined, ctx).value, "110000");
  assert.equal(ask(raw("f2", "What are your salary expectations?", "textarea"), undefined, ctx).value, "110000");
  assert.equal(ask(raw("f3", "Desired salary", "number"), modes[2], ctx).value, "125000");
});

test("an hourly rate is filled only on an hourly choice; a monthly or weekly one is never made from a yearly figure", () => {
  const hourly = { salary: { answer: "", data: { mode: "fixed", min: 45, max: 50, period: "hour" }, expired: false } };
  const yearly = { salary: { answer: "", data: { mode: "fixed", min: 120000, period: "year" }, expired: false } };
  const yearJob = { pay: { min: 100000, max: 140000, period: "year", currency: "USD" }, country: "US" };
  const a = ask(raw("r1", "Desired hourly rate"), hourly, { pay: { min: 30, max: 40, period: "hour", currency: "USD" }, country: "US" });
  assert.deepEqual([a.kind, a.value, a.source], ["profile", "$45–$50 per hour", "memory"]);
  assert.equal(ask(raw("r1", "Desired hourly rate"), hourly, {}).value, "$45–$50 per hour");
  const b = ask(raw("r2", "Desired hourly rate"), yearly, {});
  assert.deepEqual([b.kind, b.value, b.hint?.code], ["user", "", "memory_salary_period"]);
  const c = ask(raw("r3", "Desired hourly rate"), undefined, yearJob);
  assert.deepEqual([c.kind, c.value, c.hint?.code], ["user", "", "salary_period"], "default way: the yearly posting is not made hourly");
  for (const l of ["Desired monthly salary", "Expected salary per week", "Desired weekly pay", "Expected salary (per month)", "Desired bi-weekly salary"]) for (const m of [undefined, yearly, hourly]) {
    const x = ask(raw("m1", l), m, yearJob);
    assert.deepEqual([l, x.kind, x.value], [l, "user", ""]);
  }
  assert.equal(recognizeAnswer("When is your earliest available start date?"), "start_date");
});

test("a question about the current pay AND the expected pay is the user's; a plain request for the expectation, and a pay-frequency or skill question, are as before", () => {
  const ctx = { pay: { min: 100000, max: 140000, period: "year", currency: "USD" }, country: "US" };
  const fixed = { salary: { answer: "", data: { mode: "fixed", min: 125000, period: "year" }, expired: false } };
  for (const l of ["Current and expected salary", "Current/Expected salary", "Current & desired compensation", "Present and desired pay", "Previous and expected salary", "Last and expected salary", "Most recent and desired salary",
    "Expected and current salary", "Desired / current CTC", "Current salary and expected salary", "What is your current and expected salary?"]) {
    assert.equal(isPastPay(l), true, l);
    for (const m of [undefined, fixed]) { const x = ask(raw("cx", l), m, ctx); assert.deepEqual([l, x.kind, x.value], [l, "user", ""]); }
  }
  // still the expectation, filled as before
  for (const l of ["What is your current salary expectation?", "Desired starting salary", "Expected salary", "Current salary expectations"]) {
    assert.equal(isPastPay(l), false, l);
    assert.equal(ask(raw("ce", l), undefined, ctx).value, "110000", l);
  }
  // "can you share" asks for the figure; a pay-frequency question is not a salary; a skill question is the AI's
  assert.equal(ask(raw("sh", "Can you please share your salary expectations?"), undefined, ctx).value, "110000");
  assert.equal(ask(raw("sh2", "Could you provide your desired salary?", "textarea"), fixed, ctx).value, "125000");
  assert.equal(ask(raw("sh3", "Can you share whether our salary range works for you?"), fixed, ctx).kind, "user");
  for (const l of ["Preferred pay frequency", "Preferred pay method", "Preferred pay schedule", "Expected pay frequency"]) { const x = ask(raw("pf", l), undefined, ctx); assert.notEqual(x.kind, "profile", l); assert.equal(x.value, "", l); }
  const skill = ask(raw("sk", "Do you have experience with compensation planning?", "text"), undefined, ctx);
  assert.deepEqual([skill.kind, skill.value], ["ai", ""]);
});

test("the 'common answers' list of the materials page follows the same rule: an hourly figure on a yearly job is not shown", async () => {
  // (the same salaryFill, given the posting's own unit; the page itself is read in answers-flow.test.mjs)
  assert.deepEqual(salaryFill("Desired salary", "text", { mode: "fixed", min: 45, max: 50, period: "hour" }, "year"), { code: "memory_salary_period" });
  assert.deepEqual(salaryFill("Desired salary", "text", { mode: "fixed", min: 120000, period: "year" }, "hour"), { code: "memory_salary_period" });
  assert.deepEqual(salaryFill("Desired salary", "text", { mode: "fixed", min: 45, period: "hour" }, "hour"), { value: "$45 per hour" });
});

test("a refused salary says why, in both languages, for each way it can be wrong", () => {
  const why = (input) => { const r = cleanSalary(input); assert.equal(r.ok, false, JSON.stringify(input)); return r.whyL; };
  assert.match(why({ mode: "fixed", min: 45, period: "year" }).zh, /太小了，是不是按小时/);
  assert.match(why({ mode: "fixed", min: 45, period: "year" }).en, /too small for a year/);
  assert.match(why({ mode: "fixed", min: 9000000, period: "year" }).zh, /太大了/);
  assert.match(why({ mode: "fixed", min: 90000, period: "hour" }).zh, /是不是按年/);
  assert.match(why({ mode: "fixed", min: 130000, max: 120000, period: "year" }).zh, /最高不能比最低小/);
  assert.match(why({ mode: "fixed", min: 130000, max: 120000, period: "year" }).en, /"To" must not be less than "From"/);
  assert.match(why({ mode: "fixed", min: "", max: "", period: "year" }).zh, /请填一个数字/);
  assert.match(why({ mode: "fixed", min: "lots", period: "year" }).zh, /只能填数字/);
  assert.match(why({ mode: "fixed", min: 0, period: "year" }).zh, /大于 0/);
  assert.match(why({ mode: "fixed", min: 100000 }).zh, /按年还是按小时/);
  for (const w of [{ mode: "fixed", min: 45, period: "year" }, { mode: "fixed", min: "", period: "year" }]) { const r = cleanSalary(w); assert.match(r.why, /[A-Za-z]/); assert.match(r.why, /[\u4e00-\u9fff]/, "the AI gets both in one line"); }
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
  // the user saves what the AI had saved: it is the user's now (the AI's step cannot take it back any more)
  assert.deepEqual([same.ok, same.unchanged, same.item.version, same.item.by], [true, undefined, 2, "user"]);
  const b = await store.set(U, "relocate", { answer: "No" }, 2, "user", undefined, "UTC");
  assert.deepEqual([b.ok, b.item.answer, b.item.by, b.item.version, b.item.said], [true, "No", "user", 3, null]);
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
  // a start date far off is not stale before the day it names: the later of that day and the 90 days
  assert.deepEqual([fresh.item.expired, fresh.item.expires_on], [false, "2027-06-01"]);
  const near = await store.set(U, "start_date", { answer: "2026-12-30" }, fresh.item.version, "user", undefined, "UTC");
  assert.equal(near.item.expires_on, plus(EXPIRES_DAYS), "a near day: the 90 days");
  const far = await store.set(U, "start_date", { answer: "2031-01-15" }, near.item.version, "user", undefined, "UTC");
  assert.equal(far.item.expires_on, "2031-01-15");
  // the return-to-school answer is always the 90 days
  assert.equal((await store.set(U, "return_school", { answer: "Yes" }, 1, "user", undefined, "UTC")).item.expires_on, plus(EXPIRES_DAYS));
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
  assert.equal(ask(raw("s3", "Desired salary", "select", ["$100k-$120k", "$120k-$140k"]), { salary: { answer: "", data: { mode: "fixed", min: 125000, period: "year" }, expired: false } }, ctx).hint?.code, "salary_question");
  assert.equal(ask(raw("s4", "Current salary"), { salary: { answer: "", data: { mode: "fixed", min: 125000, period: "year" }, expired: false } }, ctx).hint?.code, "memory_salary_current");
});

test("the same answer said again: the AI's new words replace the saved words; a user's save of the AI's own value makes it the user's", async () => {
  await reset();
  const a = await store.set(U, "travel", { answer: "Yes" }, undefined, "ai", "愿意出差", "UTC");
  assert.deepEqual([a.item.said, a.item.version, a.item.by], ["愿意出差", 1, "ai"]);
  // same words: nothing new
  const same = await store.set(U, "travel", { answer: "Yes" }, 1, "ai", "愿意出差", "UTC");
  assert.deepEqual([same.unchanged, same.item.version], [true, 1]);
  // the same answer in other words of the user: the saved words follow
  const b = await store.set(U, "travel", { answer: "Yes" }, 1, "ai", "yes, I can travel", "UTC");
  assert.deepEqual([b.unchanged, b.item.said, b.item.version, b.item.by], [undefined, "yes, I can travel", 2, "ai"]);
  // the AI says the user's own value again: it stays the user's
  const u = await store.set(U, "relocate", { answer: "No" }, undefined, "user", undefined, "UTC");
  const again = await store.set(U, "relocate", { answer: "No" }, u.item.version, "ai", "不愿意搬家", "UTC");
  assert.deepEqual([again.unchanged, again.item.by, again.item.version], [true, "user", 1]);
  // the user saves exactly what the AI had: it is theirs now (a later "take back the AI's step" must leave it)
  const mine = await store.set(U, "travel", { answer: "Yes" }, 2, "user", undefined, "UTC");
  assert.deepEqual([mine.unchanged, mine.item.by, mine.item.version, mine.item.said], [undefined, "user", 3, null]);
  const twice = await store.set(U, "travel", { answer: "Yes" }, 3, "user", undefined, "UTC");
  assert.equal(twice.unchanged, true, "the user's own, again: nothing new");
  await reset();
});

// ------------------------------------------------------------------------------------------------ round 4: words of range, evenings and holidays

const YN_KINDS = CATS.filter((c) => c.kind === "yesno").map((c) => c.key);
test("a word of range or frequency makes a partial answer: it is accepted only inside a fixed standing answer, never beside a no or a yes", () => {
  const partial = [["weekend_work", "I can't work every weekend", "No"], ["weekend_work", "不能所有周末都上班", "No"], ["remote", "不想全远程", "No"], ["onsite", "不能全坐班", "No"],
    ["travel", "不能每次都出差", "No"], ["travel", "not always", "No"], ["weekend_work", "not every weekend", "No"], ["travel", "I can travel but not always", "Yes"]];
  for (const [k, s, a] of partial) assert.equal(plainYesNo(k, s, a), false, `${k} | ${s} | ${a}`);
  const fixedYes = ["都答是", "那就都答是吧", "每张表都答是", "全部答是", "全都选是", "每次都填是", "哪里都行", "都可以", "都愿意", "always yes", "yes to all", "yes for every form", "yes for each form", "Yes, always", "anywhere", "每张表都答 是"];
  const fixedNo = ["都答否", "每张表都答否", "全部答否", "一律不", "都不愿意", "都不行", "always no", "no to all", "no for every form", "no for all forms", "no, always"];
  for (const k of YN_KINDS) {
    for (const s of fixedYes) assert.equal(plainYesNo(k, s, "Yes"), true, `${k} | ${s} | Yes`);
    for (const s of fixedNo) assert.equal(plainYesNo(k, s, "No"), true, `${k} | ${s} | No`);
    for (const s of fixedYes) assert.equal(plainYesNo(k, s, "No"), false, `${k} | ${s} | No (wrong way)`);
  }
});

test("combination: every {negation} x {range word} x {topic} and every {positive} x {condition word} is turned away, in Chinese and English", () => {
  const TOPIC = { relocate: ["relocate", "搬家"], travel: ["travel", "出差"], night_shift: ["nights", "夜班"], weekend_work: ["weekends", "周末"], return_school: ["go back to school", "回学校"],
    full_time: ["full time", "全职"], part_time: ["part time", "兼职"], onsite: ["in the office", "坐班"], remote: ["remotely", "远程"], driver_license: ["license", "驾照"], own_car: ["car", "车"] };
  const NEG_EN = ["I can't", "I cannot", "I do not want to", "I won't", "no, I can't", "not"], NEG_ZH = ["不能", "不想", "不愿意", "不会", "没法", "不"];
  const RANGE_EN = ["every", "each", "all", "always", "all the time", "any", "whenever", "anywhere", "everywhere", "full", "fully"];
  const RANGE_ZH = ["每", "每次", "所有", "全部", "全", "都", "一直", "总是", "任何", "随时", "完全", "全程"];
  const COND_EN = ["but", "if", "unless", "only", "except", "when", "as long as", "depends", "maybe", "probably", "sometimes", "for now", "after graduation", "if paid", "within the US", "in California", "up to 25%"];
  const COND_ZH = ["但是", "如果", "除非", "只", "除了", "看情况", "应该", "也许", "有时", "暂时", "毕业后", "给钱的话", "只在加州", "最多", "不过", "要看"];
  const POS_EN = ["I can", "yes, I can", "I am willing to", "sure,"], POS_ZH = ["可以", "愿意", "能", "是的，可以"];
  let n = 0;
  for (const k of YN_KINDS) for (const [en, zh] of [TOPIC[k]]) {
    for (const neg of NEG_EN) for (const r of RANGE_EN) { n++; assert.equal(plainYesNo(k, `${neg} ${r} ${en}`, "No"), false, `${k} | ${neg} ${r} ${en}`); assert.equal(plainYesNo(k, `${neg} ${en} ${r}`, "No"), false, `${k} | ${neg} ${en} ${r}`); }
    for (const neg of NEG_ZH) for (const r of RANGE_ZH) { n++; assert.equal(plainYesNo(k, `${neg}${r}${zh}`, "No"), false, `${k} | ${neg}${r}${zh}`); assert.equal(plainYesNo(k, `${neg}${zh}${r}`, "No"), false, `${k} | ${neg}${zh}${r}`); }
    for (const pos of POS_EN) for (const c of COND_EN) { n++; assert.equal(plainYesNo(k, `${pos} ${en} ${c}`, "Yes"), false, `${k} | ${pos} ${en} ${c}`); assert.equal(plainYesNo(k, `${pos} ${c} ${en}`, "Yes"), false, `${k} | ${pos} ${c} ${en}`); }
    for (const pos of POS_ZH) for (const c of COND_ZH) { n++; assert.equal(plainYesNo(k, `${pos}${zh}，${c}`, "Yes"), false, `${k} | ${pos}${zh}，${c}`); assert.equal(plainYesNo(k, `${pos}${c}${zh}`, "Yes"), false, `${k} | ${pos}${c}${zh}`); }
  }
  assert.ok(n > 2500, `only ${n} combinations`);
});

test("evenings and holidays belong to neither night shifts nor weekends: the question is the user's, and a saved answer never mentions them", () => {
  assert.deepEqual(CATS.find((c) => c.key === "weekend_work").name, { zh: "是否接受周末上班", en: "Weekends" });
  assert.deepEqual(ANSWER_NAMES[CATS.findIndex((c) => c.key === "weekend_work")], { zh: "是否接受周末上班", en: "Weekends" });
  for (const [k, s] of [["weekend_work", "节假日可以"], ["weekend_work", "周末和节假日都可以"], ["weekend_work", "holidays ok"], ["weekend_work", "yes, weekends and holidays"], ["night_shift", "傍晚可以"], ["night_shift", "晚上可以"], ["night_shift", "evenings are fine, yes"], ["night_shift", "yes to evenings and nights"], ["weekend_work", "假期可以"]])
    assert.equal(plainYesNo(k, s, "Yes"), false, `${k} | ${s}`);
  assert.equal(plainYesNo("night_shift", "夜班可以", "Yes"), true);
  assert.equal(plainYesNo("weekend_work", "周末可以", "Yes"), true);
  const mem = { night_shift: { answer: "Yes", data: null, expired: false }, weekend_work: { answer: "Yes", data: null, expired: false } };
  for (const l of ["Are you willing to work weekends and holidays?", "Can you work evenings?", "Are you able to work nights, weekends and holidays?", "Will you be able to work holidays?", "Are you willing to work evenings and/or weekends?"]) {
    const x = ask(raw("sh", l, "select", ["Yes", "No"]), mem);
    assert.deepEqual([l, x.kind, x.value, x.hint?.code], [l, "user", "", "memory_shift"]);
  }
  const text = ask(raw("sh2", "Can you work evenings?", "text"), mem);
  assert.deepEqual([text.kind, text.hint?.code], ["user", "memory_shift"]);
  // nothing saved for either: the question goes on as before (no saved-answer note)
  assert.notEqual(ask(raw("sh3", "Can you work evenings?", "select", ["Yes", "No"]), {}).hint?.code, "memory_shift");
});

test("round 4 smaller tightenings: not answering, return to school, license and car, question numbers, month-only dates, start phrases, pay words", () => {
  for (const s of ["不填", "不答", "不选", "不想答", "不用答", "不回答"]) for (const k of ["relocate", "travel", "return_school"]) assert.equal(plainYesNo(k, s, "No"), false, `${k} | ${s}`);
  for (const [k, s, a] of [["return_school", "要工作", "Yes"], ["return_school", "回去上班", "Yes"], ["driver_license", "会有驾照", "Yes"], ["driver_license", "I will get a license", "Yes"], ["own_car", "I will get a car", "Yes"], ["own_car", "会有车", "Yes"], ["travel", "1 trip, sure", "Yes"], ["travel", "1 trip", "Yes"]])
    assert.equal(plainYesNo(k, s, a), false, `${k} | ${s} | ${a}`);
  for (const [k, s, a] of [["return_school", "回去读书", "Yes"], ["return_school", "会回学校", "Yes"], ["return_school", "要回去", "Yes"], ["driver_license", "有驾照", "Yes"], ["own_car", "有车", "Yes"], ["travel", "3 愿意", "Yes"], ["travel", "3. sure", "Yes"], ["travel", "12 不行", "No"]])
    assert.equal(plainYesNo(k, s, a), true, `${k} | ${s} | ${a}`);
  const T = "2026-12-20";
  const start = (answer, said) => startAnswerOk(answer, said, T).ok;
  for (const [a, s] of [["May 20, 2027", "2 五月二十号"], ["May 20, 2027", "5 月 20 号到岗"], ["Immediately", "I'm available now"], ["Immediately", "Im available now"], ["May 20, 2027", "I'm available from May 20, 2027"],
    ["Two weeks after an offer", "拿到 offer 两周后"], ["Two weeks after an offer", "录用后 2 周"], ["Two weeks after an offer", "收到offer两周后"], ["Two weeks after an offer", "录用后两周"], ["January 2027", "明年一月"], ["January 2027", "January 2027"]])
    assert.equal(start(a, s), true, `${a} | ${s}`);
  for (const [a, s] of [["January 2027", "明年一月不行"], ["January 2027", "明年一月，除非有事"], ["January 2027", "January 2027 maybe"], ["Two weeks after an offer", "两周后"], ["Two weeks after an offer", "两周后要考试"], ["May 20, 2027", "5月20号以后不行"]])
    assert.equal(start(a, s), false, `${a} | ${s}`);
  for (const l of ["Current and expected salary", "Expected vs current salary", "Current vs. desired pay", "What are you currently making and what are your salary expectations?", "Current / desired compensation"]) assert.equal(isPastPay(l), true, l);
  for (const l of ["Current or expected degree", "Current/desired location", "Current GPA / expected GPA", "Expected graduation date", "Current or desired job title", "Desired salary", "Expected salary"]) assert.equal(isPastPay(l), false, l);
  // "rate" is not always a pay: a rate of return or a bare "target rate" is not the salary question
  for (const l of ["Expected rate of return", "Target rate", "Desired rate of return"]) assert.notEqual(classify([raw("r", l)], { ...K, memory: { salary: { answer: "", data: { mode: "fixed", min: 100000, max: 110000, period: "year" }, expired: false } } }, {})[0].value, "100000-110000", l);
  for (const l of ["Desired hourly rate", "Expected pay rate", "Desired salary", "Expected hourly wage"]) assert.equal(ask(raw("r2", l), { salary: { answer: "", data: { mode: "fixed", min: 45, max: 50, period: "hour" }, expired: false } }).source, "memory", l);
});

test("what a user says about a visa, going home or staying only for a while is not kept; what they did is", () => {
  for (const [said, kept] of [["我喜欢数据，干一年就回国", "我喜欢数据。"], ["opt 但不打算抽 h1b 干一年就走", ""], ["我不想抽 H-1B。喜欢用数据帮人。", "喜欢用数据帮人。"], ["毕业以后打算回国发展", ""],
    ["I want one year of OPT experience, then I go back home.", ""], ["I love data. I plan to go back to China after OPT.", "I love data."], ["I don't want an H-1B. I like numbers.", "I like numbers."]]) assert.equal(withoutPlans(said), kept, said);
  for (const same of ["2023 年回国实习，在美团做数据", "我 2022 年回国后在美团做运营", "只用三个月就上线了", "在那家公司只做了三个月", "工作两年就离开了", "想留在美国做数据", "我计划先做一年数据清洗",
    "I helped nurses go home on time.", "I built a page and went back home after the internship.", "Cleaned one year of sales data, then moved it to SQL.", "I filed H-1B petitions at a law firm."]) assert.equal(withoutPlans(same), same);
});
