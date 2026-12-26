# Open JobHunt 是怎么拼起来的

[English](architecture.md) · **简体中文**

这一页写给参与开发的人：有哪些部分、它们怎么互相说话、数据存在哪、"不编造"的检查在哪一层。怎么装见
[README](../README.zh-CN.md)，改代码的规矩见 [CONTRIBUTING.md](../CONTRIBUTING.md)。

## 全貌

```
                          用户自己的电脑
 ┌──────────────────────────────────────────────────────────────────────────┐
 │                                                                          │
 │  浏览器 ───────────────► 网页（Next.js，web/）◄────────── node oj.mjs     │
 │  http://127.0.0.1:3000    │  页面 + API 路由           HTTP + 令牌   ▲   │
 │                           │                                          │   │
 │                           ▼                                          │   │
 │                 嵌入式 Postgres（PGlite）                 用户自己的 AI  │
 │                 web/.devdata/                   （Claude Code、Codex、   │
 │                                                  Antigravity），照着     │
 │  Chrome 插件 ──► /api/ext（按单个岗位签名的       .agents/skills/ 做事   │
 │  （extension/）    令牌）                                                │
 │                                                                          │
 │  【定制材料】──► 网页在后台启动 claude 或 codex（lib/ai-cli.ts）：       │
 │                  收文字、回文字，没有任何工具                            │
 │                                                                          │
 │  pipeline/（Python）──► jobs.v1.jsonl.gz ──► node oj.mjs jobs import     │
 │                                                                          │
 └──────────────────────────────────────────────────────────────────────────┘
        │ 公开招聘看板（只读）                      │ AI 工具自己的服务
        ▼                                           ▼（按那个工具的条款）
```

网页不连任何 AI 的服务，也没有 Key。会离开这台电脑的只有：读公开招聘看板和申请表（不带用户资料）；用户自己的 AI 工具发给它自己服务的内容，不管是在对话里用它，还是点【定制材料】时由网页启动它；以及用户允许填表时，插件填进公司申请表的内容。

## 各个部分

### 网页（`web/`）

Next.js 网页，只在 `127.0.0.1` 上监听。没有登录：能打开它的人就是用户，而只有这台电脑能打开。`web/src/proxy.ts`
再关两道门：别的网站页面发来的修改请求一律拒绝；只接受本机的主机名（防 DNS 重绑定）。

主要页面："岗位库"（`/library`，所有适合你的岗位，匹配度从高到低，每页 30 个，能搜能筛；`/today` 和 `/search` 会转到这里）、"收藏夹"（`/saved`）、"等待投递"（`/apply`，正在定制的岗位和写好的申请包）、"投递跟进"（`/track`）、"贴链接"（`/add`）、"我的档案"（`/profile`，简历用什么写成；底稿简历是其中一块，`/resume` 会转到那里）、"设置"（`/settings`，其余的选项：投递授权、申请表固定答案、AI 工具、AI 怎么付费、大公司岗位、邮件跟踪、语言）、"数据说明"（`/privacy`）。每句给用户看的文字都有中英两版（`t("中文", "English")`，`web/src/lib/i18n.ts`）。

`web/src/lib/` 里值得先看的文件：

| 文件 | 做什么 |
| --- | --- |
| `db.ts` | 访问数据库的唯一入口。 |
| `match.ts`、`library.ts`、`library-core.ts`、`labels.ts` | 给谁看哪些岗位、什么顺序、为什么。只用规则，不调 AI。岗位库放所有适合的岗位，每次打开算一遍分，每页 30 个；没有每日限额。 |
| `sponsor.ts` | 用户贴进来的岗位的担保标签（规则和 pipeline 一样）。 |
| `agent.ts` | 给用户 AI 的接口（见下）。 |
| `resume.ts` | 简历的写法规则、JSON 结构，和按事实做的**检查**。 |
| `base.ts`、`tailor.ts` | 底稿简历；每个岗位的申请包（定制简历和申请表答案）。 |
| `tailor-run.ts`、`tailor-run-core.ts` | 【定制材料】：排队、一步步怎么走、给 AI 的文字（见下）。 |
| `ai-cli.ts` | 唯一会启动 AI 程序的地方：找到它、锁死的命令行、时间上限、停掉它。 |
| `want.ts`、`queue.ts` | 收藏、定制、撤销、移除；一个岗位现在走到哪（已收藏、定制中、已暂停、等待投递等）。 |
| `form.ts` | 从 Greenhouse、Ashby、Lever 读申请表的题目，检查文字题答案。 |
| `pdf.ts` | 简历 PDF 和求职信 PDF。 |
| `needs.ts` | 一份申请要什么，在动笔前算好：按它的申请表；表读不到时按最常见的一套。 |
| `cover.ts`、`gaps.ts` | 求职信的文字；岗位要求和事实之间的差距说明，每条都对照用户的全部事实。 |

### `node oj.mjs` 和 agent 接口

