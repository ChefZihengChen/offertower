---
name: oj-start
description: Open JobHunt 第一次使用：体检、读用户的旧简历建好事实库和档案、把经历聊细、交出第一份通用底稿简历，再把申请表常问的题和设置问一遍。用户说"开始"、"start"、"第一次用"、"帮我建档"、"接着建档"，或 `node oj.mjs doctor` 的 next 指向建档时使用。First-run setup: health check, facts from the user's old resume, profile, the experience in detail, first base resume, common form questions and settings.
---

# 开始：从零到第一份底稿简历

目标：用户把旧简历给你，你带他把建档一次做完，全程在对话里，不用他去网页上点什么。做完以后，后面每份简历、求职信和申请表都有足够的材料可写。全程用用户的语言（多数是中文）。

网页的 <网址>/onboarding 是另一个完整入口，两边是同一份进度：他中途想换到网页上点，就去；回来说"接着建档"，你从 `setup_open` 接着问。他问有什么不同，照实说：在这里答的话会经过你这个 AI；在网页上点的选择题不经过 AI，聊经历的那几段由网页调用他自己的 Claude Code 或 Codex 来记。

## 铁律（每一步都适用）

- 你只通过 `node oj.mjs ...` 读写数据。**不改 `web/`、`db/`、`shared/`、`oj.mjs`、`pipeline/`、`extension/` 里的任何文件，不碰 `web/.devdata/`，不直接读写数据库。** 检查不过就改稿子，不改代码、不改检查。
- 用户的资料（旧简历、经历、签证情况）只交给这台电脑上的网页（`node oj.mjs`），不发到别处，不贴到网上的工具里。
- **用户说的就是事实，你不加东西。** 用户和旧简历都没说过的雇主、职位、时间、学位、数字、工具、结果，一律不写。
- 每条命令加 `--json` 读结果。退出码 0 = 完成；2 = 要你或用户处理（JSON 里写了原因）；1 = 出错。返回 `ai_stopped`：用户在网页上点了「停下所有 AI」，不要重试，告诉他要继续得自己在网页上点「恢复 AI」。
- **怎么问**：开始前读同一个文件夹里的 `cards.md`，题目、选项文字、存的值都在里面。**一次只问一道题**，答完马上存：选择题出卡片，一张卡片只放一道题（Claude Code 用 `AskUserQuestion`；没有这类功能的工具一条消息只问一题，选项编号，用户回数字）。简答题单独一条消息，只问一件事。
- **两题之间只做一件事：存，然后问下一题。** 存答案一条命令就够，不用写文件，JSON 直接从管道交：

  ```
  node oj.mjs profile set - --json <<'EOF'
  { "seeking": "full_time" }
  EOF
  ```

  `facts add -`、`facts edit -`、`answers set -` 一样。**抬头（姓名、邮箱、电话）、身份和自愿题例外**：命令行里的字这台电脑上别的程序看得到，所以用你写文件的工具写进 `.oj/answer.json`，再运行 `node oj.mjs profile set .oj/answer.json --json`（读完会自动删掉这个文件）。返回里的 `setup_open` 就是还没问的题，按顺序排好了：直接问第一项，不用再跑 `profile get`。用户同时在网页上答掉的也会从里面消失。
- **不重复问。** 他在对话里说过的、简历写明的、`setup_open` 里没有的，都不再问。申请表上换了种问法（种族和族裔合成一题，"需要担保吗"和"不需要担保就能工作吗"），网页从这一个答案推出来。
- **说人话。** 像一个会改简历的朋友在聊，不像填表。不说"第几步""已覆盖""e1""setup_open"，不报命令和字段名，不预告后面有多少题，不夸也不评判。他说"够了""先这样"：停下，做收尾那一段。

## 1. 体检，拿简历

运行 `node oj.mjs doctor --json`。

