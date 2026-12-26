# 建档的题目表

`SKILL.md` 里说「照 `cards.md` 问」，用的就是这张表。用户说英文就用英文那一列，存的值一样。

## 怎么问

1. **一次只问一道题，答完马上存。** 选择题出卡片，一张卡片只放一道题：Claude Code 用 `AskUserQuestion`（只放一个 question，2–4 个选项，Other 是自带的，不用写）；别的工具有同类功能也用它。没有这类功能的（Codex、Antigravity），一条消息只问一题，选项编号，请他回数字，多选回「1 3」；这时没有 4 个选项的限制，方向和州直接列全。
2. **简答题单独一条消息，只问一件事**，不和卡片混在一起。
3. **两题之间不多说话。** 存好了就直接出下一题；上一题要回应的，写进下一题前面的半句（「记下了：全职。」），不单独发一条。不报命令、字段名、题号，不预告后面有几题。
4. **能推出来的不当新题问。** 简历写明的，合成一张核对卡片；前面答案已经定了的（公民、绿卡不用问担保），直接存；能猜个大概的（方向），把最可能的放在第一个选项让他点。
5. **说清为什么问。** 表里「为什么」那一列放进卡片的说明，半句就够。
6. 他答的不在选项里：按他的意思记，不硬塞进最近的选项。没有地方可记的，就说以后会怎么样（「表上遇到会留给你自己答」），不说「不支持」。
7. 他关掉卡片或说跳过：交 `{ "setup": { "<key>": "skip" } }`，接着问下一题，以后不再问。
8. 不替他选，不写「推荐」，不给签证或法律意见；拿不准请他问学校的国际学生办公室。
9. 括号里的话放进选项的说明，不放进选项文字。

## 一、找什么样的工作（交 `profile set`）

**核对卡片**（读完简历只出一张）：把简历上**有原话**的项列出来，一项一行，说成他看得懂的话：姓名和联系方式、身份、毕业时间、找实习还是全职、方向、地点。问「简历上写的这些对吗？ / Is this right?」，选项：都对 / All correct；有要改的 / Something to change。点「都对」就一次全交；要改就问「哪一项？怎么改？」，改完一起交，不再出一张。简历没写的不放进来，接着照下表一题一题问。

