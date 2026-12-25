# 建档的题目表：选择题出卡片，简答题单独问

`SKILL.md` 说「照 `cards.md` 出卡片」时用这张表。用户说英文就用英文那一列，存的值一样。

## 怎么问

1. **选择题出卡片，一张卡片只放一道题。** Claude Code 用 `AskUserQuestion`（只放一个 question）：每题 2–4 个选项，Other 是自带的，不用写。别的工具有同类的选择功能也用它。
2. **没有卡片功能的工具**（比如 Codex、Antigravity）：一条消息只问一题，选项编号，请用户回数字，多选回「1 3」。这时没有 4 个选项的限制：方向和州直接列全。
3. **简答题单独一条消息，只问一件事**，不和卡片混，也不和别的简答题拼在一起。
4. **知道的不再问。** 每题前先看 `profile get` 的 `setup_left`（只问 `ask_in_chat` 为 true 的）、`ask_user` 和 `answers list`；网页上答过的、用户在对话里已经说过的（「CPT 批了」），直接存或跳过。同一件事只问一次，不换个说法再问。
5. 每张卡片答完马上存。用户关掉卡片或说跳过：交 `{ "setup": { "<key>": "skip" } }`，说一句「先跳过，之后在网页能补」，接着往下，以后不再问。
6. 不替用户选，选项上不写「推荐」，不给签证或法律意见；拿不准请他问学校的国际学生办公室。
7. 括号里的话放进选项的说明，不放进选项文字。

## 顺序

1. 简答：旧简历（`doctor` 有 `old_resume` 就直接读，不问）→ 简答：有没有新经历 → 抓岗位（只在 `doctor` 的 `next` 让你问时）
2. 担保 → 身份 → 身份细分或 CPT/OPT → 毕业时间 → 找什么 → 方向大类 → 具体方向 → 地点范围 → 具体州（选了「挑几个州」才有）→ 抬头。每项一张卡片；旧简历里写明了的项（比如写了要 H-1B 担保、写了想去的城市）只出一张核对卡片「简历上写着 <原话>，记成 <要存的，说成他看得懂的，如 California、Washington、New York 和远程>，对吗？」（对 / 要改），选「要改」才照下表问；毕业时间和抬头没读到就各问一条简答
3. 申请表常见题：薪资 → 到岗 → 搬家 → 返校，每题一张卡片 → 选了才问的简答
4. 简答：经历追问，一次一个，三四个以内
5. 自愿题（性别、种族等）和投递授权不在对话里问：你看不到也改不了，收尾时请用户去网页 `/onboarding` 第 3 步点（跳过过的给它的 `url`）

## 一、档案题（交 `profile set`）

| 题 | 中文问题 / English | 选项（说明） | 存 |
|---|---|---|---|
| 抓岗位 | 现在就让网页在后台抓岗位吗？第一次大约需要 15 分钟 / Fetch jobs in the background now? The first time takes about 15 minutes | 现在开始 / Start now（只读公司公开的招聘页，不用 AI 额度，不发你的资料；别关运行 `npm run dev` 的窗口） | `fetch_jobs: "now"` |
| | | 先不抓 / Later（建完档再抓） | `fetch_jobs: "later"` |
| 身份 | 你现在是什么身份？ / What is your current status? | F-1 在读 / F-1 student | `visa_status: "f1_student"`，接着问 CPT/OPT |
| | | OPT 或 STEM OPT / OPT or STEM OPT | 再问是哪一种 |
| | | H-1B 或 H-4 EAD / H-1B or H-4 EAD | 再问是哪一种 |
| | | 绿卡或美国公民 / Green card or US citizen | 再问是哪一种 |
| | | Other（J-1 等） | `"other"` |
| 身份细分 | 是哪一种？ / Which one? | OPT、STEM OPT | `"f1_opt"`、`"f1_stem_opt"` |
| | | H-1B、H-4 EAD | `"h1b"`、`"h4_ead"` |
| | | 绿卡 / Green card、美国公民 / US citizen | `"green_card"`、`"citizen"` |
| CPT/OPT（只问 F-1 在读） | 你的 CPT 或 OPT 已经批下来了吗？ / Has your CPT or OPT been approved? | 已批 / Approved（CPT 由学校批；OPT 要到 EAD 上的开始日期才算） | `f1_work: "approved"` |
| | | 还没批 / Not yet（在申请、在等，或还没到开始日期） | `"not_yet"` |
| | | 不确定 / Not sure（问学校的国际学生办公室） | `"unsure"` |
| 担保 | 以后需要公司替你办工作签证担保（比如 H-1B）吗？ / Will you need an employer to sponsor a work visa (such as H-1B)? | 需要 / Yes（岗位库会去掉写明不担保的岗位） | `needs_sponsor: true` |
| | | 不需要 / No（不按担保筛选） | `false` |
| | | 不确定 / Not sure（先按「需要」记，申请表上也会答需要） | `true` |
| 找什么 | 在找实习还是全职？ / Internship or full-time? | 实习 / Internship | `seeking: "internship"` |
| | | 全职 / Full-time（应届、入门级） | `"full_time"` |
| | | 两种都看 / Both | `"both"` |
| 地点范围 | 想去哪里工作？ / Where do you want to work? | 美国哪里都行 / Anywhere in the US | `target_places: ["anywhere"]` |
| | | 只看远程 / Remote only | `["remote"]` |
| | | 挑几个州 / Pick states | 再问州 |
| | | 挑几个州，也看远程 / States and remote | 再问州，加上 `"remote"` |
| 毕业时间 | 简历上写的是 <年月> 毕业，对吗？ / Your resume says you graduate in <month year>. Is that right? | 对 / Yes | `grad_date: "YYYY-MM"` |
| | | 不对 / No | 问简答 |
| 抬头 | 简历抬头用 <姓名>、<邮箱>，行吗？ / Use <name>, <email> at the top of your resume? | 就用这个 / Use it | `resume_header` |
| | | 要改 / Change it | 问简答 |