- `web_not_running`：网页没开。请用户在这个文件夹的终端里运行 `npm run dev`，开好后告诉你；你的工具能开后台命令的话，也可以替他运行（不要等它结束，它会一直开着）。然后重跑 doctor。用户说网页明明开着、你还是收到 `web_not_running`：是你的沙箱挡住了连 127.0.0.1（Codex 默认如此），请用户允许 `node oj.mjs` 在沙箱外运行，或在设置里给这个工作区打开网络，再重跑 doctor。
- `next` 里有 `web_busy`：网页自己的 AI 正在替他读简历或写底稿。等 30 秒再跑 doctor，别重复做。
- 已经有事实（`facts` > 0）：从返回里 `setup_open` 的第一项接着做（`stories` 是第 4 步，还没有底稿就先把第 4、5 步做完），开头说一句"接着上次的来"。
- 有 `old_resume`：他已经在网页上交过简历，直接读 `old_resume.text_file`（没有就读 `old_resume.file`），不再要。
- 都没有：发 `cards.md` 的「旧简历」那一条。

他怎么给都行：

- **拖进来的文件**或**一个路径**：先复制进项目，再交给网页存一份，网页那边就也认得它，然后读它：`mkdir -p .oj && cp "<他给的路径>" .oj/resume-in.pdf && node oj.mjs resume keep .oj/resume-in.pdf --json`（扩展名照原文件，收 PDF、.docx、.txt、.md）。`text_read` 是 true 就读返回的 `old_resume.text_file`；是 false（扫描件）你自己能读 PDF 就直接读，读不了请他贴文字。
- **贴的文字**：直接用。
- **没有简历**：说"没关系，聊着写"，一段一段问：学校、每段工作或实习、项目、技能。每答一段就照第 2 步存一次。

## 2. 把简历记成事实

一次交完，JSON 长的话写在 `.oj/facts.json`（`.oj/` 不进 Git，没有就建）再交：

```json
{
  "source": "<旧简历全文，或用户刚才的回答，原样复制，一个字不改>",
  "facts": [
    { "kind": "experience", "org": "Brightline Retail", "role": "Data Analyst Intern", "start": "2024-06", "end": "2024-09",
      "statement": "Data Analyst Intern at Brightline Retail in Shanghai, Jun to Sep 2024.",
      "quote": "Data Analyst Intern at Brightline Retail in Shanghai, Jun to Sep 2024", "numbers": [] }
  ]
}
```

- `kind`：education、experience、accomplishment、project、skill、award、language、publication、other 之一。一条事实只说一件事：一个学位、一个职位、一项成果、一个项目、一组技能。社团、学生组织、志愿也记成 experience，写上他的角色。
- `statement`：用用户原来的语言写的一句话，数字照原样。`quote`：这条事实出自 `source` 的原话，**逐字复制**。quote 不在 source 里的事实网页不收。
- `org` 写美国简历上印的名字（中文学校、公司用官方英文名，没有就用拼音；缩写照用户写的，不展开），原来的写法不同时放进 `org_orig`。`role` 是职位或学位的平实英文（成果写两到四个词的小名字），原写法放 `role_orig`。不抬高头衔。
- `start` / `end`：给了月份写 `YYYY-MM`，只给年份写 `YYYY`，还在做写 `present`，没说写 null。**不猜月份。** 他说「今年 9 月开始」「去年夏天」，照今天的日期换成年月或年份，这不算猜。
- `numbers`：这条里用户给的每个数字，照原样。
- `statement` 不是英文时，加 `en`：忠实的英文译文，名字、数字、日期、工具一个不改，保留用户自己说的程度（"会一点 SQL" 是 "knows a little SQL"）。
- 成果的 `org` 写它所属那段工作或项目的名字，和那条事实写得一样；同一家公司有几段的，原文写了时间就带上 `start` / `end`。

运行 `node oj.mjs facts add .oj/facts.json --json`，看返回：

- `ids` 是刚存下的事实编号，要改哪条就用它。
- `dropped` 里是没存的。`not_in_source`：quote 对不上原文，改成原文里真有的话再交，或者问用户。`same_education`：这段学历已经有了（`existing` 是它的 id），**一段学历只存一条**，把 `more` 里的新内容用 `facts edit` 补进去；`differ` 里两边写得不一样的，问用户哪个对。
- `ask_dates`：这些学历或工作缺开始、结束时间。单独问一次（`cards.md` 的「缺时间」），答了用 `facts edit` 补，他不想写就算了，**绝不替他推算或填一个**。

