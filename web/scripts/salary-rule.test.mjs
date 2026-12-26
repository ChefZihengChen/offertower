// The user's own rule for the expected salary (lib/salary-rule.ts, lib/answers.ts mode "range"): what is kept, the figure it gives in a form
// (lib/form.ts), what happens when no range is posted, and that the AI can only save what the user said. Everything here is invented.
import assert from "node:assert/strict";
import test from "node:test";
const { cleanSalary, salaryText } = await import("../src/lib/answers.ts");
const { classify, knownOf, withCheck } = await import("../src/lib/form.ts");
const { adjustSaid, fallbackSaid, floorSaid, numbersSaid, placeSaid, placeText, ruleFigure, ruleText } = await import("../src/lib/salary-rule.ts");

const kept = (x) => { const r = cleanSalary({ mode: "range", ...x }); assert.ok(r.ok, JSON.stringify(r)); return r.data; };
const K = knownOf({ resume_header: { name: "Lin Zhou" } }, { degree: "", grad: "", salary: "", authorized: "", sponsor: "" });
const year = { min: 100000, max: 140000, period: "year", currency: "USD" }, hour = { min: 40, max: 55, period: "hour", currency: "USD" };
const ask = (rule, pay, label = "Desired salary", type = "text", more = {}, options = []) => withCheck(classify([{ id: "q", label, type, required: true, options, section: "" }],
  { ...K, memory: { salary: { answer: "", data: rule && kept(rule), expired: false } } }, { country: "US", pay, ...more }))[0];

test("what is kept: a place from 0 to 100, a percent, a floor, and what to do with no range; the rest is refused with a reason in both languages", () => {
  assert.deepEqual(kept({ at: 50 }), { mode: "range", at: 50, fallback: "self" });
  assert.deepEqual(kept({ at: "60%", adjust: "+5", fallback: "self", min: "", max: "", period: "year" }), { mode: "range", at: 60, adjust: 5, fallback: "self" });
  assert.deepEqual(kept({ at: 100, adjust: 0, floor: "90,000", fallback: "fixed", min: 120000, max: "130000", period: "year" }), { mode: "range", at: 100, fallback: "fixed", floor: 90000, period: "year", min: 120000, max: 130000 });
  // a figure left in a box the rule does not use is not kept
  assert.deepEqual(kept({ at: 0, fallback: "self", min: 120000, period: "year" }), { mode: "range", at: 0, fallback: "self" });
  for (const bad of [{}, { at: "" }, { at: 101 }, { at: -1 }, { at: 33.5 }, { at: "half" }, { at: 50, adjust: 200 }, { at: 50, adjust: -60 }, { at: 50, adjust: "a bit" }, { at: 50, fallback: "ask" }, { at: 50, fallback: "fixed" },
    { at: 50, fallback: "fixed", min: 120000 }, { at: 50, fallback: "fixed", min: 50, period: "year" }, { at: 50, floor: 90000 }, { at: 50, floor: 90000, period: "hour" }, { at: 50, floor: 130000, fallback: "fixed", min: 100000, period: "year" }]) {
    const r = cleanSalary({ mode: "range", ...bad });
    assert.equal(r.ok, false, JSON.stringify(bad));
    assert.ok(r.whyL.zh && r.whyL.en, JSON.stringify(bad));
  }
});

test("the rule in words, for the page and for the saved text", () => {
  assert.deepEqual(ruleText(kept({ at: 50 })), { zh: "原帖范围的中位数；原帖没写范围时留给我自己填", en: "the median of the posted range; when no range is posted, left for me to fill in" });
  const all = kept({ at: 60, adjust: -5, floor: 45, fallback: "fixed", min: 50, max: 55, period: "hour" });
  assert.deepEqual(ruleText(all), { zh: "原帖范围的60% 处再减 5%，不低于每小时 $45；原帖没写范围时填每小时 $50–$55", en: "60% of the way up the posted range, minus 5%, never below $45 per hour; when no range is posted, $50–$55 per hour" });
  assert.equal(salaryText(all), ruleText(all).en);
  assert.ok(salaryText(kept({ at: 25, adjust: -50, floor: 4999998, fallback: "fixed", min: 4999998, max: 4999999, period: "year" })).length <= 200, "fits answer_memory.answer");
  assert.equal(placeText({ at: 100, adjust: 5 }).zh, "原帖范围的最高数再加 5%");
});

