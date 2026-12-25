---
name: oj-start
description: Open JobHunt 第一次使用：体检、读用户的旧简历建好事实库和档案、交出第一份通用底稿简历。用户说"开始"、"start"、"第一次用"、"帮我建档"，或 `node oj.mjs doctor` 的 next 指向建档时使用。First-run setup: health check, facts from the user's old resume, profile, first base resume.
---

# 开始：从零到第一份底稿简历

目标：用户把旧简历给你，你主动带他把档案建完整：一次只问一道只有他知道的题，能点选的出选项让他点，最后在网页上看到一份检查通过的底稿简历。没做完的告诉他在「我的档案」「设置」哪里补。全程用用户的语言（多数是中文）。

## 铁律（每一步都适用）

- 你只通过 `node oj.mjs ...` 读写数据。**不改 `web/`、`db/`、`shared/`、`oj.mjs`、`pipeline/`、`extension/` 里的任何文件，不碰 `web/.devdata/`，不直接读写数据库。** 检查不过就改稿子，不改代码、不改检查。
- 用户的资料（旧简历、经历、签证情况）只交给这台电脑上的网页（`node oj.mjs`），不发到别处，不贴到网上的工具里。
- **用户说的就是事实，你不加东西。** 用户和旧简历都没说过的雇主、职位、时间、学位、数字、工具、结果，一律不写。
- 每条命令加 `--json` 读结果。退出码 0 = 完成；2 = 要你或用户处理（JSON 里写了原因）；1 = 出错。
- **怎么问**：开始前先读同一个文件夹里的 `cards.md`，题目、选项文字和存的值都在里面。**一次只问一道题**：选择题出卡片，一张卡片只放一道题（Claude Code 用 `AskUserQuestion`；没有这类功能的工具一条消息只问一题，选项编号，用户回数字）。简答题单独一条消息，只问一件事。
- **不重复问**：每问一题前先看 `profile get` 的 `setup_left`（只问 `ask_in_chat` 为 true 的，按它的顺序）和 `answers list`；答过的、用户在对话里说过的、他跳过的，都不再问。同一件事只问一次：申请表上换了种问法（比如种族和族裔合成一题、"需要担保吗"和"不需要担保就能工作吗"），网页从这一个答案推出来，不回头再问用户。用户关掉卡片或说"跳过""以后再说"：交 `{ "setup": { "<key>": "skip" } }`，以后谁都不再问，收尾时只提醒在哪补；他说"每次我自己答"：交 `"self"`。

## 0. 体检

运行 `node oj.mjs doctor --json`。

- `web_not_running`：网页没开。请用户在这个文件夹的终端里运行 `npm run dev`，开好后告诉你；你的工具能开后台命令的话，也可以替他运行（不要等它结束，它会一直开着）。然后重跑 doctor。用户说网页明明开着、你还是收到 `web_not_running`：是你的沙箱挡住了连 127.0.0.1（Codex 默认如此），请用户允许 `node oj.mjs` 在沙箱外运行，或在设置里给这个工作区打开网络，再重跑 doctor。
- 其余情况按 `next` 走。已经有事实（`facts` > 0）就跳到第 3 步（`next` 让你先问抓岗位时，先问它）。

## 1. 先拿旧简历，再问抓岗位

**旧简历**：`doctor` 里有 `old_resume`，说明用户已经在网页上交了：直接读 `old_resume.text_file`（没有就读 `old_resume.file`，PDF 你能读就读），不要再向他要，先说一句"读到你在网页上交的简历了"。读不出来（扫描件、你的工具读不了 PDF）就请他把文字贴进来。没有 `old_resume` 时问一句："把你的旧简历发我：贴文字、告诉我文件路径，或者在网页 <网址>/onboarding 上传。没有简历就说没有，我们聊着建。"

没有简历：一段一段问（学校、每段工作或实习、项目、技能），每问一段就把他的回答当 `source` 交一次（第 2 步）。

**抓岗位**（事实交上去之后，只在 `doctor` 的 `next` 提到 `fetch_jobs` 时问：没答过、也从没抓成功过）：照 `cards.md` 的「抓岗位」单独出一张卡片。要说清：第一次大约需要 15 分钟，他回答后面问题的时候网页就在抓；只读各公司公开的招聘页，不用 AI 额度，不发送他的资料；这期间别关运行 `npm run dev` 的窗口；抓好后在网页「岗位库」里看。答案写成 `{ "fetch_jobs": "now", "locale": "zh" }`（现在开始）或 `{ "fetch_jobs": "later", "locale": "zh" }`（先不抓）交 `node oj.mjs profile set .oj/profile.json --json`，不用等它抓完。`locale` 是用户跟你说话的语言（`zh` 或 `en`），第一次交就带上；`profile set` 返回里的 `locale` 可能只是默认值，不代表设过。用户没答就不交（建完档也会开始抓）。

