// States are written in English in both interface languages, like the place box ("New Jersey (NJ)", "Washington, DC"):
// the onboarding buttons (labels.ts PLACES), the reason a card is recommended, and the reasons stored before this change.
// No database. Run with `npm test`.
import assert from "node:assert/strict";
import test from "node:test";
import { loadMatch } from "./match-load.mjs";
import { freshReason, STATE_NAMES, stateLabel } from "../src/lib/place-text.mjs";

const { M, L } = await loadMatch(async () => []);

// the 21 states the onboarding offered, with the Chinese names this app wrote for them before
const OLD_ZH = { CA: "加州", NY: "纽约州", WA: "华盛顿州", TX: "德州", MA: "麻省", IL: "伊利诺伊", NJ: "新泽西", PA: "宾州", GA: "佐治亚", NC: "北卡",
  VA: "弗吉尼亚", DC: "华盛顿特区", CO: "科罗拉多", FL: "佛罗里达", MI: "密歇根", OH: "俄亥俄", MN: "明尼苏达", AZ: "亚利桑那", OR: "俄勒冈",
  UT: "犹他", MD: "马里兰" };
const OLD_EN = (c) => STATE_NAMES[c][0];

test("every state button reads like the place box in both languages; the two others keep their words", () => {
  const states = Object.keys(L.PLACES).filter((k) => k !== "anywhere" && k !== "remote");
  assert.equal(states.length, 21);
  assert.deepEqual(states, Object.keys(OLD_ZH), "same keys, same order");
  for (const c of states) {
    assert.equal(L.PLACES[c].zh, stateLabel(c), c);
    assert.equal(L.PLACES[c].en, stateLabel(c), c);
    assert.equal(STATE_NAMES[c][1], OLD_ZH[c], `${c}: the old Chinese name is the one the place box still searches by`);
  }
  assert.equal(L.PLACES.NJ.zh, "New Jersey (NJ)");
  assert.equal(L.PLACES.DC.en, "Washington, DC");
  assert.deepEqual(L.PLACES.anywhere, { zh: "不限", en: "Anywhere" });
  assert.deepEqual(L.PLACES.remote, { zh: "Remote", en: "Remote" });
  // how the work is done is in English in the Chinese pages too
  for (const [k, v] of Object.entries({ onsite: "On-site", hybrid: "Hybrid", remote: "Remote" })) assert.deepEqual(L.WORKPLACE[k], { zh: v, en: v });
});

test("a new reason names the state the new way", () => {
  const job = { job_key: "x", title: "Analyst", seniority: "entry", employment_type: "full_time", function: "data", states: ["NJ"], skills: [], skills_preferred: [],
    majors: [], workplace: "onsite", status: "open", posted: "2026-12-10", first_seen: "2026-12-10" };
  const profile = { target_places: ["NJ"], target_roles: ["data"], degree: "master", grad_date: "2027-05-01", needs_sponsor: false };
  const me = { skills: new Set(), seeker: { seeking: "both", degree: "master", grad: "2027-05-01", years: 0 } };
  const fb = { companies: new Set(), functions: new Map(), states: new Map(), tooSenior: 0, sponsorUnclear: 0 };
  const r = M.score(job, profile, me, fb, new Date("2026-12-11T12:00:00Z")).reason;
  assert.match(r.zh, /(^|；)在 New Jersey \(NJ\)(；|$)/);
  assert.match(r.en, /(^|; )In New Jersey \(NJ\)(; |$)/);
  const dc = M.score({ ...job, states: ["DC"] }, { ...profile, target_places: ["DC"] }, me, fb, new Date("2026-12-11T12:00:00Z")).reason;
  assert.match(dc.zh, /(^|；)在 Washington, DC(；|$)/);
  assert.match(dc.en, /(^|; )In Washington, DC(; |$)/);
});

test("a reason stored the old way is shown the new way; nothing else in it changes", () => {
  for (const c of Object.keys(OLD_ZH)) {
    const old = { zh: `岗位写了 SQL，你的经历里也提到过；是你选的数据方向；在${OLD_ZH[c]}；岗位点名的专业里有 Statistics`,
      en: `Lists SQL, which your profile also mentions; In data analytics, a direction you chose; In ${OLD_EN(c)}; Names Statistics among its majors` };
    const got = freshReason(old);
    assert.equal(got.zh, `岗位写了 SQL，你的经历里也提到过；是你选的数据方向；在 ${stateLabel(c)}；岗位点名的专业里有 Statistics`, c);
    assert.equal(got.en, `Lists SQL, which your profile also mentions; In data analytics, a direction you chose; In ${stateLabel(c)}; Names Statistics among its majors`, c);
    assert.deepEqual(freshReason(got), got, `${c}: running it again changes nothing`);
  }
  assert.deepEqual(freshReason({ zh: "在华盛顿特区", en: "In Washington, DC" }), { zh: "在 Washington, DC", en: "In Washington, DC" });
  assert.deepEqual(freshReason({ zh: "在加州", en: "In California" }), { zh: "在 California (CA)", en: "In California (CA)" });
});

test("parts that only look like a state are left alone", () => {
  const same = { zh: "是你选的数据方向；在加州工作的人很多；在 加州；在远程；岗位写的是 remote，地点列的是 CA / NY；符合你的求职条件",
    en: "In data analytics, a direction you chose; In California, mostly; In Remote; in California; Listed as remote, with CA / NY as its location" };
  assert.deepEqual(freshReason(same), same);
  // a stored reason with the old word reads like a new one
  assert.equal(freshReason({ zh: "是你选的数据方向；岗位写的是远程，地点列的是 CA / NY；岗位写的是远程", en: "" }).zh, "是你选的数据方向；岗位写的是 remote，地点列的是 CA / NY；岗位写的是 remote");
  // a part is the whole segment: "In New York" inside a longer part does not count
  assert.deepEqual(freshReason({ zh: "岗位在加州", en: "Lists SQL; In New York City" }), { zh: "岗位在加州", en: "Lists SQL; In New York City" });
});

test("a missing or odd reason does not break the card", () => {
  assert.equal(freshReason(null), null);
  assert.equal(freshReason(undefined), null);
  assert.deepEqual(freshReason({}), {});
  assert.deepEqual(freshReason({ zh: "在加州" }), { zh: "在 California (CA)" });
  assert.deepEqual(freshReason({ en: "In Texas" }), { en: "In Texas (TX)" });
  assert.deepEqual(freshReason({ zh: null, en: 5 }), { zh: null, en: 5 });
  assert.equal(freshReason("在加州"), "在加州");
});