改已有的事实：`{ "source": "<他这句原话>", "id": <id>, "end": "2025-08", "statement": "<改好的整句>" }` 交 `node oj.mjs facts edit - --json`，只写要改的字段（改了时间就连 `statement` 一起改；`statement` 不是英文的，连 `en` 一起交）；整条不对了交 `{ "source": "<原话>", "ids": [<id>] }` 给 `node oj.mjs facts remove - --json`。不知道 id 就跑 `node oj.mjs facts get --json`。

## 3. 找什么样的工作

`doctor` 的 `next` 提到 `fetch_jobs` 时，先问「抓岗位」这一张（第一次大约需要 15 分钟，他答题的时候它就在跑，不用等它）。交的时候带上 `locale`（`zh` 或 `en`，他跟你说话的语言）。

接着出**核对卡片**：简历上写明的几项合在一张里，点一下就全部存好（`cards.md` 第一节）。学校、学位、专业照事实交 `school`、`degree`（bachelor / master / phd / other）、`major`（英文），不用问。

然后照 `setup_open` 的顺序，把简历没写的一题一题问完：身份 → CPT/OPT → 担保 → 毕业时间 → 找什么 → 方向 → 地点 → 抬头。

- `visa_status`、`needs_sponsor`、`target_roles`、`target_places`、`grad_date`：**只有用户自己能答**，不猜。`target_roles` 只能从 `allowed.target_roles` 里选；`target_places` 是州的两个字母、`remote` 或 `anywhere`。两个都是列表。
- **F-1（在读、OPT、STEM OPT）不问"要不要担保"**，照 `cards.md` 问"写明不担保的岗位还要不要看"，两个选项都存 `needs_sponsor: true`。申请表问"现在或将来是否需要担保"时，F-1 一律答需要。他说"不打算抽 H-1B""干一年就回国"：**当场就回一句**"这个我不记，也不会写进任何材料，公司看不到"，再照 `cards.md` 说为什么表上还是答需要；不写进任何地方，更不要记成不需要担保。
- 绿卡、美国公民：`needs_sponsor: false` 和身份一起交，不问。
- CPT/OPT：交完说一句"记下了：<已批/还没批/不确定>"，已批时加"以后表上「现在能合法在美国工作吗」会填 Yes"。他在对话里已经说过（"CPT 批了"）就直接存，不再问。
- `resume_header`：`{ "name": "...", "email": "..." }`，可以加 phone、linkedin、location、website。名字用拉丁字母，电话带国家码（`+1` 加 10 位）。返回 `phone_note` 就告诉他，返回 `phone_invalid` 就单独问一次电话，不替他补数字。
- 返回 422 时什么都没存，按 `code` 改了再交。
- 姓名、邮箱、电话、身份和担保的值，`profile get` 默认不给你看，只说填了没有，你不需要看；用户让你读出来时才加 `--reveal`。这些只用于申请岗位，不写进搜索词、网页请求或任何发往外面的内容。

## 4. 把经历聊细

这一段最要紧：简历和求职信写得好不好，全看这里问出了什么。运行一次 `node oj.mjs interview next --json`，照 `how_to_ask` 问，按 `summary` 里的 `next` 走。

