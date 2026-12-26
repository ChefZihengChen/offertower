// The level rules of matching (lib/labels.ts, used by lib/match.ts): what a posting's level is worth, which jobs a
// bachelor's or master's profile never sees, and what the match reason may say about the level.
import assert from "node:assert/strict";
import test from "node:test";

const L = await import("../src/lib/labels.ts");

const { WEIGHT } = await import("../src/lib/score-weights.ts");
const job = (o = {}) => ({ seniority: "unclear", employment_type: "full_time", exp_min: null, salary_min: null, salary_period: null, ...o });

test("a posting that states no level scores below internship, entry and junior, for students and graduates", () => {
  for (const stage of ["student", "graduate"]) {
    const unclear = L.levelPoints(stage, "unclear");
    for (const level of ["internship", "entry", "junior"]) {
      assert.ok(unclear < L.levelPoints(stage, level), `${stage}: unclear (${unclear}) < ${level} (${L.levelPoints(stage, level)})`);
    }
    assert.ok(unclear > 0, "still worth something: many real starter jobs do not state a level");
    assert.equal(L.levelPoints(stage, "mid"), 0);
    assert.equal(L.levelPoints(stage, "senior"), 0);
  }
  assert.equal(L.levelPoints("student", "internship"), WEIGHT.level);
  assert.equal(L.levelPoints("graduate", "entry"), WEIGHT.level);
});

test("the level of a posting: internship by employment type, else its seniority, else unclear", () => {
  assert.equal(L.levelOf(job({ employment_type: "internship", seniority: "unclear" })), "internship");
  assert.equal(L.levelOf(job({ seniority: "entry" })), "entry");
  assert.equal(L.levelOf(job({ seniority: null })), "unclear");
  assert.equal(L.levelOf(job({ seniority: "" })), "unclear");
  assert.ok(L.statesStarter(job({ seniority: "junior" })));
  assert.equal(L.statesStarter(job()), false);
  assert.equal(L.statesStarter(job({ seniority: "senior" })), false);
});

test("bachelor's and master's profiles never see a job that states no starter level and pays like an experienced one", () => {
  const year = job({ salary_min: "150000", salary_period: "year" });   // numeric columns arrive as strings
  const hour = job({ salary_min: 72, salary_period: "hour" });
  for (const degree of ["bachelor", "master", "other", null, undefined]) {
    assert.ok(L.overLevel(year, degree), `yearly, ${degree}`);
    assert.ok(L.overLevel(hour, degree), `hourly, ${degree}`);
    assert.ok(L.overLevel(job({ seniority: null, salary_min: "231772", salary_period: "year" }), degree));
  }
  assert.equal(L.overLevel(year, "phd"), false, "a PhD profile keeps them");
  assert.equal(L.overLevel(hour, "phd"), false);
});

test("jobs below the floor, without pay, or stated as internship, entry or junior stay", () => {
  for (const degree of ["bachelor", "master"]) {
    assert.equal(L.overLevel(job({ salary_min: "149999", salary_period: "year" }), degree), false);
    assert.equal(L.overLevel(job({ salary_min: "71.99", salary_period: "hour" }), degree), false);
    assert.equal(L.overLevel(job(), degree), false, "no pay stated");
    assert.equal(L.overLevel(job({ salary_min: "150000", salary_period: "unclear" }), degree), false, "unit unknown");
    assert.equal(L.overLevel(job({ salary_min: "150000", salary_period: null }), degree), false);
    assert.equal(L.overLevel(job({ salary_min: "100", salary_period: "year" }), degree), false);
    for (const seniority of ["entry", "junior"]) {
      assert.equal(L.overLevel(job({ seniority, salary_min: "180000", salary_period: "year" }), degree), false, `stated ${seniority}`);
    }
    assert.equal(L.overLevel(job({ employment_type: "internship", salary_min: "80", salary_period: "hour" }), degree), false, "a stated internship");
  }
});

test("the match reason calls a job entry level only when the posting says so", () => {
  for (const stage of ["student", "graduate"]) {
    assert.equal(L.levelReason(job(), stage), null, "unclear is never called entry level");
    assert.equal(L.levelReason(job({ seniority: null, salary_min: "200000", salary_period: "year" }), stage), null);
    assert.equal(L.levelReason(job({ seniority: "junior" }), stage), null);
    assert.match(L.levelReason(job({ seniority: "entry" }), stage).en, /Entry level, no years of experience required/);
    const asks = L.levelReason(job({ seniority: "entry", exp_min: "2" }), stage);
    assert.doesNotMatch(asks.en, /no years/, "not when the posting asks for years");
    assert.doesNotMatch(asks.zh, /不要求/);
  }
  assert.match(L.levelReason(job({ employment_type: "internship" }), "student").en, /internship/i);
  assert.equal(L.levelReason(job({ employment_type: "internship" }), "graduate"), null);
});

test("a failed request always has a sentence in both languages, and never the raw text", () => {
  for (const [code, text] of Object.entries(L.ERRORS)) {
    assert.ok(text.zh.length > 5 && text.en.length > 10, code);
    assert.match(text.zh, /[一-鿿]/, `${code} has Chinese`);
  }
  assert.equal(L.errorText("en", "TypeError: fetch failed"), L.ERRORS.failed.en);
  assert.equal(L.errorText("zh", undefined), L.ERRORS.failed.zh);
  assert.equal(L.errorText("zh", "name_not_latin"), L.ERRORS.name_not_latin.zh);
});
