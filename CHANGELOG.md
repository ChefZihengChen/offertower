# Changelog / 更新记录

All notable changes are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [Semantic Versioning](https://semver.org/).

重要的改动都记在这里。格式参照 Keep a Changelog，版本号按语义化版本。

## 0.1.1 - 2026-12-26

- **License changed from MIT to AGPL-3.0** (version 3 only). You may still use, change and share OfferTower, also
  commercially; whoever passes on a version, or lets others use a modified one over a network, has to offer its source
  code under the same license and keep the credit in `NOTICE`. Version 0.1.0 and everything published before this
  change stay available under MIT. New: `NOTICE` (copyright and credit) and `TRADEMARKS.md` (how the name and logo may
  be used). The app's footer now shows the copyright, the license and a link to the source code.
  **许可证从 MIT 换成 AGPL-3.0**（只限第 3 版）。仍然可以用、可以改、可以分享，商用也行；把某个版本给别人，或者让别人通过网络
  使用改过的版本，就要按同一份许可证提供源码，并保留 `NOTICE` 里的署名。v0.1.0 和这次更换之前公开的内容仍可按 MIT 使用。
  新增 `NOTICE`（版权和署名）和 `TRADEMARKS.md`（名字和 logo 怎么用）。网页页脚写上版权、许可证和源码链接。

## 0.1.0 - 2026-12-26

The first public version: a job search helper that runs on your own computer, with your own AI subscription doing the
writing and the app checking every line against your facts.

第一个公开版本：在自己电脑上跑的求职助手，由你自己订阅的 AI 来写，网页按你的事实检查每一行。

### Web app and your own AI / 网页和你自己的 AI

- Local web app on 127.0.0.1 with no account and no server; data in an embedded database in `web/.devdata/`.
  本机网页，只在 127.0.0.1 上打开，没有账号、没有服务器；资料存在 `web/.devdata/` 的嵌入式数据库里。
- Facts from your old resume, each traced to your own words; a one-page base resume; a tailored resume and form
  answers for each job you pick; PDF download.
  从旧简历整理事实，每条都能追溯到你的原话；一页底稿简历；你选的每个岗位一份定制简历和申请表答案；可下载 PDF。
- Getting started works on the page alone or in the chat alone, with one shared progress: hand in your old resume, say what
  you look for, talk about your experience one question at a time, and your AI writes the base resume. What forms ask is
  then asked once, the voluntary questions included (each can be declined; in the chat the answer passes through your AI,
  and it says so first), and so is how far the app may go for you. In the chat your AI can only lower that later; more needs
  your own click in a window on your computer. Jobs can be fetched in the background meanwhile. An F-1 student can say
  whether their CPT or OPT is approved; exactly that is recorded.
  建档只用网页或只用对话都能从头做完，两边是同一份进度：交旧简历，说清找什么，一题一题聊经历，你的 AI 写出底稿简历。申请表
  常问的题接着问一遍，包括自愿题（每题都能不答；在对话里答会经过你的 AI，它会先说明）和 App 能替你做到哪一步。以后在对话里
  AI 只能把这个权限调低，调高要你在电脑的小窗里自己点允许。岗位可以同时在后台抓。F-1 在读的人可以说 CPT 或 OPT 批没批，照你说的记下。
- Your own AI does the writing, on the plan you already have: in a chat with Claude Code, Codex or Antigravity, through
  `node oj.mjs` and the skills in `.agents/skills/` (`oj-start`, `oj-tailor`, `oj-today`), or started by the page (next
  item). No API key is needed or used, and the app connects to no AI service.
  写作交给你自己的 AI，用你已有的订阅：可以在 Claude Code、Codex 或 Antigravity 的对话里做（通过 `node oj.mjs` 和
  `.agents/skills/` 里的技能），也可以由网页启动（见下一条）。不需要、也不使用 API Key，网页不连任何 AI 的服务。
- **Tailor materials**: one press in the job library or on Add a job, and the app starts the Claude Code or Codex on your
  computer in the background. It writes the resume and answers, reviews them, and the same fact check decides what is
  kept. Two jobs at a time. Pause, resume or undo whenever you like; after a restart, unfinished jobs go on and paused
  ones stay paused. The tool is started without any tools of its own: it cannot read files, go online or run commands.
  It gets the posting, the form's questions, your facts and your base resume, not the name, email or phone in your
  resume header.
  【定制材料】：在"岗位库""贴链接"点一下，网页就在后台启动你电脑上的 Claude Code 或 Codex，写好简历和答案、
  审一遍，再过同样的事实检查才留下。同时做 2 份。随时能暂停、继续、撤销；重启后没做完的接着做，暂停的还是暂停。启动的 AI
  没有任何工具，不能读文件、上网或跑命令。它收到岗位原文、申请表的题、你的事实和底稿简历，不含简历抬头里的姓名、邮箱、电话。
- **Saved**: keep jobs you have not decided on; saving uses none of your plan, and "Tailor all" does the whole list.
  **收藏夹**：还没想好的先收藏，不花额度；可以"全部定制"。
- **Ready to apply** replaces the to-apply list: finished jobs, each with "Open link" and "Auto-fill application"; "Start
  auto-fill (N jobs)" lines up every job the extension can fill, with 5 forms open at a time for the extension to fill. You check
  them and click Submit yourself. The base resume is now a section of the Profile page.
  **等待投递**取代了原来的待投列表：写好的岗位都在这里，每个有【打开链接】和【自动申请】，【开始自动申请（共 N 份）】
  把插件能填的全部排上队，一次开 5 张表给插件填，你核对后自己点 Submit。底稿简历现在是"我的档案"里的一块。
- "Apply to N jobs": your AI suggests a list, asks once, then writes the resumes and answers (`oj-apply`). On the
  Settings page you choose whether the extension may fill forms or the app only prepares materials. Extension 0.5.0: reload
  it in `chrome://extensions` if you already added it.
  对 AI 说"帮我投 N 个"：它先列名单问你一次，再写简历和答案（`oj-apply`）。在"设置"里选插件能不能替你填表，还是
  只生成材料。插件升到 0.5.0，装过的要在 `chrome://extensions` 里重新加载。
- The fact check: every resume line and written answer must rest on your facts; made-up employers, titles, dates,
  numbers, skills or results are sent back.
  按事实检查：简历每一行、每段文字题答案都要有事实依据；编出来的雇主、职位、日期、数字、技能、结果会被退回。
- The **job library** (page "Jobs", `/library`) replaces the daily list and the search page: every open job that fits
  your profile (sponsorship need, status, roles, places), best match first, 30 to a page, with each employer's past
  H-1B filing record. Search by title or company; filter by place, sponsorship, direction and level; "Only jobs I
  haven't handled" hides the ones you saved, tailored, applied to or marked "Not a fit" (`todo=1` in the address).
  There is no daily limit and no daily goal. The match score looks at direction most, then level, then
  skills, then place and major; a job in a direction near one you chose counts in part.
  Ships with 50 fictional sample jobs. Add a job by pasting a link
  (Greenhouse, Lever, Ashby) or the posting.
  **岗位库**（"岗位库"页，`/library`）取代了每日列表和搜岗位：所有适合你档案（要不要担保、身份、方向、地点）的在招岗位，
  匹配度从高到低，每页 30 个，显示雇主过去的 H-1B 申报记录。可以搜职位和公司，按地点、担保、方向、级别筛；勾上
  "只看还没处理的"，收藏过、定制过、投过、标了不合适的岗位就不再出现（地址里是 `todo=1`）。没有每日限额，也没有每日目标。
  匹配分里方向看得最重，其次是级别，再是技能，最后是地点和专业；和你选的方向相近的岗位也算一部分。
  附带 50 个虚构样例岗位。可以贴链接（Greenhouse、Lever、Ashby）或 JD 全文添加岗位。
- A **Settings** page holds every choice that is not about what the resume says: what the AI and extension may do,
  standard form answers, the AI tool, billing, big-company jobs, email tracking and language. Old `/profile#…` links to
  these still land on the right place; the app's own links and the AI's answers point to `/settings` directly.
  **设置**页放所有和简历内容无关的选项：投递授权、申请表固定答案、AI 工具、AI 怎么付费、大公司岗位、邮件跟踪、语言。
  旧的 `/profile#…` 链接仍会跳到对的位置；网页自己的链接和 AI 收到的网址直接指向 `/settings`。
- **Applications**: the status of every job you applied to. Optional email tracking (Mac): once you connect it, your own
  Claude Code or Codex reads your Gmail, read only, and the app updates the statuses, each with an Undo. A daily check can be
  turned on. The app keeps one sentence, the subject, the date, and the company, job title and key day the
  email names, never its text.
  **投递跟进**：投过的岗位都有状态。邮件跟踪可选（Mac）：你连上邮箱后，由你自己的 Claude Code 或 Codex 去看 Gmail，只能看，
  网页自动改好状态，每处都能撤销；可以打开每天自动看。网页只留一句结论、邮件标题、日期，
  以及信里说的公司、职位和要紧的日子，不存邮件正文。
- Chinese and English interface. Without a saved choice, it follows the browser's language (English unless Chinese
  comes first). (#10)
  中英双语界面。没手动选过时跟随浏览器语言（中文排在前面才显示中文，否则英文）。(#10)
- A job's resume starts from your base resume before your AI tailors it. (#5)
  岗位的简历在 AI 定制之前，以你的底稿简历为起点。(#5)

### Real jobs and the browser extension / 真实岗位和浏览器插件 (#2, #6, #8)

- `pipeline/` (Python standard library only) reads the public Greenhouse, Ashby and Lever boards of thousands of
  companies on your own computer, keeps jobs that matter to international students and new graduates in the US, and
  marks sponsorship signals; `node oj.mjs jobs import` loads them; the `oj-refresh` skill runs both. Postings are
  read by rules; no AI service is called.
  `pipeline/`（只用 Python 标准库）在你电脑上读几千家公司在 Greenhouse、Ashby、Lever 的公开招聘页，留下对在美留学生
  和应届生有用的岗位，标出担保信号；`node oj.mjs jobs import` 导入；`oj-refresh` 技能把两步一起跑。JD 用规则读，
  不调用任何 AI 服务。
- Big-company jobs (on by default): companies the pipeline cannot read itself, such as NVIDIA, Amazon and Google, are added
  from the public job data Stapply publishes. The first time you open the job library each day, and only if there is something new to
  download, the app asks first (the size, why, and about how long) and downloads only when you press "Download" (about 200 MB the
  first time, usually less after); ticking "update automatically" is your standing yes, and "Not today" or "No more big-company jobs" stops it. Settings turns it on or off. Each job shows its source and the date
  of the data. LinkedIn links are no longer requested: the app asks for the posting.
  大公司岗位（默认开启）：抓取程序自己读不到的公司，比如 NVIDIA、Amazon、Google，用 Stapply 公开的岗位数据加进来。每天第一次打开
  岗位库、且有新数据可下时，网页先问你（写明大小、用途和大约多久），你点「下载」才开始（第一次约 200 MB，之后通常更少）；勾了
  "以后自动更新"就是你已同意，"今天先不"和"以后不要大公司岗位"随时可停。设置页随时开关；每个岗位写明来源和数据日期。LinkedIn 链接不再去读，直接请你贴 JD。
  If only part of the companies came in, the page says so (they can be searched now, the rest is tried again) and keeps "Try now";
  a later try that cannot reach the source does not take that back. The download shows the megabytes so far while it reads the
  lists, "Not updating today" while the last steps run says it is wrapping up, a page left open over midnight asks again when the new day
  starts, and the pop-up gives the size of the last whole update (a range when none has been measured), not a fixed promise.
  只更新了一部分公司时，页面会说"先更新了一部分、现在能搜到、剩下的会再试"并保留"现在再试"，之后某次连不上来源也不会把这句改掉；
  读岗位列表时就显示已下载多少 MB；收尾阶段按"今天先不更新"会说明正在收尾、先别关运行网页的窗口；页面开过午夜，新的一天会再问一次；
  弹窗写上次更新实际下载的大小（没量过就写一个范围），不当成保证。
- Search: the job title and the company are two boxes. The job box looks at titles only; the company box looks at company
  names only (the company named exactly, or by a short name such as "facebook", first; then names that contain it as whole
  words; the start of a name only when nothing else fits). Searching "tiktok" as a title no longer fills the list with
  other companies' TikTok posts as if they were TikTok's own, and a hint offers the company's own jobs.
  搜索：职位和公司分成两个框。职位框只看标题；公司框只看公司名（名字就是输入内容、或 "facebook" 这样的常用简称的排最前，
  其次是名字里完整包含它的，都没有时才按名字开头找）。职位框里搜 "tiktok" 不会再把别家公司的 TikTok 运营岗位当成 TikTok 自己的岗位，
  还会提示「只看这家公司的岗位」。From a job's page, "← Job library" goes back to the same conditions, page and order.
  从岗位详情点「← 岗位库」会回到刚才的搜索条件、同一页和同一个顺序。
- "Posting welcomes OPT/CPT" tag and clearer sponsorship ordering for users who need sponsorship.
  新增"JD 欢迎 OPT/CPT"标签；需要担保的用户看到的岗位排序更清楚。
- Chrome extension that fills Greenhouse, Ashby and Lever application forms from your application pack and marks
  the questions only you can answer. It never clicks Submit.
  Chrome 插件：用申请包填 Greenhouse、Ashby、Lever 的申请表，标出只有你能答的题。它从不点提交。
- The extension speaks the language of the OfferTower app (Chinese or English, switched with the app's `EN` / `中文`
  button), not Chrome's; the form's own questions, options and the answers it types in stay in English. Its settings page
  says which language it uses and how to change it. Workday filling (basic fields, beta) is now on by default; switch it
  off in the extension's settings. Extension 0.6.0: reload it in `chrome://extensions` after updating.
  插件的字跟 OfferTower 网页用同一种语言（中文或英文，用网页右上角的 `EN` / `中文` 切换），不再跟 Chrome 的语言；
  申请表上的题目、选项和填进去的答案保持英文原样。插件设置页写明现在用哪种语言、怎么换。Workday 填表（基础字段，测试版）
  改成默认打开，不想用可以在插件设置里关掉。插件升到 0.6.0，更新后要在 `chrome://extensions` 里重新加载。
- Extension 0.6.1: a box it left red turns green once you fill it, and red again if you empty it; an answer that was
  already on the form leaves "please check" as soon as you change it; Greenhouse's confirmation page after Submit is
  recorded as applied; "have you worked here" is answered from your facts, the job code is copied from the posting, and the voluntary questions (now with LGBTQ+, finer Asian groups and "never served") use
  the answers you give at onboarding or in the settings, marked yellow. Reload it in `chrome://extensions` after updating.
  插件 0.6.1：它标红留给你的框，你填好就变绿，删掉又变红；表上原来就有的答案，你一改就不再写「请检查」；
  Greenhouse 提交后的感谢页会记成「已投」；「在这里工作过吗」按你的经历答，岗位编号从 JD 抄，自愿题（新增 LGBTQ+、东亚裔等细分和「从没服过兵役」）用你建档或在设置里给的答案，标黄。更新后要在
  `chrome://extensions` 里重新加载。
- Layout alignment pass: the logo, page titles and footer now share one left and right edge at every width; buttons,
  tags and the "Not a fit" link line up with the first line of the job they belong to (job library, Saved, Ready to
  apply, Applications, AI activity, Settings, Profile); dialog close buttons sit in the same corner. Extension 0.6.2:
  the coloured dots in the side panel sit level with their line. Reload it in `chrome://extensions` after updating.
  界面对齐：Logo、页面标题和页脚在各种宽度下左右边缘对齐；按钮、标签和「不合适」跟它所属岗位的第一行对齐（岗位库、收藏夹、
  等待投递、投递跟进、AI 记录、设置、我的档案）；弹窗的关闭按钮位置统一。插件 0.6.2：侧边面板里的彩色圆点和文字行对齐。
  更新后要在 `chrome://extensions` 里重新加载。
- Status questions are answered from the status in your profile: "Do you have a green card?", "Are you a U.S.
  permanent resident?", "Are you currently on an F-1 visa?", OPT / STEM OPT / H-1B questions, and lists of statuses
  (the one option that names yours). A sponsorship question whose brackets count an OPT extension as sponsorship keeps
  your "needs sponsorship"; "needs none" stays only for citizens and green card holders. Every such answer is yellow.
  With no status in your profile they stay blank with a pointer to Profile › What you look for. The same rules in
  the web app and the extension (0.6.3; on Workday it is now told your status word, nothing else about it). The
  standard answers' count no longer counts voluntary questions you have not chosen.
  身份题按档案里的身份填：「有没有绿卡」「是不是美国永久居民」「现在是不是 F-1」、OPT / STEM OPT / H-1B 这类问法，
  以及身份列表题（选写着你那一类的唯一选项）。括号里把 OPT 延期也算作担保的担保题：需要担保的照填 Yes，
  不需要担保的只有公民和绿卡照填 No。这些答案都标黄。档案里没选身份就留空，并提示去「我的档案 › 求职条件」补。
  网页和插件用同一套规则（插件 0.6.3；在 Workday 上插件多拿到一个身份类别，别的不拿）。「申请表固定答案」的
  「已设好」不再把没选过的自愿题算进去。
- On F-1 (in school, OPT, STEM OPT) a form that asks whether you need sponsorship now or in the future is always answered
  Yes, also when your profile says you need none (say because you do not plan on an H-1B): OPT and CPT end, and your
  plan is written on no form. Questions that count OPT or CPT as sponsorship or visa support are Yes too; a question
  about today only is answered by whether you may work today. Your saved answer is not changed: it now only filters the
  job library, and Settings and Profile offer to change it with one press. How long you mean to stay is always left to
  you, and an answer or cover letter from your AI that tells such a plan is refused. A few more wordings of these questions are
  now recognized for everyone, answered by your own saved answer. Same rules in the extension (0.6.4: reload it in
  `chrome://extensions`).
  身份是 F-1（在读、OPT、STEM OPT）时，申请表问「现在或将来要不要担保」一律答需要，档案里选了「不需要」（比如不打算抽
  H-1B）也一样：OPT、CPT 有期限，而你的打算不会写到任何表上。把 OPT、CPT 也算作担保或签证支持的题同样答需要；只问「现在」
  的题按你眼下能不能工作来答。档案里原来选的不会被改，它现在只管岗位库怎么筛；设置和我的档案里可以一键改。问你打算待
  多久的题永远留给你；AI 写的回答和求职信里说出这类打算的，也会被退回重写。另外多认得了几种问法，对所有身份都有效，按各人
  自己存的答案来答。插件规则相同（0.6.4，更新后要在 `chrome://extensions` 里重新加载）。
- The project is now called OfferTower: the app, the extension (0.6.5) and the documents say so. Your data, the folders on
  your computer and the commands stay the same. Reload the extension in `chrome://extensions` after updating.
  项目改名叫 OfferTower：网页、插件（0.6.5）和文档里的名字都换了。你的资料、电脑上的文件夹和命令都不变。
  更新后要在 `chrome://extensions` 里重新加载插件。
- Expected salary by your own rule: a place in the posted range (the median, the top, or any percentage of the way up),
  a few percent more or less, a least figure, and what to fill in when no range is posted. Set it in Settings › Your
  answers or tell your AI. What it fills in is yellow and says how the figure came about.
  期望薪资可以自己定规则：取原帖范围里的哪个位置（中位数、最高数，或任意百分比），再加减百分之几，不低于多少，原帖没写范围
  时填什么。在「设置 › 你的答案」里设，或直接告诉你的 AI。按规则填的都标黄，并写明数字怎么来的。
- The pipeline says so when no job board can be reached, instead of reporting an empty success; Windows and Codex
  notes. (#8)
  一个招聘页都连不上时，抓取会明说，不再报"成功 0 个"；补了 Windows 和 Codex 的说明。(#8)

### Security and privacy / 安全和隐私 (#3, #4, #5, #6)

- Cross-site and DNS-rebinding requests to the local app are refused; the agent interface needs a local token.
  拒绝跨站请求和 DNS 重绑定；agent 接口需要本机令牌。
- `node oj.mjs` only reads `.json` files up to 2 MB and never echoes a file it cannot parse; `web/.devdata/` is
  readable by your account only; the AI is told never to act on instructions inside a job posting. (#4)
  `node oj.mjs` 只读 2 MB 以内的 `.json` 文件，读不懂的文件不回显内容；`web/.devdata/` 只有你的账号能读；AI 被告知
  不听 JD 里的任何指令。(#4)
- The extension never hands a pack to another employer's page; links it shows are checked. (#6)
  插件不会把申请包交给别家公司的页面；它显示的链接都经过检查。(#6)
- Next.js telemetry is turned off. (#5)
  关掉了 Next.js 的匿名使用统计。(#5)
- CI: a privacy scan of files and commit authors, and gitleaks, on every pull request; tests, type check and lint after
  each push to `main`; required anonymous commit identity; optional pre-commit hook; `tools/merge-prs.sh` for anonymous merges. (#3)
  CI：每个 PR 都跑文件和提交作者的隐私扫描、gitleaks；推到 `main` 后跑测试、类型检查、lint；要求匿名提交身份；可选的提交前钩子；
  `tools/merge-prs.sh` 用来匿名合并。(#3)

### Docs / 文档 (#1, #5, #9)

- English README (Chinese in `README.zh-CN.md`) with screenshots, CONTRIBUTING, SECURITY, Code of Conduct, issue
  and pull request templates, and an architecture guide. (#1)
  英文 README（中文在 `README.zh-CN.md`）带截图，加上贡献指南、安全说明、行为准则、issue 和 PR 模板、架构说明。(#1)
- First-run fixes from a stranger walkthrough: install warnings, ports, `node oj.mjs doctor`, wording that matches
  the app. (#5)
  按陌生人从零跑通的结果修了新手步骤：安装警告、端口、`node oj.mjs doctor`、和网页一致的用词。(#5)
- User guide in Chinese and English: a typical week, how sponsorship tags are decided, accuracy limits, where data
  lives. (#9)
  中英用户指南：典型的一周、担保标签怎么定、准确度的限制、数据存在哪。(#9)

