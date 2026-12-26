// The English rendering an AI writes for a fact told in Chinese (lib/english-check.ts, used by lib/agent.ts
// englishProblem): month and weekday names pass only when the user named the same one; everything else stays strict.
import test from "node:test";
import assert from "node:assert/strict";
import * as R from "../src/lib/resume.ts";
import { englishProblemWith } from "../src/lib/english-check.ts";

const tools = { numbersIn: R.numbersIn, numbersSaid: R.numbersSaid, skillsIn: (s) => ["Python", "SQL", "Excel"].filter((k) => s.toLowerCase().includes(k.toLowerCase())) };
const fact = (statement, more = {}) => ({ id: 1, kind: "experience", section: null, source_turn: null, confirmed: true, content: { statement, quote: statement, ...more } });
const problem = (statement, en, more) => englishProblemWith(fact(statement, more), en, tools);

test("a month the user named may be written as a name, abbreviation or YYYY-MM", () => {
  const s = "2026 年 6 月到 8 月在 Northwind 实习";
  for (const en of ["Interned at Northwind, Jun to Aug 2026.", "Interned at Northwind, June to August 2026.", "Interned at Northwind, 2026-06 to 2026-08.", "Interned at Northwind from 06/2026 to 08/2026."]) {
    assert.equal(problem(s, en), null, en);
  }
  assert.equal(problem("2026年做过项目，六月到十二月", "Worked on a project, June to December 2026."), null);
  assert.equal(problem("2026.06 开始", "Started in June."), null);
  assert.equal(problem("started in September 2026", "Started in Sept 2026."), null, "a month said in English counts");
});

test("a company named in the user's spelling may stand with its English name, from another fact; a name nobody gave may not", () => {
  const known = [{ content: { org: "Chenguang Education", org_orig: "晨光教育" } }];
  const f = fact("在晨光访谈了 20 多个老师");
  assert.equal(englishProblemWith(f, "Interviewed over 20 teachers at Chenguang.", tools, known), null);
  assert.match(englishProblemWith(f, "Interviewed over 20 teachers at Chenguang.", tools), /Chenguang/);
  assert.match(englishProblemWith(fact("访谈了 20 多个老师"), "Interviewed over 20 teachers at Chenguang.", tools, known), /Chenguang/);
});

test("a month the user did not name is refused, and the reason says which month they said", () => {
  const s = "2026 年 6 月到 8 月在 Northwind 实习";
  const p = problem(s, "Interned at Northwind, July to August 2026.");
  assert.match(p, /July/);
  assert.match(p, /6 月/);
  assert.match(problem("在 Northwind 实习过", "Interned at Northwind in June."), /June/);
  assert.match(problem("2026年7月入职", "Joined in June 2026."), /June/);
  assert.equal(problem("2026年12月入职", "Joined in Dec 2026."), null);
  assert.match(problem("2026年1月入职", "Joined in Jun 2026."), /Jun/);
});

test("a weekday passes only for the same weekday", () => {
  assert.equal(problem("每周一看它", "Looks at it every Monday."), null);
  assert.ok(problem("每周一看它", "Looks at it every Mon."), "an abbreviation is never read as a weekday");
  assert.equal(problem("星期日去图书馆", "Goes to the library on Sunday."), null);
  assert.equal(problem("礼拜天去图书馆", "Goes to the library on Sunday."), null);
  assert.equal(problem("周日去图书馆", "Goes to the library on Sunday."), null);
  assert.match(problem("每周二看它", "Looks at it every Monday."), /Monday/);
  assert.match(problem("每周二看它", "Looks at it every Monday."), /周二/);
  assert.match(problem("每周一次看它", "Looks at it every Monday."), /Monday/, "'weekly, once' is not Monday");
  assert.match(problem("经常看它", "Looks at it every Friday."), /Friday/);
});