`target_roles`、`target_places` 是列表，一次交全：分几张卡片问的，合起来再交。

**方向**（`target_roles`）：先问大类「想做哪一类工作？ / What kind of work?」，可多选。再对选中的每一类出下面两题，可多选，每题一张卡片。用户两题都不选也行；工具不许空着交时，加一个选项「这几个都不要 / None of these」。

| 大类 | 第一题 | 第二题 |
|---|---|---|
| 技术和数据 / Tech and data | 软件工程 `software_engineering`；数据分析 `data_analytics`；数据科学 / 机器学习 `data_science_ml` | 解决方案 / 售前 `solutions_engineering`；IT / 网络安全 `it_security`；研究科学 `research_science` |
| 产品、设计、市场 / Product, design, marketing | 产品经理 `product_management`；项目管理 `program_project_management`；设计 `design`；用户研究 `user_research` | 市场营销 `marketing`；传播 / 内容 `communications_content`；销售 `sales`；客户成功 `customer_success` |
| 商科和职能 / Business and corporate | 金融 / 会计 `finance_accounting`；咨询 `consulting`；运营与战略 `operations` | 人力 / 招聘 `people_hr`；法务 / 合规 `legal_compliance`；供应链 / 物流 `supply_chain_logistics` |
| 工程、医疗、教育 / Engineering, health, education | 硬件 / 机械 / 电气 `hardware_engineering`；土木 / 结构 `civil_engineering` | 医疗临床 `healthcare_clinical`；生命科学 `life_sciences`；教育 / 培训 `education_training` |

**州**（`target_places`）：先出一张卡片问哪几个地区（可多选），再对选中的每个地区各出一张，可多选。带「和」的选项两个都存；只想要其中一个，请他在 Other 里写。

| 地区 | 选项 |
|---|---|
| 西部 / West | California `CA`；Washington `WA`；Oregon `OR`；Colorado 和 Arizona `CO` `AZ` |
| 东北 / Northeast | New York `NY`；New Jersey `NJ`；Massachusetts `MA`；Pennsylvania `PA` |
| 南部 / South | Texas `TX`；Florida `FL`；Georgia 和 North Carolina `GA` `NC`；Virginia 和 Washington, DC `VA` `DC` |
| 中西部 / Midwest | Illinois `IL`；Michigan `MI`；Ohio `OH`；Minnesota `MN` |

Utah `UT` 和 Maryland `MD` 也能存，卡片放不下：问的时候说一句「Utah、Maryland 写在 Other 里」。别的州现在存不了：照实告诉用户，不悄悄丢掉。

## 二、申请表常见题（交 `answers set`）

`said` 写用户点的**选项文字**，一个字不改；用户回数字时，写那个数字对应的选项文字，不写数字。用户在 Other 里写了别的话，`said` 照抄他的话。选「每次我自己……」「看情况」「还没定」的答案不存，交 `{ "setup": { "<key>": "self" } }`（`profile set`），以后不再问。

