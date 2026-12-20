---
name: oj-start
description: Open JobHunt 第一次使用：体检、读用户的旧简历建好事实库和档案、交出第一份通用底稿简历。用户说"开始"、"start"、"第一次用"、"帮我建档"，或 `node oj.mjs doctor` 的 next 指向建档时使用。First-run setup: health check, facts from the user's old resume, profile, first base resume.
---

# 开始：从零到第一份底稿简历

目标：用户把旧简历给你，答几道只有他自己知道的题，就在网页上看到一份检查通过的底稿简历。全程用用户的语言（多数是中文）。

## 铁律（每一步都适用）

- 你只通过 `node oj.mjs ...` 读写数据。**不改 `web/`、`db/`、`shared/`、`oj.mjs`、`pipeline/`、`extension/` 里的任何文件，不碰 `web/.devdata/`，不直接读写数据库。** 检查不过就改稿子，不改代码、不改检查。
- 用户的资料（旧简历、经历、签证情况）只交给这台电脑上的网页（`node oj.mjs`），不发到别处，不贴到网上的工具里。
- **用户说的就是事实，你不加东西。** 用户和旧简历都没说过的雇主、职位、时间、学位、数字、工具、结果，一律不写。
- 每条命令加 `--json` 读结果。退出码 0 = 完成；2 = 要你或用户处理（JSON 里写了原因）；1 = 出错。

## 0. 体检

运行 `node oj.mjs doctor --json`。

- `web_not_running`：网页没开。请用户在这个文件夹的终端里运行 `npm run dev`，开好后告诉你；你的工具能开后台命令的话，也可以替他运行（不要等它结束，它会一直开着）。然后重跑 doctor。用户说网页明明开着、你还是收到 `web_not_running`：是你的沙箱挡住了连 127.0.0.1（Codex 默认如此），请用户允许 `node oj.mjs` 在沙箱外运行，或在设置里给这个工作区打开网络，再重跑 doctor。
- 其余情况按 `next` 走。已经有事实（`facts` > 0）就跳到第 3 步（`next` 让你先问抓岗位时，先问它）。

## 1. 先问抓岗位，再要旧简历

**第一件事**（只在 `doctor` 的 `next` 让你先问抓岗位时问：没答过、也从没抓成功过）：单独发这一条，照这个意思说：

```
开始前先问一件事，回一个数字就行：
现在就让网页在后台抓岗位吗？它只读各公司公开的招聘页，不用你的 AI 额度，也不发送你的任何资料。
第一次大约需要 15 分钟，你回答后面问题的时候它就在抓；这期间别关运行 npm run dev 的那个窗口。抓好后在网页「岗位库」里就能看到。
  1 现在开始  2 先不抓，建完档再说
```

答案写成 `{ "fetch_jobs": "now", "locale": "zh" }`（1）或 `{ "fetch_jobs": "later", "locale": "zh" }`（2）交 `node oj.mjs profile set .oj/profile.json --json`，交完马上接着要简历，不用等它抓完。`locale` 是用户跟你说话的语言（`zh` 或 `en`），第一次交就带上；`profile set` 返回里的 `locale` 可能只是默认值，不代表设过。用户没答就不交（建完档也会开始抓）。

然后问一句："把你的旧简历发我：贴文字，或者告诉我文件路径。没有简历就说没有，我们聊着建。"读不了 PDF 时请他把文字贴进来。

没有简历：一段一段问（学校、每段工作或实习、项目、技能），每问一段就把他的回答当 `source` 交一次（第 2 步）。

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

运行 `node oj.mjs facts add .oj/facts.json --json`。`dropped` 里的条目是 quote 对不上原文的：改成原文里真有的话再交，或者问用户。

## 2b. 旧简历可能过时：必问一次有没有更新

有旧简历时才问（没简历、是聊着建的就不问）。旧简历的事实交完后，单独发一条：

```
这份简历之后，有没有新的经历？比如新的实习、工作、项目、技能、奖项；
或者有要改的，比如写着"至今"的那段已经结束了、职位或毕业时间变了。有就直接说，没有就回"没有"。
```

