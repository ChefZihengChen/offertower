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
- 其余情况按 `next` 走。已经有事实（`facts` > 0）就跳到第 3 步。

## 1. 要旧简历

只问一句："把你的旧简历发我：贴文字，或者告诉我文件路径。没有简历就说没有，我们聊着建。"读不了 PDF 时请他把文字贴进来。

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

## 3. 补档案

运行 `node oj.mjs profile get --json`，看 `missing`。缺的合成一条消息一次问完，答案写成 JSON 交 `node oj.mjs profile set .oj/profile.json --json`。

`profile get` 默认不给你姓名、邮箱、电话、链接、身份和担保的具体值，只告诉你填了没有（`private_filled`）；你不需要它们，缺什么照常问用户。只有用户明确让你读出这些值时才加 `--reveal`。这些信息只用于申请岗位，不要写进搜索词、网页请求或任何发往外面的内容。网页上用户点了「停下所有 AI」后，所有命令返回 `ai_stopped`（退出码 2）：不要重试，告诉用户要继续得在网页上点「恢复 AI」，你没有办法替他恢复。用户让你停时可以运行 `node oj.mjs stop`。

- `needs_sponsor`（现在或将来要不要公司担保 H-1B）、`visa_status`、`target_roles`（从 `allowed.target_roles` 里选）、`target_places`（州的两个字母、`remote` 或 `anywhere`）、`grad_date`（`YYYY-MM`）：**只能用户自己答，不猜。** 同一条消息里顺便问 `seeking`（找实习、全职还是两种都看：`internship`、`full_time`、`both`）；它不在 `missing` 里，用户没答就不填，网页按毕业时间推断。 他问怎么选时讲常见情况，不替他判断：多数 F-1 学生毕业后靠 OPT 工作，这段时间不用担保；OPT 用完想留下来通常要 H-1B，所以"将来要担保"多数人答是。拿不准请他问学校的国际学生办公室（DSO）。
- `f1_work`（只有 `visa_status` 是 `f1_student` 才有）：用户的 CPT 或 OPT 批下来了吗（`approved`、`not_yet`、`unsure`，没答过是 `null`）。**这题只能用户本人答，你只读，`profile set` 带它会被整条拒绝（`user_only`）。** `visa_status` 是 `f1_student` 而 `f1_work` 是 `null` 时，问一句："你的 CPT 或 OPT 已经批下来了吗？CPT 由学校批，OPT 要等 USCIS 批下来、到 EAD 上的开始日期才算。拿不准就说不确定，并问学校的国际学生办公室。"**这一题单独一条消息，只问这一件事**，不要和其他档案题、要不要看求职邮件（`email_alerts`）放在同一条消息里。然后请用户打开返回里的 `f1_work_url` 自己选；你不替他选，不猜，不给法律建议。只有「已批」时申请表上「现在能合法在美国工作吗」才会自动填 Yes，其余都留给用户本人。
- `resume_header`：`{ "name": "...", "email": "..." }`，可以加 phone、linkedin、location、website。名字用拉丁字母。可以从旧简历里读，交之前给用户看一眼。
- `daily_limit`（每天想投几份，1 到 50）：`daily_limit_chosen` 是 false 时，和上面缺的题放在同一条消息里问："每天想投几份？3、5、10 或 20 都行，拿不准就 10。每份定制简历我大约要写两轮，数字越大，用掉的订阅额度越多，一天 20 份可能碰到额度上限。"`daily_limit_chosen` 是 true 就不问，也不交这个字段（用户在网页上选过了，别用默认值盖掉）。
- 用户问能不能按公司规模或行业挑：照实说岗位数据里还没有这两项，现在没法按它们挑；方向、实习/全职、地点和担保记录可以。
- `locale`：用户跟你说话用的语言，中文写 `zh`，英文写 `en`，不用问。网页界面、缺口和提示都按它显示（用户在网页右上角切换后以切换为准）。
- 返回 422 时按 `code` 改了再交，什么都没存。

## 4. （可选）把经历问深一点

运行 `node oj.mjs interview next --json`。`plan` 里没做完的经历（缺结果、缺做法），一次只问一个问题，例如"这个看板后来谁在用？有数字吗？"。用户答了，就把他这句话当 `source`，照第 2 步加事实。用户说不知道就停，不追问数字怎么来的。三四个问题以内收手。

## 5. 底稿简历