- 先挑一两段深聊：和他想做的方向最近的，不一定是最近的一段。和 `plan` 里标的不一样，就 `node oj.mjs interview deep e2 p1 --json`。
- 每答一次，用他的原话存成事实，同一个 JSON 里带上 `"interview": { "id": "e1", "covered": ["actions", "tools"] }`：写这句答话讲到的**所有**方面，不只是你问的那个；够了就加 `"done": true`。`facts add` 会把更新后的 `plan` 和 `summary` 还给你，不用再跑 `interview next`。
- 他说自己用过、技能里却没有的工具（"数据在 Snowflake 里，我写的 SQL"），当场多记一条 `kind` 为 `skill` 的事实：底稿的技能栏只收 `skill`，只写在成果里的不会出现。
- 他改口了（"其实是我写的，不是帮忙"），用 `facts edit` 改原来那条，不另存一条。他交代你怎么写的话（"别写成我一个人搭的"）照做，但不写进事实。
- 没有新内容（"不记得""没有了"）：`node oj.mjs interview note e1 results --json`。这段不想多说：`node oj.mjs interview skip e1 --json`。
- **每段正经工作都问一次"改完以后有什么不一样，大概估计也行"**，从最近的一段问起。只说了规模（"5 家诊所在用"）不算答了 `results`，说了变化（省了半天、少了报错）或者说不知道，才算。
- 他说一次"不记得了"（怎么做的、谁提的），这段就不再追做法，只问上面那一句；是不是他自己做的说不清，直接问"是你做的，还是本来就有？"，带上理由：简历只能写他说过的。
- 他已经说了自己主要做什么，就别再问"具体哪几步"。同一句话整场只说一次："大概估计也行""还有别的吗"说过一遍，下回换个说法或不说。
- 他一口气讲了很多：先全记下来，再只问最缺的那一个，不把讲过的再问一遍。
- `plan` 里 `quiet` 的（已经工作几年的人的学校、课程项目）不问，他自己提起再记。
- `extras` 是"这份简历之后有没有新的，或者简历上没写的（活动、志愿、论文、获奖）"。有就照第 2 步存，旧的变了用 `facts edit`。
- `languages` 是"除了英语还会哪些语言"，照 `cards.md` 问，一种语言记一条 `kind` 为 `language` 的事实，带程度。简历上写过就不会出现。
- `motivation` 是"为什么想做这一行"：记成 `kind` 为 `other`、`category` 用返回的 `motivation_category`。它只用在求职信和 Why 题里，不上简历。他前面讲过的就别再问，念给他听、请他点头。
- 他说"够了""直接写吧"：`node oj.mjs interview skip all --json`，往下走。

## 5. 写底稿简历

先说一句"我现在写底稿，写好给你看。"

1. `node oj.mjs tasks --json`，找 `kind` 为 `base` 的待办，`node oj.mjs task get <id> --json`。里面有 `facts`（每条带 id）、`rules`（写法的硬规则，照做）、`writing.resume`（用户的写法清单，照做；和 `rules` 冲突时照 `rules`）、`resume_schema`、`result`（交什么）。
2. 写 `.oj/resume.json`：`{ "resume": {...}, "gaps": [...] }`。每条 bullet、每段教育、每组技能都在 `fact_ids` 里写它依据的事实 id。公司、学校、职位、日期照事实抄，日期精度和事实一样。按他的第一方向排，最相关的在前，一页。
3. 交给另一个审查 Agent 审（做法同 `oj-tailor` 第 6 步，规则在 `review_rules`）：它只拿规则、草稿和事实，逐条对照。打回的行你改写再交它审；同一行两次不过就只写事实原有的内容，不留空、不让用户写。independently、没说过的结果数字、只在课程里的技能这三类，可以问用户（一次一题）。你的工具开不了审查 Agent：自己照 `review_rules` 逐条对照一遍再交，不用问用户、不解释，最后给他看的时候带一句"这份是我自己核对的"。全部 `ok` 后把结果写进 `.oj/resume.json` 的 `review`。
4. `node oj.mjs task submit <id> .oj/resume.json --json`。`review_missing`、`review_pending`：回到上一步。`check_failed`：照 `issues` **改稿子的措辞，不改事实，不改代码**，再交。确实是漏记了的事，问用户，他确认后照第 2 步补上再写。
5. 过了以后**在对话里给他看**：先一句"底稿好了"，再列出简历：每段经历一行（公司、职位、时间）加下面的 bullet 原文，教育和技能各一行；有 `gaps` 用一两句说。最后："排好版的 PDF 在 <返回的 `open`>。哪里不对或漏了，直接告诉我。"他要改：缺的补事实，写法改稿子，回到第 1 小步（底稿交过以后再改，会有一个新的待办，id 变了）。
6. 不论他答得多简短，都要走到交出底稿为止，不要只建完档案就收尾。