| 题 | 中文问题 / English | 为什么（放说明里） | 选项（说明） | 存 |
|---|---|---|---|---|
| 抓岗位 | 现在就在后台找岗位吗？第一次大约需要 15 分钟 / Start fetching jobs in the background now? The first time takes about 15 minutes | 你答题的时候它就在跑，答完就有岗位看 | 现在开始 / Start now（只读公司公开的招聘页，不用 AI 额度，不发你的资料；别关运行 `npm run dev` 的窗口） | `fetch_jobs: "now"` |
| | | | 先不找 / Later（建完档再找） | `fetch_jobs: "later"` |
| 身份 | 你现在是什么身份？ / What is your current status? | 申请表几乎都问工作许可，按这个答 | F-1 在读 / F-1 student | `visa_status: "f1_student"`，接着问 CPT/OPT |
| | | | OPT 或 STEM OPT / OPT or STEM OPT | 再问是哪一种 |
| | | | H-1B 或 H-4 EAD / H-1B or H-4 EAD | 再问是哪一种 |
| | | | 绿卡或美国公民 / Green card or US citizen | 再问是哪一种，和 `needs_sponsor: false` 一起交，不问担保 |
| | | | Other（J-1 等） | `"other"` |
| 身份细分 | 是哪一种？ / Which one? | | OPT、STEM OPT | `"f1_opt"`、`"f1_stem_opt"` |
| | | | H-1B、H-4 EAD | `"h1b"`、`"h4_ead"` |
| | | | 绿卡 / Green card、美国公民 / US citizen | `"green_card"`、`"citizen"` |
| CPT/OPT（只问 F-1 在读） | 你的 CPT 或 OPT 已经批下来了吗？ / Has your CPT or OPT been approved? | 决定表上「现在能合法在美国工作吗」怎么答 | 已批 / Approved（CPT 由学校批；OPT 要到 EAD 上的开始日期才算） | `f1_work: "approved"` |
| | | | 还没批 / Not yet（在申请、在等，或还没到开始日期） | `"not_yet"` |
| | | | 不确定 / Not sure（问学校的国际学生办公室） | `"unsure"` |
| 担保（F-1、OPT、STEM OPT） | 原帖写明「不担保」的岗位，还要给你看吗？ / Still want to see jobs whose posting says "no sponsorship"? | 只管岗位库显示什么；表上问「现在或将来要不要担保」，F-1 会替你填需要，标黄让你核对 | 去掉 / Leave them out（想在美国长期工作的选这个） | `needs_sponsor: true, show_no_sponsor: false` |
| | | | 也给我看 / Show them too（排在后面；只打算用 OPT 干一阵，或还没想好） | `needs_sponsor: true, show_no_sponsor: true` |
| 担保（H-1B、H-4、其他） | 以后需要公司替你办工作签证担保（比如 H-1B）吗？ / Will you need an employer to sponsor a work visa (such as H-1B)? | 岗位库按它筛，申请表也按它答 | 需要 / Yes（岗位库会去掉写明不担保的岗位） | `needs_sponsor: true` |
| | | | 不需要 / No（不按担保筛选） | `false` |
| | | | 不确定 / Not sure（先按「需要」记，申请表上也会答需要） | `true` |
| 毕业时间 | 哪年哪月毕业？ | 实习只看毕业前开始的，全职看应届和入门级 | 简答（见第四节） | `grad_date: "YYYY-MM"` |
| 找什么 | 在找实习还是全职？ / Internship or full-time? | 岗位库只放你选的这一类 | 实习 / Internship | `seeking: "internship"` |
| | | | 全职 / Full-time（应届、入门级） | `"full_time"` |
| | | | 两种都看 / Both | `"both"` |
| 地点 | 想去哪里工作？ / Where do you want to work? | 岗位库只放这些地方的岗位，以后随时能改 | 美国哪里都行 / Anywhere in the US | `target_places: ["anywhere"]` |
| | | | 只看远程 / Remote only | `["remote"]` |
| | | | 挑几个州 / Pick states | 再问州 |
| | | | 挑几个州，也看远程 / States and remote | 再问州，加上 `"remote"` |

**OPT 只打算干一阵的人**：担保照上面那题问和存，表上照样答需要。「不打算抽 H-1B」「只干一年」是他自己的打算，不写进事实、简历、求职信和任何答案，也不因此记成「不需要担保」。他一提就当场说清楚：「这个我不记，也不会写进简历、求职信或申请表，公司看不到。表上那题还是答需要：OPT 也是 F-1，很多表把 OPT 以后也算进『将来』，现在答不需要、以后又要，会对不上。」他问会不会因此被刷掉：照实说有的公司会按这题筛，每次都标黄，交之前他自己看得到；某张表具体怎么答，学校的国际学生办公室能给准话。

**方向**（`target_roles`，列表，一次交全）：他简历上做的、学的已经看得出方向时，先出一张多选卡片「想找哪些方向？ / Which kinds of work?」，放最像的 3–4 个；他选了就行，不再出别的。看不出来、或者他说都不是，才先问大类「想做哪一类工作？ / What kind of work?」（多选），再对选中的每一类出下面的题（多选，每题一张；工具不许空着交时加一个「这几个都不要 / None of these」）。选项文字照表里的，要的岗位名字放说明里：想做**商业分析 / 系统分析**（Business Analyst、Systems Analyst）的，存 `operations` 和 `data_analytics` 两个，说「商业分析的岗位在运营与战略和数据分析这两类里，我都放上了」。