test("QA round 2: a weekday number followed by another measure word is not a weekday", () => {
  for (const [s, en] of [["每周一篇技术博客", "Writes a post every Monday."], ["每周一份周报", "Sends a report every Monday."], ["每周一节课", "Teaches a class every Monday."],
    ["每周二十小时在 Northwind 实习", "Interned at Northwind every Tuesday."], ["每周三天到办公室", "In the office every Wednesday."],
    ["每周四十小时", "Works each Thursday."], ["每周五篇文章", "Writes every Friday."]]) assert.match(problem(s, en) ?? "", /Monday|Tuesday|Wednesday|Thursday|Friday/, s);
  assert.equal(problem("每周一开组会", "Holds a group meeting every Monday."), null);
  assert.equal(problem("周一到周五在 Northwind", "At Northwind Monday through Friday."), null);
  assert.equal(problem("每周一看它", "Looks at it every Monday."), null);
});

test("QA round 2: abbreviations and pinyin in the user's words are not months or weekdays", () => {
  for (const [s, en] of [["和 Wang Jun 合作发表论文", "Co-authored a paper in June."], ["和 Sun 老师合作", "Works together every Sunday."],
    ["在 Sun Yat-sen University 读本科", "Studied every Sunday."], ["在 THU 读本科", "Studied on Thursday."], ["SAT 考了 1550 分", "Scored 1550 on a Saturday."],
    ["负责 APR 计算", "Computed in April."], ["做 OCT 图像分割", "Segmented images in October."]]) assert.ok(problem(s, en), s);
  assert.equal(problem("Interned Jun 2026 at Northwind", "Interned in June 2026 at Northwind."), null, "an abbreviation touching a number counts");
  assert.equal(problem("Interned 5 Jun at Northwind", "Interned in June at Northwind."), null);
});

test("QA round 2: Chinese month words that are not a month", () => {
  assert.match(problem("负责统一月度报表", "Prepared reports from January.") ?? "", /January/);
  assert.match(problem("一二月在 Northwind 实习", "Interned at Northwind in December.") ?? "", /December/);
  assert.ok(problem("一二月在 Northwind 实习", "Interned at Northwind from January to February."), "glued digits are not read as months");
  assert.equal(problem("一、二月在 Northwind 实习", "Interned at Northwind in January and February."), null);
  assert.match(problem("入职 3 月后转正", "Became permanent in March.") ?? "", /March/);
  assert.match(problem("营收 1200.5 万", "Revenue 1200.5 in May.") ?? "", /May|number/);
  assert.match(problem("处理 1000/3 批数据", "Processed data in March.") ?? "", /March/);
  assert.equal(problem("2026年十二月到2027年一月", "From December 2026 to January 2027."), null);
  assert.match(problem("二十月", "Worked in February.") ?? "", /February/);
});

test("QA round 2: a month name used as a company name is not a date", () => {
  assert.match(problem("2026 年 6 月实习", "Interned at June in June 2026.") ?? "", /June/);
  assert.equal(problem("2026 年 6 月实习", "Interned in June 2026."), null);
  assert.match(problem("每周一看它", "Monday reviews it every Monday.") ?? "", /Monday/ );
  assert.equal(problem("每周一看它", "Looks at it on Mondays."), null);
  assert.match(problem("每周二看它", "Looks at it on Mondays.") ?? "", /Mondays/);
});

test("QA round 2: the leading-zero rule is for digits the user wrote; 2026.06 is a year and month", () => {
  assert.match(problem("第一名", "Ranked 01.") ?? "", /number 01/);
  assert.equal(problem("2026.06 入职", "Joined in June 2026."), null);
  assert.match(problem("2026.06 入职", "Joined in June 2025.") ?? "", /number 2025/);
});