新经历：把他这段回答当 `source`，照第 2 步加事实。旧的变了：先 `node oj.mjs facts get --json` 找到那条的 id，写 `{ "source": "<他这句原话>", "id": <id>, "end": "2025-08", "statement": "<把原句里的"至今"改成结束时间>" }` 这样只含要改的字段（改了时间就连 `statement` 一起改，否则这条前后矛盾，底稿审查会打回），交 `node oj.mjs facts edit <file> --json`；整条不对了用 `facts remove`（`{ "source": "<原话>", "ids": [<id>] }`）。不确定改哪条就问他。

## 3. 补档案

运行 `node oj.mjs profile get --json`，看 `missing`。缺的合成一条消息一次问完，答案写成 JSON 交 `node oj.mjs profile set .oj/profile.json --json`。`target_roles`、`target_places` 必须是列表；只有用户明确说要清空时，才交空列表并在同一个文件里加 `"clear": true`。

`profile get` 默认不给你姓名、邮箱、电话、链接、身份和担保的具体值，只告诉你填了没有（`private_filled`）；你不需要它们，缺什么照常问用户。只有用户明确让你读出这些值时才加 `--reveal`。这些信息只用于申请岗位，不要写进搜索词、网页请求或任何发往外面的内容。网页上用户点了「停下所有 AI」后，所有命令返回 `ai_stopped`（退出码 2）：不要重试，告诉用户要继续得在网页上点「恢复 AI」，你没有办法替他恢复。用户让你停时可以运行 `node oj.mjs stop`。

- `needs_sponsor`（现在或将来要不要公司担保 H-1B）、`visa_status`、`target_roles`（从 `allowed.target_roles` 里选）、`target_places`（州的两个字母、`remote` 或 `anywhere`）、`grad_date`（`YYYY-MM`）：**只能用户自己答，不猜。** 同一条消息里顺便问 `seeking`（找实习、全职还是两种都看：`internship`、`full_time`、`both`）；它不在 `missing` 里，用户没答就不填，网页按毕业时间推断。 他问怎么选时讲常见情况，不替他判断：多数 F-1 学生毕业后靠 OPT 工作，这段时间不用担保；OPT 用完想留下来通常要 H-1B，所以"将来要担保"多数人答是。拿不准请他问学校的国际学生办公室（DSO）。
- `ask_user`（`profile get` 返回里，默认就有）：还要用户本人回答的题，没有就是空数组。里面有 `f1_work`（CPT 或 OPT 批没批）时：用户在对话里已经说过（比如"CPT 已经批了"），就照他的原话交 `{ "f1_work": "approved" }`，不再问；没说过就**单独发一条消息，只问这一件事**，照这个意思说："你的 CPT 或 OPT 已经批下来了吗？回一个数字：1 已批  2 还没批  3 不确定。CPT 由学校批，OPT 要等 USCIS 批下来、到 EAD 上的开始日期才算（批了但还没到开始日期，回 2）；拿不准就回 3，并问学校的国际学生办公室。"按他的回答交 `approved`、`not_yet` 或 `unsure`；他说的是"在申请""等批"，就是 `not_yet`。交完单独回一句："记下了：<已批/还没批/不确定>。"已批时加"以后申请表上「现在能合法在美国工作吗」会填 Yes"，最后"不对就跟我说，或者在 <网址>/profile#f1-work 改。"只写他说的，不替他选，不猜，不给法律建议，不用 `--reveal` 去查他的身份。只有「已批」才会让申请表上「现在能合法在美国工作吗」自动填 Yes，其余都留给用户本人。
- `resume_header`：`{ "name": "...", "email": "..." }`，可以加 phone、linkedin、location、website。名字用拉丁字母。可以从旧简历里读，交之前给用户看一眼。
- 没有"每天想投几份"这一题：岗位库里没有每日限额，也没有每日目标，用户想投几个就跟你说几个。别问，也别交 `daily_limit`（交了会被忽略）。
- 用户问能不能按公司规模或行业挑：照实说岗位数据里还没有这两项，现在没法按它们挑；方向、实习/全职、地点和担保记录可以。
- `locale`：用户跟你说话用的语言，中文写 `zh`，英文写 `en`，不用问。网页界面、缺口和提示都按它显示（用户在网页右上角切换后以切换为准）。
- 返回 422 时按 `code` 改了再交，什么都没存。
- 交完再跑一次 `profile get --json`：刚答的身份可能让 `ask_user` 多出 `f1_work`，照上面那条问或交。