| 大类 | 第一题 | 第二题 |
|---|---|---|
| 技术和数据 / Tech and data | 软件工程 `software_engineering`；数据分析 `data_analytics`；数据科学 / 机器学习 `data_science_ml` | 解决方案 / 售前 `solutions_engineering`；IT / 网络安全 `it_security`；研究科学 `research_science` |
| 产品、设计、市场 / Product, design, marketing | 产品经理 `product_management`；项目管理 `program_project_management`；设计 `design`；用户研究 `user_research` | 市场营销 `marketing`；传播 / 内容 `communications_content`；销售 `sales`；客户成功 `customer_success` |
| 商科和职能 / Business and corporate | 金融 / 会计 `finance_accounting`；咨询 `consulting`；运营与战略 `operations` | 人力 / 招聘 `people_hr`；法务 / 合规 `legal_compliance`；供应链 / 物流 `supply_chain_logistics` |
| 工程、医疗、教育 / Engineering, health, education | 硬件 / 机械 / 电气 `hardware_engineering`；土木 / 结构 `civil_engineering` | 医疗临床 `healthcare_clinical`；生命科学 `life_sciences`；教育 / 培训 `education_training` |

**州**（`target_places`，列表，一次交全）：先问哪几个地区（多选），再对选中的每个地区各出一张（多选）。带「和」的选项两个都存；只想要其中一个，请他在 Other 里写。他直接说了州名就直接存，不出这两张。

| 地区 | 选项 |
|---|---|
| 西部 / West | California `CA`；Washington `WA`；Oregon `OR`；Colorado 和 Arizona `CO` `AZ` |
| 东北 / Northeast | New York `NY`；New Jersey `NJ`；Massachusetts `MA`；Pennsylvania `PA` |
| 南部 / South | Texas `TX`；Florida `FL`；Georgia 和 North Carolina `GA` `NC`；Virginia 和 Washington, DC `VA` `DC` |
| 中西部 / Midwest | Illinois `IL`；Michigan `MI`；Ohio `OH`；Minnesota `MN` |

Utah `UT` 和 Maryland `MD` 也能存，问的时候说一句「Utah、Maryland 写在 Other 里」。他说的是表里没有的州：先按 `["anywhere"]` 记（或加上他选的别的州），告诉他「<州名> 在岗位库的地点框里搜就能看到」。

## 二、申请表常见题（交 `answers set`）

第一题前说一句：「下面这几题几乎每张申请表都问，答一次，以后都替你填上，标黄让你核对。 / Almost every form asks these. Answer once and they are filled in for you, marked in yellow to check.」

`said` 写用户点的**选项文字**，一个字不改；用户回数字时，写那个数字对应的选项文字，不写数字；他自己打的话，照抄。选「每次我自己……」「看情况」「还没定」的答案不存，交 `{ "setup": { "<key>": "self" } }`（`profile set`）。

| 题 | 中文选项 | English | 交什么 |
|---|---|---|---|
| salary | 按原帖范围填 | Use the posted range | `"mode": "default"` |
| salary | 按范围里我定的位置 | A point in the range I choose | 问简答，`"mode": "range"` |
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

- 问题：申请表问期望薪资时怎么填？ / When a form asks for expected pay, what should it say?（按原帖范围填：偏低一点，比如原帖写 8 万到 12 万就填 9 万，原帖没写就留给你；按范围里我定的位置：比如中间、最高，还能定一个底线）；最早什么时候能到岗？ / When can you start?；愿意为工作搬家吗？ / Willing to relocate for work?（以后每张表都这样答）；实习结束后回学校继续读吗？ / Going back to school after the internship?
- 返校只在 `setup_open` 里有它时问（找实习、还没毕业的人）。
- 选项文字别加长：「不愿意，每张表都答否」会被拒（`not_plain`）。解释放在说明里。