| 题 | 中文选项 | English | 交什么 |
|---|---|---|---|
| salary | 按原帖范围填 | Use the posted range | `"mode": "default"` |
| salary | 我自己定 | My own figure | 问简答，`"mode": "fixed"`，`said` 用简答原话 |
| salary | 每次我自己填 | I fill it in each time | `"mode": "self"` |
| start_date | 尽快 | As soon as possible | `"answer": "As soon as possible"` |
| start_date | 录用后两周 | Two weeks after an offer | `"answer": "Two weeks after an offer"` |
| start_date | 我说个日期 | A date | 问简答，`said` 用简答原话 |
| start_date | 每次我自己答 | I answer each time | `setup` 交 `"self"` |
| relocate | 愿意 | Yes | `"answer": "Yes"` |
| relocate | 不愿意 | No | `"answer": "No"` |
| relocate | 看情况 | It depends | `setup` 交 `"self"` |
| return_school | 回学校 | Yes | `"answer": "Yes"` |
| return_school | 不回 | No | `"answer": "No"` |
| return_school | 还没定 | Not decided | `setup` 交 `"self"` |

- 问题：期望薪资怎么填？ / How should expected pay be filled in?（按原帖范围填：取偏低的四分之一位置，原帖没写范围就留给你）；最早什么时候能到岗？ / When can you start?；愿意为工作搬家吗？ / Willing to relocate for work?（愿意、不愿意：以后每张表都这样答）；实习结束后回学校继续读吗？ / Going back to school after the internship?
- 返校**只问找实习的**（`seeking` 是 `internship` 或 `both`，而且还没毕业）。
- 选项文字别加长：「不愿意，每张表都答否」会被拒（`not_plain`）。解释放在说明里。

**搬家、返校被拒：** 只有 `said` 是对**这一题**干干净净的一个"是"或"否"才收（"愿意"、"可以"、"都可以"、"yes"、"不愿意搬家"），而且方向要和 `answer` 一致。多了任何别的话（地方、"只"、"但是"、"除外"、"看情况"、"应该"、"公司报销就行"）都不收：`answers set` 拒收 `not_plain`，什么也没存。这时再出一张卡片："这题每张表都答是，还是都答否？"选项：都答是 / Always yes、都答否 / Always no、有条件，每次自己答 / It depends（答案不存，交 `{ "setup": { "<key>": "self" } }`）。他明确答了"都答是"、"都答否"、"always yes"、"回"、"不回"之类，就把他这句话原样当 `said` 再存（答"是"还是"否"，`answer` 跟着他的意思）；他说有条件，答案不存，交 `{ "setup": { "<key>": "self" } }`（`profile set`），告诉他"申请表上遇到会留给你自己答"。**只问这一次**：再问之后还被拒，就别再问、别换说法硬交，答案不存，同样交 `"self"`，告诉他"这题以后每次留给你自己答；想存的话到「设置 › 你的答案」（/settings#your-answers）自己点"。夜班（`night_shift`）和周末（`weekend_work`）是两题，他只说了一种就只存那一种；两种都说了才各存一份。傍晚、节假日不属于这两题，不要存进去；他说的是这些，就告诉他"这类题申请表上会留给你自己答"。他一句话一半是、一半否（"周末可以，夜班不行"）：拆成两份，每份各用自己那半句当 `said`（`周末可以` 存周末的 Yes，`夜班不行` 存夜班的 No）。

## 三、简答题（一条消息一件事）

| 问什么 | 中文 | English |
|---|---|---|
| 旧简历 | 把你的旧简历发我：贴文字，或者告诉我文件路径。没有就说没有，我们聊着建。 | Send me your old resume: paste the text or give me the file path. If you have none, say so and we will build it by talking. |
| 新经历 | 这份简历之后，有没有新的经历或要改的？没有就回「没有」。 | Anything new or changed since this resume? If not, just say no. |
| 毕业时间 | 哪年哪月毕业？还没毕业就写预计的。 | What month and year do you graduate (or expect to)? |
| 学历缺时间 | 你在 <学校> 是哪年哪月开始的？不想写就说不写。 | What month and year did you start at <school>? If you would rather leave it out, say so. |
| 抬头 | 简历最上面的姓名和邮箱要怎么写？姓名用英文字母。 | What name and email should go at the top of your resume? The name in English letters. |
| 电话 | 简历上印哪个电话？带上国家码，比如 +1。不想印就说不印。 | Which phone number goes on your resume? Include the country code, such as +1. If none, say so. |
| 薪资数字 | 期望多少？说明年薪还是时薪，可以是区间。 | What pay do you expect? Say yearly or hourly; a range is fine. |
| 到岗日期 | 最早哪天能到岗？写年月日。 | What is the earliest date you can start? Include the year. |
| 经历追问 | 在 Brightline Retail 做的看板，后来谁在用？ | Who used the dashboard you built at Brightline Retail? |