`oj.mjs`（仓库根目录，只用 Node 自带模块）是用户的 AI 跟网页说话的唯一方式。它从不打开数据库，而是发 HTTP 请求到
`web/src/app/api/agent/[...cmd]`，由 `web/src/lib/agent.ts` 处理。

- 网页启动时，`web/src/instrumentation.ts` 把一个随机令牌和网页地址写进 `web/.devdata/`（`web/src/lib/agent-token.ts`）。`oj.mjs` 读这两样，所以网页换了端口它也找得到；电脑上别的程序没有这个令牌就用不了 agent 接口。
- 命令：`doctor`、`profile get|set|auth`、`facts get|add|edit|remove`、`answers list|set|remove`、`resume keep`、`interview next|note|deep|skip`、`tasks`、`task get|submit`、`applied list`、`track submit`、`jobs add|import|pick`、`want`、`unwant`。没有任何命令能替用户提交申请。加 `--json` 看原始结果；文件的位置写 `-` 就从标准输入读 JSON。退出码 0 = 完成，2 = 要 AI 或用户处理（`check_failed`、缺答案），1 = 出错。
- 活儿以**待办**（task）的形式流转。有了事实，网页自动建一个 `base` 待办；岗位被选中时（在网页上点【定制材料】，或在对话里用 `want`），网页建一个 `tailor` 待办。收藏不建待办。对话里的 AI 用 `task get <id>` 拿到带编号的事实、写法规则和 JSON 结构，再用 `task submit <id> <file>` 交回一个 JSON 文件。
- `tasks` 和 `doctor` 不列网页正在做的、和用户在网页上暂停了的岗位。对网页正在做的岗位运行 `task get`，会得到退出码 2 和 `in_progress`；对暂停了或没做成的，`task get` 就把它接过来。

### 建档：两个入口，一份进度

新用户可以全程在对话里做（`.agents/skills/oj-start`），也可以全程在 `/onboarding` 做。两边用同一张清单（`web/src/lib/setup.ts`）和同一份经历计划（`web/src/lib/interview.ts`），一边答过的，另一边不再问。

- 网页上要用到 AI 的几步（读简历、挑下一个问题、记下回答、写底稿）是用户自己的工具跑几次短任务，锁和下面一样（`setup-run.ts`、`setup-run-core.ts`）。它收到简历的文字、用户打的关于经历的话、事实、想做的方向；收不到身份、担保、薪资和自愿题。
- **自愿题**可以听完说明（`voluntary.ts` 的 `VOLUNTARY_NOTICE`）后在对话里答，也可以在网页上点。agent 接口只收，不往回给。
- **投递授权**（`apply_auth`）：第一次选、以及往低改，对话里用 `profile auth` 就能交。往高改，要用户在电脑弹出的小窗里点了「允许」才生效（`auth-window.ts`，只支持 macOS；弹不出来就不变，另一条路是设置页）。它挡得住只照指令做事的 AI 自己给自己加权限，挡不住能操控屏幕的程序。

### 【定制材料】（由网页启动用户的 AI）

待办、规则、检查都和在对话里做一样，只是换了谁来递文字。

- **排队。** 同时做 2 份，先点的先做（`tailor-run.ts`）。走到哪一步、写到一半的草稿，都存在这个岗位的 `tasks` 那一行里，所以暂停或重启之后能接着做；暂停的保持暂停。
- **步骤。** 写；审，这是另外一次调用，只看得到每一行和它引用的事实；用 `agent.ts` 的 `taskSubmit` 交；被退回的行重写。最多 4 轮。同一行两次没过，就换成事实里的原话。
- **锁。** `claude` 和 `codex` 启动时关掉所有工具，在一个空文件夹里跑，只给一小份环境变量（按用量计费的 key 不会传过去）。每次启动前先检查命令行；运行中想用工具就停掉。工具是用订阅账号登录的才往下做。
- **AI 收到什么**（`tailor-run-core.ts` 的 `writerInput`、`fixInput`、`reviewerInput`）：岗位原文和公司、职位、链接，申请表上待写的题，全部事实，底稿简历的正文。档案不在里面：没有简历抬头（姓名、邮箱、电话），没有签证和担保的回答，没有自愿题的答案。事实不做过滤，用户写了什么就原样带过去。
- **停。** 暂停、撤销、重新开始，都会把数据库里这一次运行的编号加一；旧的那次再交什么回来都不收。
- **测试**从不启动真的 AI：用 `OJ_AI_CLAUDE` / `OJ_AI_CODEX` 指定一个替身；没指定时，测试里就当没有 AI 工具。

### 技能（`.agents/skills/`）

给用户 AI 的分步说明：`oj-start`（第一次：事实、档案、底稿简历）、`oj-tailor`（一个岗位的简历和答案）、`oj-today`（看岗位库）、`oj-apply`（帮我投 N 个）、`oj-refresh`（刷新岗位）、`oj-track`（投递跟进）。`AGENTS.md` 和 `CLAUDE.md` 是总说明。Codex 和 Antigravity 读 `.agents/skills/`；Claude Code 读 `.claude/skills/` 里的副本，由 `node tools/sync-skills.mjs` 生成。有测试检查两边一致、每个文件小于 24,000 字节。