test("QA round 3: a weekday string needs a strict ending; years with units are not dates; durations are not months", () => {
  const cases = [
    ["每周一到两次组会", "Holds a meeting every Monday.", false], ["每周五到十小时", "Works every Friday.", false], ["每周二到三次汇报", "Reports every Tuesday.", false],
    ["每周三到四天到办公室", "In the office every Wednesday.", false], ["每周一至两次", "Meets every Monday.", false], ["一周一到两次", "Meets every Monday.", false],
    ["一个星期五到六天在实验室", "In the lab every Friday.", false], ["一个礼拜三到四次", "Meets every Wednesday.", false], ["每周二、三次组会", "Meets every Tuesday.", false],
    ["每周三、四天远程", "Remote every Wednesday.", false], ["和同学每周一起刷题", "Practices every Monday.", false], ["每周一起讨论论文", "Discusses every Monday.", false],
    ["每周一上万条数据", "Handles data every Monday.", false], ["每周一上千份问卷", "Handles surveys every Monday.", false], ["每周一讲", "Gives a talk every Monday.", false],
    ["每周一练算法", "Practices every Monday.", false], ["每周一篇技术博客", "Writes a post every Monday.", false], ["每周一份周报", "Sends a report every Monday.", false],
    ["每周一节课", "Teaches a class every Monday.", false], ["每周二十小时在 Northwind 实习", "Interned at Northwind every Tuesday.", false],
    ["每周三天到办公室", "In the office every Wednesday.", false], ["每周四十小时", "Works each Thursday.", false], ["每周五篇文章", "Writes every Friday.", false],
    ["每周一开组会", "Holds a group meeting every Monday.", true], ["周一到周五", "Monday through Friday.", true], ["周一到五去实验室", "Goes to the lab Monday through Friday.", true],
    ["每周一、三、五去实验室", "Goes to the lab on Monday, Wednesday and Friday.", true], ["周六日加班", "Works Saturdays and Sundays.", true],
    ["每周二四上课", "Has class Tuesday and Thursday.", true], ["每周日", "Every Sunday.", true], ["周日", "On Sunday.", true], ["礼拜天", "On Sundays.", true],
    ["每周五晚上", "Fridays evenings.", true], ["每周一看它", "Looks at it every Monday.", true],
    ["营收 2012.3 万", "Revenue grew 3 times since 2012.", false], ["成本 1999.9 元", "Cost fell 9 times.", false], ["营收 2015.5 元", "Revenue came in May.", false],
    ["2026.06 入职", "Joined in June 2026.", true], ["2026.6 入职", "Joined in June 2026.", true], ["2026-6 入职", "Joined in June 2026.", true], ["2026/6 入职", "Joined in June 2026.", true],
    ["实习 3 月", "Interned in March.", false], ["第 3 月转正", "Became permanent in March.", false], ["每 2 月一次汇报", "Reported in February.", false],
    ["2026 年 3 月实习", "Interned in March 2026.", true],
  ];
  for (const [s, en, ok] of cases) assert.equal(problem(s, en) === null, ok, `${s} => ${en} (${problem(s, en)})`);
});

