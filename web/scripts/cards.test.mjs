// The questions of the first run as cards (.agents/skills/oj-start/cards.md): every option's words are accepted as the user's own words by
// the answers check (lib/answers.ts), every value exists in the app, no card has more options than the card tool takes, and the directions
// are grouped as on the onboarding page (lib/role-groups.ts). No server.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { plainYesNo, startAnswerOk } from "../src/lib/answers.ts";
import { FUNCTION, PLACES, SEEKING, VISA } from "../src/lib/labels.ts";
import { ROLE_GROUPS } from "../src/lib/role-groups.ts";

const DIR = path.join(import.meta.dirname, "..", "..", ".agents", "skills");
const cards = fs.readFileSync(path.join(DIR, "oj-start", "cards.md"), "utf8"), skill = fs.readFileSync(path.join(DIR, "oj-start", "SKILL.md"), "utf8");
const cells = (l) => l.split("|").slice(1, -1).map((c) => c.trim());
const rows = (from, to) => cards.slice(cards.indexOf(from), to ? cards.indexOf(to) : undefined).split("\n").filter((l) => l.startsWith("|")).map(cells);
const codes = (s) => [...s.matchAll(/`([A-Za-z0-9_]+)`/g)].map((m) => m[1]);

test("cards.md is under the size limit, and the start skill sends the AI to it", () => {
  assert.ok(Buffer.byteLength(cards) < 24000);
  for (const must of [/`cards\.md`/, /AskUserQuestion/, /一条消息只问一题，选项编号/, /only|只问一件事/]) assert.match(skill, must);
  assert.doesNotMatch(skill, /一条消息一次问完|\*\*一条消息\*\*问完/);
});

const FORM = rows("## 二、", "## 三、").filter((r) => ["salary", "start_date", "relocate", "return_school"].includes(r[0]));
test("the form questions: at most four options each, and each option that is saved passes the check with its own words", () => {
  const n = {};
  for (const [key] of FORM) n[key] = (n[key] ?? 0) + 1;
  assert.deepEqual(n, { salary: 3, start_date: 4, relocate: 3, return_school: 3 });
  let saved = 0;
  for (const [key, zh, en, what] of FORM) {
    const answer = what.match(/"answer": "([^"]+)"/)?.[1];
    if (!answer) continue;
    for (const said of [zh, en]) {
      saved++;
      if (key === "start_date") assert.equal(startAnswerOk(answer, said, "2026-12-21").ok, true, `${key}: ${said}`);
      else assert.equal(plainYesNo(key, said, answer), true, `${key}: ${said} -> ${answer}`);
    }
  }
  assert.equal(saved, 12);
  // the options that are not saved would not pass as a yes either
  for (const said of ["看情况", "It depends", "还没定", "Not decided"]) for (const v of ["Yes", "No"]) assert.equal(plainYesNo("relocate", said, v), false, said);
});

test("the one time a yes-or-no is asked again: the options of that card pass too", () => {
  for (const key of ["relocate", "return_school", "travel", "night_shift", "weekend_work"]) {
    for (const said of ["都答是", "Always yes"]) assert.equal(plainYesNo(key, said, "Yes"), true, `${key}: ${said}`);
    for (const said of ["都答否", "Always no"]) assert.equal(plainYesNo(key, said, "No"), true, `${key}: ${said}`);
  }
  // oj-start keeps it in cards.md, beside the cards (its SKILL.md points there)
  for (const f of ["oj-start/cards.md", "oj-prefs/SKILL.md"]) assert.match(fs.readFileSync(path.join(DIR, f), "utf8"), /都答是 \/ Always yes、都答否 \/ Always no/);
});

test("the directions: the same four groups as the page, every direction once, at most four a question", () => {
  const table = rows("**方向**", "**州**").slice(2);
  assert.deepEqual(table.map((r) => r[0]), ROLE_GROUPS.map((g) => `${g.zh} / ${g.en}`));
  table.forEach((r, i) => {
    assert.deepEqual([...codes(r[1]), ...codes(r[2])].sort(), [...ROLE_GROUPS[i].roles].sort());
    for (const c of [r[1], r[2]]) assert.ok(codes(c).length >= 2 && codes(c).length <= 4, c);
  });
  assert.deepEqual(ROLE_GROUPS.flatMap((g) => g.roles).sort(), Object.keys(FUNCTION).filter((k) => k !== "other").sort());
});

test("the states: every place the app knows is there, four options a region", () => {
  const part = cards.slice(cards.indexOf("**州**"), cards.indexOf("## 二、"));
  const known = Object.keys(PLACES).filter((k) => !["anywhere", "remote"].includes(k));
  assert.deepEqual([...new Set(codes(part))].filter((c) => /^[A-Z]{2}$/.test(c)).sort(), known.sort());
  for (const r of rows("**州**", "## 二、").slice(2)) assert.equal(r[1].split("；").length, 4, r[0]);
});

test("status, kind of job and sponsorship: the values are the app's", () => {
  const part = cards.slice(cards.indexOf("## 一、"), cards.indexOf("**方向**"));
  for (const k of Object.keys(VISA)) assert.ok(part.includes(`"${k}"`), k);
  for (const k of Object.keys(SEEKING)) assert.ok(part.includes(`"${k}"`), k);
  for (const k of ["approved", "not_yet", "unsure"]) assert.ok(part.includes(`"${k}"`), k);
  assert.match(part, /不确定 \/ Not sure（先按「需要」记，申请表上也会答需要） \| `true`/);
});