**工作安排**（`work_prefs`）：一张多选卡片「下面哪些你都能接受？没勾的，表上遇到留给你自己答。 / Which of these are fine with you? The ones you leave are yours to answer on the form.」。卡片放得下四个：到办公室上班 / Working on-site（`onsite`）、远程上班 / Working remotely（`remote`）、出差 / Travel（`travel`）、周末上班 / Weekends（`weekend_work`）；没有卡片功能的，再加：夜班 / Night shifts（`night_shift`）、兼职 / Part-time hours（`part_time`）、有驾照 / I have a driver's license（`driver_license`）、有车 / I have a car（`own_car`）。交 `{ "key": "work_prefs", "accept": ["onsite", "travel"], "said": "到办公室上班、出差" }`；一个都没勾交 `{ "setup": { "work_prefs": "done" } }`。他带了条件（「出差少一点可以」）：不勾那一项，留给他自己答。他明说不行的（「周末不行」）：单独存一份 `{ "key": "weekend_work", "answer": "No", "said": "周末不行" }`。返回里有 `tell` 就照它说半句。

**搬家、返校被拒：** 只有 `said` 是对**这一题**干干净净的一个"是"或"否"才收（"愿意"、"可以"、"都可以"、"yes"、"不愿意搬家"），而且方向要和 `answer` 一致。多了任何别的话（地方、"只"、"但是"、"除外"、"看情况"、"应该"、"公司报销就行"）都不收：`answers set` 拒收 `not_plain`，什么也没存。这时再出一张卡片："这题每张表都答是，还是都答否？"选项：都答是 / Always yes、都答否 / Always no、有条件，每次自己答 / It depends（答案不存，交 `{ "setup": { "<key>": "self" } }`）。他明确答了"都答是"、"都答否"、"always yes"、"回"、"不回"之类，就把他这句话原样当 `said` 再存（答"是"还是"否"，`answer` 跟着他的意思）；他说有条件，答案不存，交 `{ "setup": { "<key>": "self" } }`（`profile set`），告诉他"申请表上遇到会留给你自己答"。**只问这一次**：再问之后还被拒，就别再问、别换说法硬交，答案不存，同样交 `"self"`，告诉他"这题以后每次留给你自己答"。夜班（`night_shift`）和周末（`weekend_work`）是两题，他只说了一种就只存那一种；两种都说了才各存一份。傍晚、节假日不属于这两题，不要存进去；他说的是这些，就告诉他"这类题申请表上会留给你自己答"。他一句话一半是、一半否（"周末可以，夜班不行"）：拆成两份，每份各用自己那半句当 `said`（`周末可以` 存周末的 Yes，`夜班不行` 存夜班的 No）。

## 三、自愿题、授权、其余设置（交 `profile set`，授权除外）

**自愿题**：`setup_open` 里有 `voluntary.` 开头的才问。第一题前把 `profile get` 返回的 `voluntary_notice` **原样说一遍**，只说一次；他说不想答、想自己去网页点，就把还没答的一次交 `"skip"`，不再提。每题一张卡片，第一个选项都是「不想回答 / Prefer not to say」（存 `decline`）。交 `{ "voluntary_answers": { "gender": "female" } }`。不猜，不从名字、照片、学校、语言推，存完不复述答案，以后也不再提起。

| 题 | 中文问题 / English | 其余选项（存的值） |
|---|---|---|
| gender | 性别填什么？ / Gender? | 女 / Female `female`；男 / Male `male`；非二元 / Non-binary `non_binary` |
| race | 种族填什么？ / Race? | 东亚裔 / East Asian `east_asian`；南亚裔 / South Asian `south_asian`；其他 / Another（再问：东南亚裔 `southeast_asian`、亚裔（不细分） `asian`、白人 `white`、黑人或非裔 `black`；还不是就请他直接说：美洲原住民 `native_american`、太平洋岛民 `pacific_islander`、两个或以上 `two_or_more`） |
| hispanic | 是西班牙裔或拉丁裔吗？ / Hispanic or Latino? | 不是 / No `no`；是 / Yes `yes` |
| veteran | 退伍军人那题填什么？ / Veteran status? | 从没服过兵役 / Never served `never_served`；不是退伍军人 / Not a veteran `no`；受保护的退伍军人 / Protected veteran `protected` |
| disability | 残障那题填什么？ / Disability? | 没有，以前也没有 / No, and never had one `no`；有，或以前有过 / Yes, or had one before `yes` |
| lgbtq | 属于 LGBTQ+ 群体吗？ / Part of the LGBTQ+ community? | 不是 / No `no`；是 / Yes `yes` |