## 2. 起草事实，交给网页

写一个 JSON 文件，放在项目里的 `.oj/` 文件夹（不进 Git，没有就建），例如 `.oj/facts.json`：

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

- `kind`：education、experience、accomplishment、project、skill、award、language、other 之一。一条事实只说一件事：一个学位、一个职位、一项成果、一个项目、一组技能。
- `statement`：用用户原来的语言写的一句话，数字照原样。`quote`：这条事实出自 `source` 的原话，**逐字复制**。网页会核对：quote 不在 source 里的事实不收。
- `org` 写美国简历上印的名字（中文学校、公司用官方英文名，没有就用拼音；缩写照用户写的，不展开），用户原来的写法不同时放进 `org_orig`。`role` 是职位或学位的平实英文（成果写两到四个词的小名字），原写法放 `role_orig`。不抬高头衔。
- `start` / `end`：给了月份写 `YYYY-MM`，只给年份写 `YYYY`，还在做写 `present`，没说写 null。**不猜月份。**
- `numbers`：这条里用户给的每个数字，照原样。
- `statement` 不是英文时，加 `en`：忠实的英文译文，名字、数字、日期、工具一个不改，不加润色，保留用户自己说的程度（"会一点 SQL" 是 "knows a little SQL"）。

运行 `node oj.mjs facts add .oj/facts.json --json`。`dropped` 里是没存的，看 `code`：

- `not_in_source`：quote 对不上原文。改成原文里真有的话再交，或者问用户。
- `same_education`：这段学历已经有了（`existing` 是它的 id）。**一段学历只存一条**，毕业时间、开始时间都写进那一条，不另加。`more` 里是新内容：用 `facts edit` 补进 `existing` 那条（格式见 2b）。`differ` 里是两边写得不一样的（[已存的, 你交的]）：问用户哪个对，再改。

返回里有 `ask_dates`：这些学历缺开始或毕业时间，简历上会印不全。单独问用户一次（`cards.md` 的「学历缺时间」），他答了用 `facts edit` 补；他不想写就算了，**绝不替他推算或填一个**。

成果的 `org` 写它所属那段工作或项目的名字，和那条事实写得一样，网页才能放到那一段下面；同一家公司有几段的，原文写了时间就带上 `start` / `end`，没写就不写，网页会请用户自己选。

## 2b. 旧简历可能过时：必问一次有没有更新

有旧简历时才问（没简历、是聊着建的就不问）。旧简历的事实交完后，单独发 `cards.md` 简答题里的「新经历」那一条。

新经历：把他这段回答当 `source`，照第 2 步加事实。旧的变了：先 `node oj.mjs facts get --json` 找到那条的 id，写 `{ "source": "<他这句原话>", "id": <id>, "end": "2025-08", "statement": "<把原句里的"至今"改成结束时间>" }` 这样只含要改的字段（改了时间就连 `statement` 一起改，否则这条前后矛盾，底稿审查会打回），交 `node oj.mjs facts edit <file> --json`；整条不对了用 `facts remove`（`{ "source": "<原话>", "ids": [<id>] }`）。不确定改哪条就问他。

## 3. 补档案

运行 `node oj.mjs profile get --json`，按 `setup_left` 的顺序问（只问 `ask_in_chat` 为 true 的）：担保、身份（再问细分或 CPT/OPT）、毕业时间、找什么、方向、地点、抬头。照 `cards.md` 第一节，**一张卡片一道题**。**旧简历里写明了的不当新题问**：担保、身份、毕业时间、找什么、方向、地点、抬头，简历上有原话的（"Will need H-1B sponsorship"、"F-1"、"Looking for … Places …"），每项只出一张核对卡片「简历上写着 <原话>，记成 <要存的，说成他看得懂的，如 California、Washington、New York 和远程>，对吗？」（对 / 要改），点「对」就交，不再逐层出大类、地区卡片；点「要改」再照下面的卡片问。这仍是用户本人答的，不是猜；简历没写明的不推。毕业时间和抬头没读到就各问一条简答。每答一题就把答案写成 JSON 交 `node oj.mjs profile set .oj/profile.json --json`，再看一眼 `setup_left`：用户可能同时在网页上答了几题，答过的跳过。学校、学位、专业不用问：照学历事实交 `school`、`degree`（bachelor / master / phd / other）、`major`（英文）。`target_roles`、`target_places` 必须是列表；只有用户明确说要清空时，才交空列表并在同一个文件里加 `"clear": true`。