test("the figure: the place in the range, rounded inside it; the ends as posted; the percent, then the floor", () => {
  const n = (lo, hi, unit, d) => ruleFigure(lo, hi, unit, d).n;
  assert.equal(n(100000, 140000, "year", { at: 50 }), 120000);
  assert.equal(n(100000, 125000, "year", { at: 50 }), 112500);
  assert.equal(n(97300, 131650, "year", { at: 50 }), 114500);
  assert.deepEqual([n(97310, 131655, "year", { at: 0 }), n(97310, 131655, "year", { at: 100 })], [97310, 131655]);
  assert.equal(n(100100, 100300, "year", { at: 50 }), 100200, "a narrow range");
  assert.equal(n(112345, 112345, "year", { at: 50 }), 112345, "one posted figure is taken as it is");
  assert.equal(n(40, 55, "hour", { at: 50 }), 47.5);
  assert.equal(n(100000, 140000, "year", { at: 100, adjust: 5 }), 147000);
  assert.equal(n(20, 30, "hour", { at: 0, adjust: 1 }), 20.2, "a small percent is not rounded away");
  assert.equal(n(100000, 140000, "year", { at: 50, adjust: -5 }), 114000);
  assert.deepEqual(ruleFigure(60000, 80000, "year", { at: 50, floor: 90000 }), { n: 90000, floored: true });
});

test("in a form: the user's rule fills the box, yellow, and says how the figure came about", () => {
  const q = ask({ at: 50 }, year);
  assert.deepEqual([q.kind, q.value, q.source, q.check, q.hint.code, q.hint.data], ["profile", "120000", "memory", "memory", "salary_rule", "$100,000–$140,000 per year|50|0"]);
  assert.equal(ask({ at: 100 }, year, "Expected salary", "number").value, "140000");
  assert.equal(ask({ at: 50 }, hour).value, "$47.50 per hour");
  assert.equal(ask({ at: 50 }, { ...year, currency: "CAD" }).value, "CAD 120000");
  const low = ask({ at: 0, floor: 110000, period: "year" }, year);
  assert.deepEqual([low.value, low.hint.code], ["110000", "salary_rule_min"]);
  // the default way leaves a posting that asks for more years of work to the user; a rule of their own is followed
  assert.equal(ask({ at: 50 }, year, "Desired salary", "text", { expMin: 5, years: 1 }).value, "120000");
});

test("in a form: what the rule cannot settle is left to the user, or filled with their own figure when they gave one", () => {
  const own = { at: 50, fallback: "fixed", min: 120000, period: "year" };
  const none = ask({ at: 50 }, null);
  assert.deepEqual([none.kind, none.value, none.hint.code], ["user", "", "salary_none"]);
  const filled = ask(own, null);
  assert.deepEqual([filled.value, filled.check, filled.hint.code], ["120000", "memory", "salary_rule_own"]);
  assert.equal(ask(own, { ...year, period: null }).value, "120000", "a range with no clear unit counts as none");
  // hourly job, no figures posted, a yearly figure of the user's: not converted
  assert.deepEqual([ask(own, { min: null, max: null, period: "hour", currency: "USD" }).value, ask(own, null, "Desired hourly rate").value], ["", ""]);
  assert.deepEqual([ask(own, { min: 8000, max: 9000, period: "month", currency: "USD" }).hint.code], ["salary_rule_own"]);
  assert.equal(ask({ at: 0 }, { ...year, min: null, max: 155000 }).hint.data, "$155,000 per year|0|0|one", "one posted figure is not called the bottom");
  // the question asks for another unit than the posting's: theirs, although they have a figure for "no range"
  for (const label of ["Desired hourly rate", "Desired monthly salary"]) assert.deepEqual([ask(own, year, label).kind, ask(own, year, label).hint.code], ["user", "salary_period"], label);
  // a floor per year says nothing about an hourly job
  assert.deepEqual([ask({ at: 50, floor: 90000, period: "year" }, hour).value, ask({ at: 50, floor: 90000, period: "year" }, hour).hint.code], ["", "salary_rule_floor"]);
  assert.equal(ask({ at: 50 }, hour, "Desired salary", "number").value, "", "a number box takes no hourly figure");
  assert.deepEqual([ask({ at: 50 }, year, "Desired salary", "select", {}, ["$100k-$120k", "$120k-$140k"]).hint.code], ["salary_question"]);
  assert.equal(ask({ at: 50 }, year, "What is your current salary?").value, "", "the pay they have now is never this");
});

