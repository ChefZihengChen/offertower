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
  assert.equal(problem("每周一看它", "Looks at it every Mon."), null);
  assert.equal(problem("星期日去图书馆", "Goes to the library on Sunday."), null);
  assert.equal(problem("礼拜天去图书馆", "Goes to the library on Sunday."), null);
  assert.equal(problem("周日去图书馆", "Goes to the library on Sunday."), null);
  assert.match(problem("每周二看它", "Looks at it every Monday."), /Monday/);
  assert.match(problem("每周二看它", "Looks at it every Monday."), /周二/);
  assert.match(problem("每周一次看它", "Looks at it every Monday."), /Monday/, "'weekly, once' is not Monday");
  assert.match(problem("经常看它", "Looks at it every Friday."), /Friday/);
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