`profile get` 默认不给你姓名、邮箱、电话、链接、身份和担保的具体值，只告诉你填了没有（`private_filled`）；你不需要它们，缺什么照常问用户。只有用户明确让你读出这些值时才加 `--reveal`。这些信息只用于申请岗位，不要写进搜索词、网页请求或任何发往外面的内容。网页上用户点了「停下所有 AI」后，所有命令返回 `ai_stopped`（退出码 2）：不要重试，告诉用户要继续得在网页上点「恢复 AI」，你没有办法替他恢复。用户让你停时可以运行 `node oj.mjs stop`。

- `needs_sponsor`（现在或将来要不要公司担保 H-1B）、`visa_status`、`target_roles`（从 `allowed.target_roles` 里选）、`target_places`（州的两个字母、`remote` 或 `anywhere`）、`grad_date`（`YYYY-MM`）：**只能用户自己答，不猜。** 毕业时间之后单独一张卡片问 `seeking`（找什么）；它不在 `missing` 和 `setup_left` 里，用户没答就不填，网页按毕业时间推断。担保他选「不确定」，存 `true`，并告诉他是先按「需要」记的。他问怎么选时讲常见情况，不替他判断：多数 F-1 学生毕业后靠 OPT 工作，这段时间不用担保；OPT 用完想留下来通常要 H-1B，所以"将来要担保"多数人答是。拿不准请他问学校的国际学生办公室（DSO）。
- `ask_user`（`profile get` 返回里，默认就有）：还要用户本人回答的题，没有就是空数组。里面有 `f1_work`（CPT 或 OPT 批没批）时：用户在对话里已经说过（比如"CPT 已经批了"），就照他的原话交 `{ "f1_work": "approved" }`，不再问；没说过就照 `cards.md` 的「CPT/OPT」出卡片，说清 CPT 由学校批，OPT 要等 USCIS 批下来、到 EAD 上的开始日期才算（批了但还没到开始日期，算还没批）。按他的回答交 `approved`、`not_yet` 或 `unsure`；他说的是"在申请""等批"，就是 `not_yet`。交完回一句"记下了：<已批/还没批/不确定>"（已批时加"以后申请表上「现在能合法在美国工作吗」会填 Yes"），"不对就跟我说，或者在 <网址>/profile#f1-work 改"。不替他选，不猜，不给法律建议，不用 `--reveal` 查他的身份。
- `resume_header`：`{ "name": "...", "email": "..." }`，可以加 phone、linkedin、location、website。名字用拉丁字母。可以从旧简历里读，交之前用「抬头」卡片给用户核对。电话带 + 和国家码交（`+1` 加 10 位）；返回 `phone_note` 就把它告诉用户，返回 `phone_invalid` 就单独问一次电话，不替他补数字。
- 不问"每天想投几份"（没有每日限额，`daily_limit` 交了也被忽略）。用户问能不能按公司规模或行业挑：照实说现在没有这两项数据。
- `locale`：用户跟你说话用的语言，中文写 `zh`，英文写 `en`，不用问。网页界面、缺口和提示都按它显示（用户在网页右上角切换后以切换为准）。
- 返回 422 时按 `code` 改了再交，什么都没存。
- 交完再跑一次 `profile get --json`：刚答的身份可能让 `ask_user` 多出 `f1_work`，照上面那条问或交。

## 3b. 申请表总问的几道题：问一次，以后自动填

补完档案后，先运行 `node oj.mjs answers list --json`：已经 `set: true` 的不再问，`setup_left` 里 `ask_in_chat` 为 false 的也不问。其余的照 `cards.md` 第二节**一题一张卡片**（薪资、到岗、搬家、返校；返校只问找实习的）。第一题前先说一句："这几道题几乎每张申请表都会问，答一次，以后都按你说的填，并标黄让你核对。"没答的不存，网页按它的「默认做法」处理，不影响建档。选了「我自己定」「我说个日期」的，再各发一条简答；选「每次我自己答」「看情况」「还没定」的交 `setup` 的 `"self"`。

用户答了的，每道一个文件（`.oj/answer.json`，覆盖着写），`said` 写他点的**选项文字**（回数字的，写那个数字对应的选项文字）；他自己打的字就写**原话**，照抄不改写。然后 `node oj.mjs answers set .oj/answer.json --json`：