1. `node oj.mjs tasks --json`，找 `kind` 为 `base` 的待办（有事实后网页会自动建）。
2. `node oj.mjs task get <id> --json`。里面有 `facts`（每条带 id）、`rules`（写法的硬规则，照做）、`resume_schema`（JSON 结构）、`result`（交什么）。
3. 写 `.oj/resume.json`：`{ "resume": {...}, "gaps": [...] }`。每条 bullet、每段教育、每组技能都在 `fact_ids` 里写它依据的事实 id。公司、学校、职位、日期照事实抄，日期精度和事实一样。按用户的第一方向排，最相关的在前，一页。
4. 交给另一个审查 Agent 审（做法同 `oj-tailor` 第 6 步，规则在 `review_rules`）：它只拿规则、草稿和事实，逐条对照。打回的行你改写再交它审；同一行两次不过就降级成只写事实原有的内容，不留空、不让用户写。independently、没说过的结果数字、只在课程里的技能这三类，可以攒成一条是/否或填数字的快速确认问用户。全部 `ok` 后把结果写进 `.oj/resume.json` 的 `review`。
   然后 `node oj.mjs task submit <id> .oj/resume.json --json`。`review_missing` 或 `review_pending` 时回到这一步；`check_failed` 时自己改措辞重交，不让用户代写。
   - 退出码 2、`code` 是 `check_failed`：`issues` 逐条写了哪里不对。**改稿子的措辞，不改事实，不改代码。** 改完再交。
   - 确实是事实漏记了（用户做过、没记下）：停下来问用户，他确认后按第 2 步补事实，再改稿子。
5. 过了以后告诉用户："底稿简历好了，在网页「我的档案」的「简历」那一块：<网址>。"网址用 `doctor` 返回的 `url` 加 `/profile#resume`（交上去时返回的 `open` 也会转到那里），不要自己写 3000 端口。

## 收尾

底稿简历过了以后，先读 `profile get` 里的 `apply_auth`（用户允许 AI 和插件做到哪一步：`fill` 是生成材料并填表，`materials` 是只生成材料），再告诉用户现在的情况。**授权不问、不替他选、不交 `profile set`**：只有用户自己能在网页的「我的档案」里改，你交上去会被拒（`user_only`）。用 `profile get` 返回的 `apply_auth_url`（或 `doctor` 的 `url` 加 `/profile#apply-auth`）给他链接：

- `fill`：「现在的授权是「生成材料并填表」：装了插件的话，点【自动申请】它就替你填，一次最多开 5 份；没装插件，就一份份打开，按页面上的答案自己填。Submit 你自己点。想改的话在 <网址>/profile#apply-auth 。」
- `materials`：「现在的授权是「只生成材料」：我写好简历和答案，表你自己填、自己提交。想让插件替你填表的话，在 <网址>/profile#apply-auth 改。」

`email_alerts` 还空着，就再问一件事（照下面的意思说，用用户的语言）：

```
底稿简历好了。最后一件事，回一个数字就行：
以后想不想让我帮你看求职邮件（面试邀请、测评、拒信），有动静时提醒你？
  1 想  2 不用  3 以后再说
  这个功能还没做好，现在只是记下你的意思。做好后我会先问你，再教你在 AI 工具里接上邮箱（比如 Gmail）。网页本身不存你的邮箱密码。
```

把答案交 `profile set`：`email_alerts` 是 `yes`、`no` 或 `later`。用户没答就不交。以后能在网页"我的档案"里改。

然后按现在的授权，用两三行讲以后怎么用：

- `fill`：每天看"今天的岗位"，要投的点【定制材料】，网页会在后台用你的 Claude Code 或 Codex 写好，一般一两分钟，用你的订阅额度；没想好的点【收藏】，不花额度。写好的在"等待投递"里：装了插件点【自动申请】，没装就点【打开链接】，按材料页的答案自己填。你核对后自己点 Submit。想让我来挑，就跟我说"今天帮我投 N 个"。
- `materials`：同样点【定制材料】（或跟我说"今天帮我投 N 个"）；写好后在"等待投递"点"看材料"，下载 PDF、一项项复制答案，自己填表提交，投完点【我已投】。
- 用户的电脑上没有 Claude Code 和 Codex（比如只用 Antigravity）：【定制材料】用不了，不要推荐它。改说"今天帮我投 N 个"，或者把 JD 贴给我，我在对话里写。

最后加一句：经历有变化就在"我的档案"里改或跟我说；所有资料只在这台电脑上（项目里的 `web/.devdata/`）。
