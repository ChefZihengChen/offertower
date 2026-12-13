# Open JobHunt

在自己电脑上跑的北美求职助手：每天按你的档案挑岗位，用你自己已有的 AI（Claude Code、Codex 或 Antigravity）把旧简历整理成事实库，写出**不编造**的定制简历和申请表答案。没有账号，没有服务器，资料只在你这台电脑上。

A local-first job search helper for North America. Your own AI tool (Claude Code, Codex or Antigravity, on the plan
you already have) turns your old resume into facts and writes tailored resumes; the app checks every line against
your facts before it keeps anything. No account, no server: your data stays on your computer.

> **现在的状态（早期版本）**：每日岗位列表里还只有虚构的样例岗位；真实岗位请用网页顶上的"贴链接"贴链接或 JD 全文。每天自动抓取真实岗位和浏览器插件还在做。它不会替你提交申请：简历和答案准备好后，由你自己到公司网站提交。
>
> **Status (early version)**: the daily list holds fictional sample jobs for now; add real jobs by pasting a link or the posting. Daily scraping of real jobs and a browser extension are in progress. It never submits applications for you.

### 它做什么 / What it does

- 把你的旧简历和口述经历整理成一条条**事实**，每条都能追溯到你的原话。
- 写一页的底稿简历，再按每个岗位的 JD 定制；申请表上的文字题也一起准备。
- 每一行都按你的事实检查：编出来的数字、公司、职位、日期、技能会被拒收。
- 按你要不要担保、身份、方向和地点给岗位排序，并显示雇主过去的 H-1B 担保记录（样例里的记录是编的）。

---

## 第一部分：跑起网页（约 5 分钟，不需要任何 Key）