- 薪资：`{ "key": "salary", "mode": "default", "said": "..." }`（照默认），`{ "key": "salary", "mode": "self", "said": "..." }`（总是自己填），`{ "key": "salary", "mode": "fixed", "min": 120000, "max": 130000, "period": "year", "said": "..." }`（自己的数字，`period` 是 `year` 或 `hour`；**数字必须是他原话里的数字**，原话里没有的数字网页会拒收；他只说了一个数字就只给 `min`）。他没说是年薪还是时薪就问一句。
- 到岗时间：`{ "key": "start_date", "answer": "June 1, 2027", "said": "..." }`。只收三种：他原话里说过的一个完整日期（"2027 年 5 月 20 号"、"五月二十号"、"May 20, 2027"、"5/20/2027" 都行；原话没写年份时，只能补成从今天起下一个这样的日子，别的年份拒收）；"Immediately"、"As soon as possible"、"Two weeks after an offer" 这几句，且他原话也是这个意思（"尽快"、"录用后两周"）；只有月份的（"January 2027"）要他原话也说了同一年同一月。别的写法不收（`not_in_said`），不替他定日子，拿不准就问他要一个日期。
- 搬家、返校：`{ "key": "relocate", "answer": "Yes", "said": "..." }`，`answer` 只能是 `"Yes"` 或 `"No"`；返校的 key 是 `return_school`。被拒 `not_plain`（`said` 不是干干净净的一个"是"或"否"）时照 `cards.md` 的「搬家、返校被拒」做，夜班、周末也在那里。
- 到岗时间存下后到那个日期或 90 天后（取晚的）过期，日期过了的表上不填；返校 90 天过期（网页会标出，请他再确认），不用你处理。`answers list` 默认不显示期望薪资的数字，只说设了没有、是哪种做法；要看数字加 `--reveal`（会单独记一条日志），一般不需要，存薪资不用先看。
- `answers list` 里已经有这一项（`set: true` 或 `version` 不是 0）要改时，文件里带上 `version`。
- 担保、工作许可、身份、犯罪记录、亲属、竞业、签名、自愿题（性别、种族等）**永远不进这里**：`answers set` 会拒收（`never_stored`），也不要问用户这些来存。

交完告诉他一句："记下了：<哪几项>。以后申请表遇到这类题就按这个填，并标黄让你核对（期望薪资照默认时不标黄，页面上写着数字的来源）；在 <网址>/settings#your-answers 随时能改。"用户一道也没答就什么都不存，直接往下。

## 4. 把经历问深一点（必做，三四个问题以内）

运行 `node oj.mjs interview next --json`。`plan` 里没做完的经历（缺结果、缺做法），这是简答题：一条消息只问一个问题，不出卡片，例如"这个看板后来谁在用？有数字吗？"。用户答了，就把他这句话当 `source`，照第 2 步加事实。用户说不知道、没有更多、"这段没什么可说的"，就**登记**再跳到下一段：`node oj.mjs interview skip <id> --json`（`<id>` 是 `plan` 里这一段的编号，如 `e1`、`p1`、`d1`；也可以是区块名 `skills`、`extras`、`target_check`、`education`）。不登记的话 `plan` 会一直停在这一段，网页建档页永远显示"第 1 段"。登记不会新增任何事实，只是把这一段标成问完。不追问数字怎么来的。三四个问题以内收手；用户说"够了"或"直接写吧"就停，并把 `plan` 里还没问完的段都 `interview skip`。`plan` 里每段都已经有结果和做法，就不用问。

## 5. 底稿简历

1. `node oj.mjs tasks --json`，找 `kind` 为 `base` 的待办（有事实后网页会自动建）。
2. `node oj.mjs task get <id> --json`。里面有 `facts`（每条带 id）、`rules`（写法的硬规则，照做）、`writing.resume`（用户的简历写法清单，照做；和 `rules` 冲突时照 `rules`）、`resume_schema`（JSON 结构）、`result`（交什么）。
3. 写 `.oj/resume.json`：`{ "resume": {...}, "gaps": [...] }`。每条 bullet、每段教育、每组技能都在 `fact_ids` 里写它依据的事实 id。公司、学校、职位、日期照事实抄，日期精度和事实一样。按用户的第一方向排，最相关的在前，一页。
4. 交给另一个审查 Agent 审（做法同 `oj-tailor` 第 6 步，规则在 `review_rules`）：它只拿规则、草稿和事实，逐条对照。打回的行你改写再交它审；同一行两次不过就降级成只写事实原有的内容，不留空、不让用户写。independently、没说过的结果数字、只在课程里的技能这三类，可以攒成一条是/否或填数字的快速确认问用户。全部 `ok` 后把结果写进 `.oj/resume.json` 的 `review`。
   然后 `node oj.mjs task submit <id> .oj/resume.json --json`。`review_missing` 或 `review_pending` 时回到这一步；`check_failed` 时自己改措辞重交，不让用户代写。
   - 退出码 2、`code` 是 `check_failed`：`issues` 逐条写了哪里不对。**改稿子的措辞，不改事实，不改代码。** 改完再交。
   - 确实是事实漏记了（用户做过、没记下）：停下来问用户，他确认后按第 2 步补事实，再改稿子。
