// A batch of small fixes from a hands-on run (fictional user): the words and the first frame of a few screens.
// No database, no server: the reasons' words are computed, the rest is read from the source. Run with `npm test`.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { loadMatch } from "./match-load.mjs";
import { freshReason } from "../src/lib/place-text.mjs";
import { sampleBannerText } from "../src/lib/refresh-core.mjs";
import { tFor } from "../src/lib/i18n.ts";

const src = (p) => fs.readFileSync(path.join(import.meta.dirname, "../src", p), "utf8");
const { M } = await loadMatch(async () => []);

const job = { job_key: "x", title: "Analyst", seniority: "entry", employment_type: "full_time", function: "data_science_ml", states: ["NJ"], skills: [], skills_preferred: [],
  majors: [], workplace: "onsite", status: "open", posted: "2026-12-10", first_seen: "2026-12-10" };
const profile = { target_places: ["NJ"], target_roles: ["data_science_ml"], degree: "master", grad_date: "2027-05-01", needs_sponsor: false };
const me = { skills: new Set(), seeker: { seeking: "both", degree: "master", grad: "2027-05-01", years: 0 } };
const fb = { companies: new Set(), functions: new Map(), states: new Map(), tooSenior: 0, sponsorUnclear: 0 };

test("the English reason keeps ML in capitals, and plain direction names stay in lower case", () => {
  const en = M.score(job, profile, me, fb, new Date("2026-12-11T12:00:00Z")).reason.en;
  assert.match(en, /In data science \/ ML, a direction you chose/);
  const swe = M.score({ ...job, function: "software_engineering" }, { ...profile, target_roles: ["software_engineering"] }, me, fb, new Date("2026-12-11T12:00:00Z")).reason.en;
  assert.match(swe, /In software engineering, a direction you chose/);
});

test("a reason stored with 'ml' in lower case is shown with ML", () => {
  const got = freshReason({ zh: "是你选的数据科学 / 机器学习方向", en: "In data science / ml, a direction you chose; In New Jersey (NJ)" });
  assert.equal(got.en, "In data science / ML, a direction you chose; In New Jersey (NJ)");
});

test("the first-use time for real jobs is said the same way everywhere: about 15 minutes", () => {
  const on = { auto: true, status: null, onboarded: true };
  assert.match(sampleBannerText(on, tFor("zh")), /大约需要 15 分钟/);
  assert.match(sampleBannerText(on, tFor("en")), /about 15 minutes/);
  const skill = fs.readFileSync(path.join(import.meta.dirname, "../../.agents/skills/oj-start/SKILL.md"), "utf8");
  assert.match(skill, /第一次大约需要 15 分钟/);
  assert.doesNotMatch(skill, /十几分钟/);
});

test("a page drawn while all AI is stopped already has the red bar: the layout hands the state to the page's first frame", () => {
  const layout = src("app/layout.tsx");
  assert.match(layout, /guardStateNow\(\)/);
  assert.match(layout, /<GuardSeed state=\{guardSeed\}>/);
  const hook = src("components/useGuardState.ts");
  assert.match(hook, /GuardSeedContext/);
  assert.match(hook, /state \?\? seed/, "before the first answer the seed is the state");
  // the bar's bottom strip goes onto <body>: only once the page is in the browser (the server has no document)
  assert.match(src("components/StoppedBar.tsx"), /inBrowser && createPortal/);
});

test("the counts over the applications list come from the rows as shown, so a stage picked just now moves at once", () => {
  const list = src("app/track/TrackList.tsx");
  assert.match(list, /const byStage = Object\.fromEntries\(STAGE_LIST\.map\(\(s\) => \[s, rows\.filter/);
  assert.match(list, /active: rows\.filter\(\(i\) => isActive\(i\.stage\) \|\| i\.mail_change\)\.length/);
});

test("an email with job choices does not say its sender is unknown to the user; 'none of these' says nothing was changed", () => {
  const p = src("app/track/Proposals.tsx");
  assert.match(p, /p\.candidates\.length > 0/);
  assert.match(p, /都不是，没改任何岗位/);
  assert.match(p, /None of these; no job was changed/);
});

test("the form that changes a fact has a visible label over every box", () => {
  const f = src("app/profile/ProfileForms.tsx");
  for (const word of ["公司 / 学校 / 项目", "职位 / 学位 / 名称", "开始", "结束"]) assert.ok(f.includes(`<span className={labelText}>{`) && f.includes(word));
  // six, and "放到哪一段" for an accomplishment
  assert.equal((f.match(/<span className=\{labelText\}>/g) ?? []).length, 7);
  assert.ok(f.includes(`<span className={labelText}>{t("放到哪一段"`));
  // the box of the fact itself is one of them
  assert.ok(f.includes("事实（一句话）") && f.includes("The fact (one sentence)"));
});

test("onboarding: the question is on the page once, and 'not chosen yet' has a space before it", () => {
  const a = src("components/ApplyAuthChoice.tsx");
  assert.match(a, /aria-labelledby="apply-auth-ask-title"/);
  assert.equal((a.match(/<legend className="sr-only">\{t\("你允许我们替你做到哪一步/g) ?? []).length, 0);
  assert.equal((a.match(/\{" "\}<span className="ml-1 text-xs text-slate-500">/g) ?? []).length, 2);
});

test("a company search while the big companies' jobs are downloading does not say there are none", () => {
  const page = src("app/library/page.tsx");
  assert.match(page, /co && !co\.all\.length && refresh\.extra\.phase/);
  assert.match(page, /大公司的岗位还在下载，下载完再搜/);
  assert.match(page, /Big-company jobs are still downloading/);
});