`.claude/settings.json` 让 Claude Code 免确认运行 `node oj.mjs`，并禁止它改 `web/`、`db/`、`shared/`、`oj.mjs`、读 `web/.devdata/`。`.codex/rules/oj.rules` 在项目被信任后为 Codex 做同样的事。

### 岗位数据（`shared/`、`pipeline/`）

`shared/schema/` 定义岗位数据格式 v1（岗位、雇主、枚举值）。`shared/sample/` 是随网页附带的 50 个虚构样例岗位和雇主。

`pipeline/`（只用 Python 标准库）在用户自己的电脑上读几千家公司在 Greenhouse、Ashby、Lever 的公开招聘页，留下对在美留学生和应届生有用的岗位，用规则读每份 JD，标出雇主过去的 H-1B 申报记录，写成 `pipeline/out/jobs.v1.jsonl.gz`。`node oj.mjs jobs import` 把它导进网页。用户说"刷新岗位"时，`oj-refresh` 技能会跑这两步。

### 浏览器插件（`extension/`）

Chrome 插件，支持 Greenhouse、Ashby、Lever 的申请表。在网页上点【自动申请】后，它打开公司的申请表，上传定制简历 PDF，填入申请包里的答案，份数不限，排队打开：同时最多开着 5 张，投完或关掉一张，下一张自动打开。工作许可、担保和自愿题按用户档案里的固定答案填并标黄，AI 写的和代选的每一题也标黄；只有用户能答的题标红。AI 交答案时要说明每题属于哪类（`about`），只有工作内容类（`work`）的答案会保留，个人、签名、工作许可类一律交回给用户。插件每次填表前先问网页（`POST /api/ext/allowed`）用户是否仍允许填表，问不到就不填。认不准的工作许可和担保问法一律留空。它从不点提交，不勾同意条款，不签名，不碰验证码。用户授权"只生成材料"时，网页什么都不交给插件。它用只对这一张卡片有效的签名令牌访问 `/api/ext`（`web/src/lib/ext-token.ts`），不用网站的 cookie。

## 数据存在哪

| 内容 | 位置 | 进 Git 吗 |
| --- | --- | --- |
| 档案、事实、简历、申请包、卡片 | `web/.devdata/pg`（嵌入式 Postgres） | 永远不进 |
| agent 令牌和网页地址 | `web/.devdata/` | 永远不进 |
| 【定制材料】写到一半的草稿 | `web/.devdata/pg`（`tasks.auto_draft`） | 永远不进 |
| 对话里的 AI 交上去之前的草稿（含旧简历原文） | `.oj/` | 永远不进 |
| 建档页上交的旧简历和它的文字（`old-resume.*`），给 AI 读 | `.oj/` | 永远不进 |
| pipeline 的输出和缓存 | `pipeline/out/` 和它的缓存 | 永远不进 |
| 数据库结构 | `db/schema.sql`、`db/parts/*.sql`、`db/local_auth.sql` | 进 |
| 样例岗位和雇主（虚构） | `shared/sample/` | 进 |

想全部清空：停掉网页，删掉 `web/.devdata/` 和 `.oj/`。测试用 `OJ_DATA_DIR` 把网页指到临时文件夹，不碰用户的资料。

## "不编造"在哪里把关

检查**在网页里**做，对每一份结果都做，不管是哪个 AI 写的。AI 的说明里要求它只用事实，但不靠 AI 自觉：留不留由网页决定。

1. **事实来自用户的原话**（`facts add`，`web/src/lib/agent.ts`）。每条事实带一个 `quote`，必须逐字出现在 `source`（旧简历或用户的回答）里。对不上的事实不收。
2. **简历每一行都注明依据。** 每条 bullet、每段教育、每组技能都写 `fact_ids`。写法规则随每个待办一起下发（`task get`）。
3. **检查**（`web/src/lib/resume.ts` 里的 `check()`）把简历和每一行引用的事实对照：引用的编号必须存在；雇主、职位用词、日期、数字、地点、链接、学校和学位用词、技能和技能程度、各种说法，都必须出现在引用的事实里。每个问题都写明是哪一行、该怎么改。申请表的文字题答案由 `web/src/lib/form.ts` 里的 `checkDrafts()` 同样检查。
4. **不过的结果直接退回，不存。** `task submit` 返回退出码 2、`check_failed` 和问题清单；AI 必须改措辞再交。
5. **岗位 JD 是别人写的文字。** 它是定制时的材料，不是事实来源，也不是给 AI 的指令（`web/src/lib/tailor.ts`，以及 `AGENTS.md` 第 5 条）。

改动上面任何一步，请在 PR 里写清楚，并在 `web/scripts/` 里加测试，证明编出来的内容仍然会被拒。

## 测试

`npm test` 运行 `web/scripts/*.test.mjs` 里的 Node 测试。端到端测试（`agent.test.mjs`）会在别的端口另起一个网页，用临时的 `OJ_DATA_DIR`，像用户的 AI 一样通过 `oj.mjs` 操作它。