5. 过了以后**在对话里给用户看**，不要只给链接：先一句"底稿简历好了"，再列出简历的样子：每段经历一行（公司、职位、时间）加它下面的 bullet 原文，教育和技能各一行；有 `gaps` 就用一两句说。最后："完整排版和 PDF 在网页「我的档案」的「简历」那一块：<网址>。哪里不对或漏了经历，直接告诉我，我改了重新交。"网址用 `doctor` 返回的 `url` 加 `/profile#resume`（交上去时返回的 `open` 也会转到那里），不要自己写 3000 端口。用户说要改：缺的经历照第 2 步补事实，写法问题改稿子，然后回到本节第 3 小步（改 `.oj/resume.json`），再走审查和提交。
6. 第 1 步到这一步，不论用户答得多简短，都要走到交出底稿简历为止；不要只建完事实和档案就收尾。

## 收尾

底稿简历过了以后，先读 `profile get` 里的 `apply_auth`（用户允许 AI 和插件做到哪一步：`fill` 是生成材料并填表，`materials` 是只生成材料），再告诉用户现在的情况（`apply_auth_chosen` 为 false 时，开头说「现在默认是「…」，你还没选过」）。**授权不问、不替他选、不交 `profile set`**：只有用户自己能在网页的「设置」里改，你交上去会被拒（`user_only`）。用 `profile get` 返回的 `apply_auth_url`（或 `doctor` 的 `url` 加 `/settings#apply-auth`）给他链接：

- `fill`：「现在的授权是「生成材料并填表」：装了插件的话，在「等待投递」点【开始自动申请（共 N 份）】，插件能填的全部排上队，浏览器里一次开 5 张表，你投完或关掉一张，下一张自动打开；没装插件，就一份份打开，按页面上的答案自己填。Submit 你自己点。想改的话在 <网址>/settings#apply-auth 。」
- `materials`：「现在的授权是「只生成材料」：我写好简历和答案，表你自己填、自己提交。想让插件替你填表的话，在 <网址>/settings#apply-auth 改。」

然后再跑一次 `profile get --json`，把 `setup_left` 里还剩的**全部**列给用户，每项后面带它的链接（`<网址>` 加 `url`：`/profile#…` 是「我的档案」，`/settings#…` 是「设置」），不再追问。`ask_in_chat` 为 false 的几项（申请表自愿题：性别、种族、退伍、残障、LGBTQ+；投递授权）你看不到也改不了，要说清："这几题只能你自己在网页上点，我看不到答案：<网址>/onboarding 第 3 步，一题一题点就好。"（`skipped` 为 true 的给它的 `url`：第 3 步不再问跳过的题。）

想让 AI 帮忙看求职邮件（面试、测评、拒信自动记好）的，告诉他在 <网址>/settings#email-alerts 接上 Gmail；不用为这个出卡片。

然后按现在的授权，用两三行讲以后怎么用：

- `fill`：打开网页的"岗位库"，里面是所有符合你条件的岗位，匹配度从高到低排，能搜能筛；要投的点【定制材料】，网页会在后台用你的 Claude Code 或 Codex 写好，一般一两分钟，用你的订阅额度；没想好的点【收藏】，不花额度。写好的在"等待投递"里：装了插件点【自动申请】，没装就点【打开链接】，按材料页的答案自己填。你核对后自己点 Submit。想让我来挑，就跟我说"帮我投 N 个"。
- `materials`：同样在"岗位库"里点【定制材料】（或跟我说"帮我投 N 个"）；写好后在"等待投递"点"看材料"，下载 PDF、一项项复制答案，自己填表提交，投完点【我已投】。
- 用户的电脑上没有 Claude Code 和 Codex（比如只用 Antigravity）：【定制材料】用不了，不要推荐它。改说"帮我投 N 个"，或者把 JD 贴给我，我在对话里写。

最后加一句：经历有变化就在"我的档案"里改或跟我说；所有资料只在这台电脑上（项目里的 `web/.devdata/`）。