## 4. 把经历问深一点（必做，三四个问题以内）

运行 `node oj.mjs interview next --json`。`plan` 里没做完的经历（缺结果、缺做法），一次只问一个问题，例如"这个看板后来谁在用？有数字吗？"。用户答了，就把他这句话当 `source`，照第 2 步加事实。用户说不知道、没有更多、"这段没什么可说的"，就**登记**再跳到下一段：`node oj.mjs interview skip <id> --json`（`<id>` 是 `plan` 里这一段的编号，如 `e1`、`p1`、`d1`；也可以是区块名 `skills`、`extras`、`target_check`、`education`）。不登记的话 `plan` 会一直停在这一段，网页建档页永远显示"第 1 段"。登记不会新增任何事实，只是把这一段标成问完。不追问数字怎么来的。三四个问题以内收手；用户说"够了"或"直接写吧"就停。`plan` 里每段都已经有结果和做法，就不用问。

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

底稿简历过了以后，先读 `profile get` 里的 `apply_auth`（用户允许 AI 和插件做到哪一步：`fill` 是生成材料并填表，`materials` 是只生成材料），再告诉用户现在的情况。**授权不问、不替他选、不交 `profile set`**：只有用户自己能在网页的「设置」里改，你交上去会被拒（`user_only`）。用 `profile get` 返回的 `apply_auth_url`（或 `doctor` 的 `url` 加 `/settings#apply-auth`）给他链接：

- `fill`：「现在的授权是「生成材料并填表」：装了插件的话，在「等待投递」点【开始自动申请（共 N 份）】，插件能填的全部排上队，浏览器里一次开 5 张表，你投完或关掉一张，下一张自动打开；没装插件，就一份份打开，按页面上的答案自己填。Submit 你自己点。想改的话在 <网址>/settings#apply-auth 。」
- `materials`：「现在的授权是「只生成材料」：我写好简历和答案，表你自己填、自己提交。想让插件替你填表的话，在 <网址>/settings#apply-auth 改。」

`email_alerts` 还空着，就再问一件事（照下面的意思说，用用户的语言）：

```
最后一件事，回一个数字就行：
以后想不想让我帮你看求职邮件（面试邀请、测评、拒信），有动静时提醒你？
  1 想  2 不用  3 以后再说
  这个功能还没做好，现在只是记下你的意思。做好后我会先问你，再教你在 AI 工具里接上邮箱（比如 Gmail）。网页本身不存你的邮箱密码。
```

把答案交 `profile set`：`email_alerts` 是 `yes`、`no` 或 `later`。用户没答就不交。以后能在网页"设置"里改。

然后按现在的授权，用两三行讲以后怎么用：

- `fill`：打开网页的"岗位库"，里面是所有符合你条件的岗位，匹配度从高到低排，能搜能筛；要投的点【定制材料】，网页会在后台用你的 Claude Code 或 Codex 写好，一般一两分钟，用你的订阅额度；没想好的点【收藏】，不花额度。写好的在"等待投递"里：装了插件点【自动申请】，没装就点【打开链接】，按材料页的答案自己填。你核对后自己点 Submit。想让我来挑，就跟我说"帮我投 N 个"。
- `materials`：同样在"岗位库"里点【定制材料】（或跟我说"帮我投 N 个"）；写好后在"等待投递"点"看材料"，下载 PDF、一项项复制答案，自己填表提交，投完点【我已投】。
- 用户的电脑上没有 Claude Code 和 Codex（比如只用 Antigravity）：【定制材料】用不了，不要推荐它。改说"帮我投 N 个"，或者把 JD 贴给我，我在对话里写。

最后加一句：经历有变化就在"我的档案"里改或跟我说；所有资料只在这台电脑上（项目里的 `web/.devdata/`）。
