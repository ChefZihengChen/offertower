// What a user may type into the profile (lib/required.ts): the time zone, the resume header, the required answers,
// and the check that a fact from the onboarding chat is in the user's own words.
import assert from "node:assert/strict";
import test from "node:test";

const R = await import("../src/lib/required.ts");

test("a time zone is accepted only when it is a real IANA zone", () => {
  assert.equal(R.timeZoneOf("America/New_York"), "America/New_York");
  assert.equal(R.timeZoneOf("Asia/Shanghai"), "Asia/Shanghai");
  assert.equal(R.timeZoneOf("America/Argentina/Buenos_Aires"), "America/Argentina/Buenos_Aires");
  assert.equal(R.timeZoneOf("UTC"), "UTC");
  assert.equal(R.timeZoneOf("Asia/Kolkata"), "Asia/Kolkata", "stored as picked, not in Intl's own spelling");
  // the old check let these through: a prefix that looks like Area/City was enough
  for (const bad of ["Foo/Bar", "america/los_angeles", "America/New_York; drop table profiles", "America/New_York'--", "America/Nowhere", "Mars/Olympus_Mons",
    "", "EST", "+05:00", "GMT+8", "America", "/", "America/", null, undefined, 5, {}, "A".repeat(100) + "/B"]) {
    assert.equal(R.timeZoneOf(bad), null, `refused: ${String(bad).slice(0, 40)}`);
  }
});

test("every zone offered in the select is one the server accepts", () => {
  const zones = R.timeZones("Asia/Shanghai");
  assert.deepEqual(zones.slice(0, R.US_ZONES.length), R.US_ZONES, "the US zones come first");
  assert.ok(zones.includes("Asia/Shanghai"));
  assert.equal(new Set(zones).size, zones.length, "no zone twice");
  for (const z of zones) assert.ok(R.timeZoneOf(z), `${z} is accepted`);
});

test("the resume name must be printable on an English resume", () => {
  for (const ok of ["Lin Zhou", "Zhou, Lin", "Mary-Jane O'Neil", "José Álvarez", "J. R. Smith", "Li Na"]) assert.ok(R.latinName(ok), ok);
  for (const bad of ["周林", "Lin 周", "林 Zhou", "", " ", "L", "1234", "Lin Zhou 🙂", "Иван Петров", "<b>Lin</b>", null, undefined]) {
    assert.equal(R.latinName(bad), false, String(bad));
  }
});

test("a header problem is one fixed code, and Chinese characters are named as the problem", () => {
  const ok = { name: "Lin Zhou", email: "lin@example.edu", phone: "+1 617 555 0100", linkedin: "linkedin.com/in/example", location: "Boston, MA", website: "" };
  assert.equal(R.headerProblem(ok), null);
  assert.equal(R.headerProblem({ ...ok, name: "" }), "name_required");
  assert.equal(R.headerProblem({ ...ok, name: "周林" }), "name_not_latin");
  assert.equal(R.headerProblem({ ...ok, email: "lin@school" }), "email_invalid");
  assert.equal(R.headerProblem({ ...ok, email: "" }), "email_invalid");
  assert.equal(R.headerProblem({ ...ok, phone: "617 555" }), "phone_invalid");
  assert.equal(R.headerProblem({ ...ok, location: "波士顿" }), "header_not_latin");
  assert.equal(R.headerProblem({ name: "Lin Zhou", email: "lin@example.edu" }), null, "phone, LinkedIn and city may be left empty");
});

test("the feed starts only when the five answers and the resume header are there", () => {
  const basics = { needs_sponsor: true, visa_status: "f1_student", grad_date: "2027-05-01", target_roles: ["data_analytics"], target_places: ["anywhere"] };
  assert.deepEqual(R.missingBasics(basics), []);
  assert.deepEqual(R.missingRequired(basics).map((m) => m.key), ["resume_header"]);
  assert.deepEqual(R.missingRequired({ ...basics, resume_header: { name: "周林", email: "lin@example.edu" } }).map((m) => m.key), ["resume_header"]);
  assert.deepEqual(R.missingRequired({ ...basics, resume_header: { name: "Lin Zhou", email: "lin@example.edu" } }), []);
  assert.deepEqual(R.missingRequired({ ...basics, needs_sponsor: false, resume_header: { name: "Lin Zhou", email: "lin@example.edu" } }), [], "No is an answer");
  assert.deepEqual(R.missingBasics({ ...basics, needs_sponsor: null, target_roles: [] }).map((m) => m.key), ["needs_sponsor", "target_roles"]);
});

test("a fact is kept only when its quote is in what the user wrote", () => {
  const said = "I interned at Acme Robotics in summer 2025 as a data analyst. 我用 Python 做了销售报表，每周省 3 小时。";
  assert.ok(R.quoted("I interned at Acme Robotics in summer 2025 as a data analyst.", said));
  assert.ok(R.quoted("i interned at  Acme Robotics", said), "spacing and case do not matter");
  assert.ok(R.quoted("我用 Python 做了销售报表,每周省 3 小时", said), "nor does punctuation");
  assert.ok(R.quoted("I interned at Acme Robotics ... as a data analyst", said), "two parts joined by the model");
  assert.equal(R.quoted("I worked at Google as a senior engineer", said), false);
  assert.equal(R.quoted("每周省 30 小时", said), false, "a changed number is not the user's words");
  assert.equal(R.quoted("", said), false);
  assert.equal(R.quoted(null, said), false);
  assert.equal(R.quoted("...", said), false);
});