**授权**（`apply_auth`）：「我可以替你做到哪一步？两种都由你自己点 Submit。 / How far may I go for you? You click Submit yourself either way.」选项：只生成材料 / Materials only（我写好简历和答案，表你自己填）；生成材料并填表 / Materials and fill forms（装了浏览器插件后，表也替你填好，你核对）。他点了哪个就运行 `node oj.mjs profile auth materials --json` 或 `node oj.mjs profile auth fill --json`。

**其余设置**（`prefs`）：照 `profile get` 的 `prefs_now` 说成一张卡片「其余的设置先这样，行吗？ / The other settings start like this. All right?」，说明里一行一条：简历上写不写 GPA；岗位库每天自动更新（收不收大公司的岗位，在 <网址>/settings 看和改）；邮件跟进开没开（开了以后 AI 每天读招聘邮件，自动更新投递进展）；简历和回答用网页自带的写法。选项：就这样 / Fine like this；有要改的 / Change something。看过就交 `{ "setup": { "prefs": "done" } }`。要改的当场改：GPA 交 `resume_gpa: true` 或 `false`；写法照 `oj-prefs` 存。邮件跟进要连他的 Gmail，给他 <网址>/settings#email-alerts；大公司岗位的开关你看不到也改不了，说清要去 <网址>/settings，别猜它开没开。

## 四、简答题（一条消息一件事）

| 问什么 | 中文 | English |
|---|---|---|
| 旧简历 | 把旧简历给我就行：把文件拖进来、告诉我它在哪，或者直接贴文字。没有也没关系，我们聊着写。 | Give me your old resume: drop the file here, tell me where it is, or paste the text. If you have none, that is fine, we will write one by talking. |
| 要改哪项 | 哪一项？怎么改？ | Which one, and to what? |
| 毕业时间 | 哪年哪月毕业？还没毕业就写预计的。 | What month and year do you graduate (or expect to)? |
| 缺时间（学历、工作） | 你在 <学校或公司> 是哪年哪月开始的？不想写就说不写。 | What month and year did you start at <school or company>? If you would rather leave it out, say so. |
| 抬头 | 简历最上面的姓名和邮箱要怎么写？姓名用英文字母。 | What name and email should go at the top of your resume? The name in English letters. |
| 电话 | 简历上印哪个电话？带上国家码，比如 +1。不想印就说不印。 | Which phone number goes on your resume? Include the country code, such as +1. If none, say so. |
| 薪资位置 | 想要范围里的哪个位置？比如「中间」「最高」「中间再高 5%」。有底线也一起说（年薪还是时薪）；原帖没写范围时填什么，也可以说。 | Where in the range? For example "the middle", "the top", "the middle plus 5%". Add a floor if you have one (yearly or hourly), and what to put when a posting gives no range. |
| 薪资数字 | 期望多少？说明年薪还是时薪，可以是区间。 | What pay do you expect? Say yearly or hourly; a range is fine. |
| 到岗日期 | 最早哪天能到岗？写年月日。 | What is the earliest date you can start? Include the year. |
| 会的语言（`interview` 的 `languages`，出卡片，多选） | 除了英语，你还会哪些语言？简历上会写，申请表也常问。选项：中文，母语；粤语；日语；没有。程度没说清的，下一条问一句「<语言>到什么程度？」 | Which languages do you speak besides English? It goes on the resume, and forms often ask. Options: Chinese (native); Spanish; French; None |
| 经历追问 | 照 `interview next` 返回的 `how_to_ask` | |