test("QA round 4: only clearly written dates count (year-month numbers, weekday strings, month lengths)", () => {
  const reject = [
    // year.month numbers that are amounts, versions, ratios, ids
    ["营收 2012.3 美金", "Grew revenue 3 times since 2012."], ["营收 $2012.3", "Grew revenue 3 times since 2012."], ["营收 $2015.5", "Revenue came in May 2015."],
    ["处理 2019.5 GB 日志", "Processed logs in May 2019."], ["处理 2019.5 GB 日志", "Processed 5 GB of logs in 2019."], ["平均延迟 2015.6 ms", "Cut latency in June 2015."],
    ["积分 2018.7 分", "Scored in July 2018."], ["处理 2019.10 GB 日志", "Processed 10 GB of logs in 2019."], ["处理 2019.10 GB 日志", "Processed logs in October 2019."],
    ["均价 2012.3，同比上涨", "Price rose 3 times since 2012."], ["营收从 2012.3 增长", "Revenue grew 3 times since 2012."], ["营收 2012.3 欧元", "Revenue in March 2012."],
    ["营收 2012.3 RMB", "Revenue in March 2012."], ["距离 2012.3 公里", "Ran in March 2012."], ["营收 2012.3万", "Revenue grew 3 times since 2012."],
    ["营收 2012.3 k", "Revenue grew 3 times since 2012."], ["营收 2012.3K", "Revenue grew 3 times since 2012."], ["营收 2012.3M", "Revenue grew 3 times since 2012."],
    ["营收 2012.30 万", "Revenue grew 30 times since 2012."], ["2012.13 入职", "Joined in 2012."], ["编号 2019-11", "Filed in November 2019."], ["比例 2019/5", "Ratio in May 2019."],
    ["v2019.5 版本", "Released in May 2019."], ["1.2019.5 版本", "Released in May 2019."], ["2012.3", "Joined in March 2012."], ["带 60 个人", "Led 6 people."],
    ["带 6 个人", "Led 60 people."], ["带 6 个人", "Led 600 people."], ["带六个人", "Led 06 people."], ["第一名", "Ranked 01."],
    // weekdays that are really amounts or words
    ["每周一天在家办公", "Works from home every Monday."], ["每周一天远程", "Remote every Monday."], ["每周二天", "Every Tuesday."], ["每周一日游", "Every Monday trip."],
    ["写周日报", "Writes reports every Sunday."], ["每周日常会议", "Meets every Sunday."], ["每周二手交易", "Trades every Tuesday."], ["每周三维建模", "Models every Wednesday."],
    ["每周一二次", "Meets every Monday."], ["每周一二天", "Meets every Monday."], ["每周一两次", "Meets every Monday."], ["每周一回组会", "Meets every Monday."],
    ["每周一回", "Meets every Monday."], ["每周一见", "Meets every Monday."], ["每周五约 10 小时", "Works 10 hours every Friday."], ["每周五约10小时", "Works 10 hours every Friday."],
    ["每周二约3次", "Meets 3 times every Tuesday."], ["每周一开发一个功能", "Develops a feature every Monday."], ["每周一开源一个项目", "Open-sources a project every Monday."],
    ["每周二/三次组会", "Meets every Tuesday."], ["每周二 到 三次组会", "Meets every Tuesday."], ["每周五 篇文章", "Writes every Friday."], ["每周二，三次组会", "Meets every Tuesday."],
    ["每周二~三次", "Meets every Tuesday."], ["每周二到三", "Meets every Tuesday."], ["每周二-三次", "Meets every Tuesday."], ["每周二–三次", "Meets every Tuesday."],
    ["每周二到三、四次", "Meets every Tuesday."], ["每周一至周三上班", "Works Monday through Thursday."], ["每周五到一", "Works every Wednesday."],
    ["周一、周三上课", "Classes on Monday and Tuesday."], ["周一、二次", "Classes every Tuesday."], ["周一、二次", "Classes every Monday."], ["周一和天", "On Sunday and Monday."],
    ["周一到天", "Monday through Sunday."], ["每周一到二天", "Every Tuesday."], ["每周一到周二天", "Every Tuesday."], ["和周五合作", "Worked every Friday."],
    ["每周一上", "Every Monday."], ["做礼拜三次", "Every Wednesday."], ["周1开会", "Every Monday."], ["每周一开组会", "Holds group meetings every Monday and every Tuesday."],
    ["每周一开组会", "Holds group meetings Monday through Friday."], ["每周一开组会", "Holds group meetings on Mondays and Fridays."], ["每周一开组会", "Holds group meetings with Mon."],
    ["每周日去图书馆", "Goes to the library with Sun."], ["每周日去图书馆", "Talked to Sun every Sunday."], ["每周日去图书馆", "Goes on Sunday to Sun Labs."],
    ["2026年5月实习", "Interned in May and met May."], ["2026年5月实习", "Interned at May Corp in May 2026."], ["2026年5月实习", "Interned in May at May."],
    // month numbers that are lengths of time or ordinals or glued to other words
    ["实习了 3 月", "Interned in March."], ["实习了3月", "Interned in March."], ["工作了 2 月", "Worked in February."], ["过去 3 月处理工单", "Handled tickets in March."],
    ["长达 3 月的项目", "Ran a project in March."], ["历经 3 月", "Finished in March."], ["持续了 3 月", "Lasted until March."], ["头 3 月", "In March."],
    ["用 3 月完成", "Finished in March."], ["花了 3 月完成", "Finished in March."], ["3 月内完成", "Finished in March."], ["前 3 月", "In March."], ["每 3 月", "In March."],
    ["第三月转正", "Converted in March."], ["第 三 月转正", "Converted in March."], ["实习 三 月", "Interned in March."], ["共 3 月", "In March."], ["满 3 月转正", "Converted in March."],
    ["工作 3 年 2 月", "Worked since February."], ["工作3年2月", "Worked since February."], ["五月天演唱会", "Attended in May."], ["在 五月天 演唱会", "Attended in May."],
    ["十一二月", "In November."], ["十月", "In January."], ["九九月", "In September."], ["3.5 月", "In May."], ["v3 月", "In March."], ["13 月", "In March."], ["0 月", "In October."],
    ["2026 年 6 月", "Joined 2026-06-15."], ["和 Mayo 合作", "Worked in May."], ["jun 入职", "Joined in June."], ["Junior 实习", "Interned in June."], ["Decathlon 实习", "Interned in December."],
    ["marathon 2026", "Ran in March 2026."], ["实习 3 月", "Interned in March."], ["第 3 月转正", "Became permanent in March."], ["每 2 月一次汇报", "Reported in February."],
  ];
  for (const [s, en] of reject) assert.ok(problem(s, en), `should refuse: ${s} => ${en}`);
  const pass = [
    ["2026年6月", "Interned in June 2026."], ["2026 年 6 月", "Interned in June 2026."], ["2026.06 入职", "Joined in June 2026."], ["2026.6 入职", "Joined in June 2026."],
    ["2012.3-2015.6 在 Northwind", "At Northwind from March 2012 to June 2015."], ["2012-03 入职", "Joined in March 2012."], ["2012/03 入职", "Joined in March 2012."],
    ["2026年6月至8月", "Interned from June to August 2026."], ["2026年1月和5月", "Interned in January and May 2026."], ["6月至8月", "Interned from June to August."],
    ["3、4 月", "In March and April."], ["从 3 月开始", "Since March."], ["今年 3 月", "In March."], ["十二月", "In December."], ["2026 年 06 月", "In June 2026."],
    ["每周一开组会", "Holds group meetings every Monday."], ["周一到周五", "Monday through Friday."], ["周一到五去实验室", "Goes to the lab Monday through Friday."],
    ["每周一、三、五去实验室", "Goes to the lab on Monday, Wednesday and Friday."], ["周六日加班", "Works Saturdays and Sundays."], ["每周二四上课", "Has class Tuesday and Thursday."],
    ["每周日", "Every Sunday."], ["礼拜天", "On Sundays."], ["每周五晚上", "Fridays evenings."], ["周一周三周五上课", "Classes on Monday, Wednesday and Friday."],
    ["周一和周三上课", "Classes on Monday and Wednesday."], ["每周一上午", "Every Monday morning."], ["第 6 名", "Ranked 06."],
  ];
  for (const [s, en] of pass) assert.equal(problem(s, en), null, `should pass: ${s} => ${en} (${problem(s, en)})`);
});

test("everything else stays strict", () => {
  assert.match(problem("2026 年 6 月实习", "Interned in June 2026 at Contoso."), /Contoso/);
  assert.match(problem("2026 年 6 月实习", "Interned in June 2026 and used Python."), /Python/);
  assert.match(problem("2026 年 6 月实习", "Interned in June 2026 for 12 weeks."), /number 12/);
  assert.match(problem("2026 年 6 月实习", "Interned in 2026-07."), /number 07/);
  assert.match(problem("2026 年 6 月实习", "Interned in 2026-06-15."), /number 15/);
  assert.match(problem("SQL 会一点", "Uses SQL daily."), /modest/);
  assert.equal(problem("SQL 会一点", "Knows a little SQL."), null);
  // only the leading zero is forgiven
  assert.match(problem("第 6 名", "Ranked 60th."), /number 60/);
  assert.equal(problem("第 6 名", "Ranked 06th."), null);
});