需要：[Node.js](https://nodejs.org/) 20.9 或更新版本，和 Git。macOS、Linux、Windows 都可以。仓库地址在 GitHub 页面绿色的 **Code** 按钮里复制。

```bash
git clone <仓库地址> open-jobhunt
```

```bash
cd open-jobhunt
```

```bash
npm install
```

安装时终端里可能出现几行黄色的 `npm warn`（例如 `ERESOLVE overriding peer dependency`），不用管；只有出现 `npm error` 才是没装好。

```bash
npm run dev
```

终端里出现 `Local: http://127.0.0.1:3000` 后，用浏览器打开这个地址。直接进网页，没有登录页。这个终端窗口要一直开着，关掉它网页就停了；后面的步骤另开一个终端。

- "今天的岗位"里先看到的是 **50 个虚构的样例岗位**（公司都是编的，链接都指向 `example.com`），让你先熟悉怎么用。
- 网页只在本机地址 127.0.0.1 上打开，别的电脑访问不到。
- 停掉网页：在终端按 `Ctrl+C`。想清空全部资料：停掉网页后删掉 `web/.devdata/` 和 `.oj/` 两个文件夹。
- 3000 端口被别的程序占着时，网页会自动换到 3001 等端口，终端里会写 `Port 3000 is in use ... using available port 3001`：打开 `Local:` 后面写的那个地址就行，你的 AI 也会自己找到它。想固定端口：`npm run dev -- --port 3100`。

## 第二部分：接上你自己的 AI

读旧简历、整理经历、写简历这些需要 AI 的事，交给你电脑上已经在用的 AI 编程工具。它用你已有的订阅，网页不需要 API Key。**网页要一直开着**（第一部分的 `npm run dev`）。

AI 只通过仓库根目录的一个小命令 `node oj.mjs` 跟网页说话。它交回来的每份简历、每段答案，网页都会按你的事实再检查一遍：多了你没说过的数字、公司、职位、日期、工具，就退回去让它改，网页上不会出现。

想先自己确认能接上：网页开着的时候，另开一个终端，在项目文件夹里运行

```bash
node oj.mjs doctor
```

看到 `"web": "running"` 就是通了；看到 `NOT DONE (web_not_running)` 就是网页没开。

### Claude Code

1. 在**这个项目文件夹**里打开 Claude Code（终端里 `cd open-jobhunt` 后运行 `claude`，或在桌面版里打开这个文件夹）。
2. 第一次打开时会问是否信任这个文件夹，选信任。之后仓库自带的 `.claude/settings.json` 会让 `node oj.mjs` 免确认运行，并且不让 AI 改网页的代码和数据库文件。
3. 说：**开始**。把旧简历发给它（贴文字或给文件路径），回答几道只有你知道的题（要不要担保、身份、想找的方向和地点、毕业时间）。
4. 几分钟后，在网页的"简历"页能看到检查通过的底稿简历。

### Codex

1. 在这个项目文件夹里打开 Codex（ChatGPT 桌面版里的 Codex，或终端里 `cd open-jobhunt` 后运行 `codex`）。它会读仓库根目录的 `AGENTS.md` 和 `.agents/skills/` 里的步骤。
2. 说：**开始**，后面同上。
3. 第一次运行 `node oj.mjs ...` 时 Codex 可能问你是否允许，选允许。想免确认：信任这个项目（仓库里的 `.codex/rules/oj.rules` 只有信任后才生效，它让 `node oj.mjs` 免确认）。
4. 如果它说连不上网页（`web_not_running`），而 `npm run dev` 明明开着，是 Codex 的沙箱没放行网络：允许这条命令在沙箱外运行，或在 Codex 设置里给工作区打开网络访问。

### Antigravity

1. 在 Antigravity 里新建对话，项目选 **New Project → Add Folder**，选这个项目文件夹。
2. 说：**开始**，后面同上。Antigravity 读 `.agents/skills/` 里的步骤。
3. 默认的 Auto 模式下，`node oj.mjs` 这类命令会直接运行；如果它停下来问你是否允许，选允许。

### 每天怎么用

1. 打开网页的"今天的岗位"，滑一遍或看列表，点"想投"。
2. 到顶上的"要投的"，点开这个岗位，点 **"交给你的 AI"**。页面会给你一句话，例如 `改简历 #12`，复制给你的 AI。
3. AI 做完后刷新页面：定制好的简历（可下载 PDF）和申请表答案都在那里。你检查一遍，自己去公司网站提交。
4. 在别处看到的岗位，用顶上的"贴链接"贴链接或 JD 全文。

## 花费

- 网页本身免费，不调用任何收费服务。
- AI 的部分用你已有的 Claude（Claude Code）或 ChatGPT（Codex）订阅，或 Antigravity 的额度；按那个工具自己的规则计。
- **可选**：不想用 AI 工具、想让网页自己调 AI，可以把 `.env.local.example` 复制成 `.env.local`，填上你自己的 `ANTHROPIC_API_KEY`。费用由你的 Key 付，`AI_DAILY_BUDGET_USD` 是每天的花费上限（默认 3 美元）。两条路交出的结果走同一个检查。

## 数据和隐私

- 你的档案、事实、简历都存在 `web/.devdata/`（本机的嵌入式数据库），这个文件夹永远不会进 Git。
- 你的 AI 交给网页之前，会把草稿（里面有你旧简历的原文）写在项目里的 `.oj/` 文件夹，它也不进 Git。
- 网页用的 Next.js 框架默认会发匿名使用统计，本项目已经把它关掉（`web/next.config.ts`）。
- 交给你的 AI 时，它会读你的档案和岗位原文，这些内容按那个 AI 工具自己的条款处理。
- 网页里的"数据说明"页（`/privacy`）写了完整的说明。

## 数据来源

- 样例岗位和样例雇主都是**虚构**的，放在 `shared/sample/`，格式见 `shared/schema/`（岗位数据格式 v1）。
- 担保记录的结构照美国公开数据来设计：USCIS 的 H-1B Employer Data Hub 和劳工部（DOL）的 LCA 披露数据。样例里的数字是编的，只用来演示。
- 自己添加的岗位：Greenhouse、Lever、Ashby 上公开的岗位链接网页会直接去读；其他网站请贴 JD 全文。

## 给开发者

- 代码：`web/`（Next.js 网页，`web/src/lib/agent.ts` 是给 AI 的接口）、`db/`（SQL）、`shared/`（数据格式和样例）、`oj.mjs`（AI 用的命令）。
- 测试：`npm test`（包括一个端到端测试，会在别的端口另起一个网页，用临时数据文件夹，不碰你的资料）。
- skill 只在 `.agents/skills/` 里改，改完运行 `node tools/sync-skills.mjs` 同步到 `.claude/skills/`。

## 常见问题

- **AI 说 `web_not_running`**：网页没开，或者开在别的端口。先在项目文件夹里运行 `npm run dev`，保持开着。
- **AI 交的简历一直被退回**：看它收到的错误，通常是写了你的事实里没有的东西。在网页的"我的档案"里补上真实的经历，再让它重做。
- **想重新开始**：停掉网页，删掉 `web/.devdata/` 和 `.oj/`，再 `npm run dev`。
- **导航栏里的"测试"是什么**：给开发者用的测试工具页，可以不用管。
- **`npm install` 之后 `git status` 显示 `package-lock.json` 有改动**：不同版本的 npm 写锁文件的格式略有不同，不影响使用。

## 许可 / License

[MIT](LICENSE)。按原样提供，不保证求职结果；简历内容和是否提交由你自己负责。
Provided as is, under the MIT License; you are responsible for what you submit.