test("the place must be in the user's own words; money, a floor or an added percent is no place", () => {
  for (const [at, said] of [[50, "按原帖范围的中位数填"], [50, "取中间值"], [50, "just use the median"], [50, "midpoint please"], [100, "填最高的"], [100, "top of the range"], [100, "顶薪"], [100, "百分之百"], [0, "按下限填"], [0, "填最低数"], [25, "四分之一的位置"],
    [25, "a quarter of the way"], [25, "bottom quartile"], [75, "四分之三"], [75, "上四分位"], [75, "top quartile"], [70, "范围的 70%"], [70, "七成的位置"], [65, "六成五"], [65, "百分之六十五"], [80, "at 80 percent"], [60, "sixty percent of the way up"], [10, "百分之十"],
    [15, "百分之十五"], [33, "33% of the way up"], [33, "三分之一"], [67, "三分之二处"], [67, "two thirds up"], [50, "中位数，时薪不低于 45"], [50, "中位数再减 5%，没写就填 12 万一年"], [100, "最高的，但不低于 9 万"], [60, "范围里 60 的位置"], [100, "the upper limit"], [0, "lower bound"], [75, "七十五分位"], [75, "halfway between the median and the top"], [50, "median, 150k max"], [100, "按最高的填没写就填12万"], [50, "填中位数，最高不超过 15 万"], [100, "不要中位数，填最高的"]]) assert.ok(placeSaid(at, said), `${at}: ${said}`);
  for (const [at, said] of [[50, "按原帖范围填"], [100, "按中位数填"], [70, "范围的 60%"], [75, "填高一点"], [0, "fill it in for me"], [50, "take the top, never below 50k"], [0, "按最高的填，最少 12 万"], [0, "中位数，最低 9 万"], [12, "取中位数，没写就填 12 万"], [12, "取中位数，没写就填十二万"],
    [45, "中位数，时薪不低于 45"], [45, "median, at least $45 an hour"], [5, "中位数再加 5%"], [100, "top quartile"], [90, "按最高数的 90%"], [100, "按中位数填，最高不超过 15 万"], [100, "上限 15 万，按中位数填"], [100, "median, 150k max"], [0, "median, the lowest I'd take is 90k"], [12, "取中位数，没写就填 12-13 万"], [90, "中位数，没写就填 90-100k"], [0, "中位数，我最低能接受 9 万"], [0, "中位数，最低要求是年薪九万"], [45, "median, or 45 if nothing is posted"], [50, "不要中位数，填最高的"]]) assert.ok(!placeSaid(at, said), `${at}: ${said}`);
});

test("a percent added or taken off, with its sign, and the amounts of money the user said", () => {
  for (const [n, said] of [[5, "中位数再加 5%"], [-5, "中位数再减 5%"], [-5, "中位数减百分之五"], [10, "median plus ten percent"], [10, "10% above the median"], [-10, "the top minus 10%"], [-10, "按最高数打九折"], [-15, "最高的 85 折"], [-10, "按最高数的 90%"], [-10, "90% of the top"], [5, "上浮5%"], [5, "中位数上浮 5 个点"], [5, "中位数再加五个百分点"], [5, "5% over the median"], [5, "take the median and increase it by 5%"], [5, "median and raise it by 5 percent"], [10, "中位数多要 10%"], [10, "中位数的 1.1 倍"], [-10, "top, reduced by 10%"]]) assert.ok(adjustSaid(n, said), `${n}: ${said}`);
  for (const [n, said] of [[100, "薪资按最高数填"], [50, "use the median"], [5, "中位数再减 5%"], [-5, "中位数再加 5%"], [70, "范围的 70%"], [60, "范围的 60%"], [5, "中位数，不要加 5%"]]) assert.ok(!adjustSaid(n, said), `${n}: ${said}`);
  for (const [n, said] of [[120000, "12 万一年"], [120000, "填十二万"], [125000, "十二万五"], [125000, "12万5"], [120000, "120k a year"], [120000, "$120,000"], [120000, "120000"], [45, "时薪 45"], [45.5, "45.5/hour"], [90000, "中位数，不低于 9 万"], [130000, "12万到13万"], [8000, "八千"], [120000, "12 万 1 年"], [120000, "期望薪资12万1年"], [120000, "12 万 5 月入职"], [120000, "120kUSD"], [120000, "期望薪资 12-13 万"], [130000, "期望薪资 12-13 万"], [120000, "12 到 13 万"], [120000, "十二到十三万"], [110000, "110-120k"], [45, "时薪四十五"], [85000, "保底 8万5千"], [125000, "12万5000"], [105000, "十万零五千"], [90000, "90 thousand a year"]]) assert.ok(numbersSaid(said).includes(n), `${n}: ${said}: ${numbersSaid(said)}`);
  for (const [n, said] of [[70, "范围的 70%"], [121000, "12万一年"], [125000, "12 万"], [121000, "12 万 1 年"]]) assert.ok(!numbersSaid(said).includes(n), `${n}: ${said}`);
  for (const said of ["median, but no lower than 90k", "median, not lower than $90,000", "the median, 90k or more", "median, 90k+", "按中位数填，不要低于 9 万", "中位数，别低于 9 万", "中位数，低于 9 万就填 9 万", "中位数，少于 9 万不考虑", "中位数，9 万起", "中位数，9 万打底"])
    assert.deepEqual([floorSaid(said), fallbackSaid(said)], [true, false], said);
  for (const said of ["median but no lower than 90k, and 120k if nothing is posted", "中位数，最低 9 万，原帖空着填 12 万"]) assert.deepEqual([floorSaid(said), fallbackSaid(said)], [true, true], said);
  // a least figure and the figure for postings with no range are two things
  assert.deepEqual([floorSaid("中位数，没写就填 12 万"), floorSaid("中位数，不低于 9 万"), fallbackSaid("中位数，不低于 9 万"), fallbackSaid("中位数，不低于 9 万，没写就填 12 万"), fallbackSaid("median, 120k otherwise")], [false, true, false, true, true]);
});