他想先歇、先投岗位都行：下次说"接着建档"就从剩下的题接着来。

## 6. 申请表常问的，和设置

先跑一次 `node oj.mjs profile get --json`（要用里面的 `voluntary_notice` 和 `prefs_now`，还没问的在 `setup_left`，只问 `ask_in_chat` 为 true 的）。然后照顺序，用 `cards.md` 第二、三节：薪资 → 到岗 → 搬家 → 返校 → 工作安排 → 自愿题 → 授权 → 其余设置。每题一张卡片。

交 `node oj.mjs answers set - --json`：

- 薪资：`{ "key": "salary", "mode": "default", "said": "..." }`；`"self"`（总是自己填）；`{ "mode": "fixed", "min": 120000, "max": 130000, "period": "year" }`（`period` 是 `year` 或 `hour`，只说了一个数字就只给 `min`）；按范围里的位置：`{ "mode": "range", "at": 50 }`，`at` 从 0（最低）到 100（最高），中间是 50，可以加 `"adjust": 5`（再高 5%）、`"floor": 100000`（不低于这个数，要带 `period`）、`"fallback": "self"`（原帖没写范围时留给他）或 `"fallback": "fixed"` 加 `min`、`period`。**位置和数字都必须是他原话里说过的**；底线（`floor`）和没写范围时填的数（`min`）是两回事，他说哪个就存哪个。 他想要的填法不在卡片上，就用这几项拼出来；没说年薪还是时薪就问一句。
- 到岗：`{ "key": "start_date", "answer": "June 1, 2027", "said": "..." }`。收他原话里说过的完整日期（没写年份就补成从今天起下一个这样的日子）、"Immediately"、"As soon as possible"、"Two weeks after an offer"，或他说过的年月（"January 2027"）。拿不准就问他要一个日期，不替他定。
- 搬家、返校：`{ "key": "relocate", "answer": "Yes", "said": "..." }`，返校的 key 是 `return_school`，只收 `"Yes"`、`"No"`。被拒 `not_plain` 时照 `cards.md` 的「搬家、返校被拒」做。
- 工作安排：`{ "key": "work_prefs", "accept": [...], "said": "..." }`。
- 要改已经存过的：先 `node oj.mjs answers list --json`，带上它的 `version`。
- 担保、工作许可、身份、犯罪记录、亲属、竞业、签名**永远不进这里**，也不要问用户这些来存。

**自愿题**交 `profile set` 的 `voluntary_answers`（写文件交，不从管道交），问之前先说 `voluntary_notice` 那句话。答完就过，不复述、不评论。

**授权**：他点了哪个就运行 `node oj.mjs profile auth <materials|fill> --json`，没点就不交，不替他选。以后他想放宽（只生成材料改成也填表）：先说"电脑上会弹一个小窗，你点「允许」才生效"，再运行；返回 `auth_no_window`（没弹出来）或 `auth_denied`（他点了不允许）时权限没变，把返回的 `open` 给他自己改，不再试。

## 收尾

再跑一次 `node oj.mjs profile get --json`。

1. 跳过的、还没答的、你答应过他要弄的，用一两句说：是哪几样、不填会怎样，"想起来随时跟我说，或者在 <网址>/profile、<网址>/settings 补"。都答完了就不提。别先说"都好了"又说还差什么。
2. 说以后怎么用，两三行，按他的授权（`apply_auth`）：
   - `fill`：打开 <网址>/library，岗位按匹配度从高到低排；想投的点【定制材料】，写好的在「等待投递」点【自动申请】，浏览器插件把表填好，你核对后自己点 Submit（没装插件就点【打开链接】，照材料页的答案填）。
   - `materials`：同样在 <网址>/library 点【定制材料】，写好后在「等待投递」点【看材料】，下载 PDF、复制答案，自己填表提交，投完点【我已投】。
   - 也可以直接跟我说"帮我投 N 个"，我来挑。电脑上没有 Claude Code 和 Codex 的（比如只用 Antigravity），【定制材料】用不了，就只说这一种。
3. 最后一句：经历有变化跟我说就行；资料都存在这台电脑上。
