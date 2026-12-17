# Open JobHunt

[English](README.md) · **简体中文**

在自己电脑上跑的求职助手，给在美国找工作的留学生和应届生用。按你的档案给岗位排序；你自己已有的 AI 编程工具（Claude Code、Codex 或 Antigravity，用你现有的订阅）把旧简历整理成一条条事实，再据此写定制简历和申请表答案。网页把每一行都对照你的事实检查过才留下，所以不会编造。没有账号，没有服务器，资料只在你这台电脑上。

> **现在的状态（早期版本）**：真实岗位由你自己的电脑从 6,700 多家公司在 Greenhouse、Lever、Ashby 上的公开招聘页抓取（`pipeline/`，不需要账号或 Key）。NVIDIA、Amazon、Google 等大公司会自动从[公开数据来源](#数据来源)加进来，可以关。刚装好时先显示**虚构的样例岗位**，抓一次就换成真实的。浏览器插件（`extension/`）在这三家的申请表上替你填好。它**不会替你提交**：最后的"提交"由你自己点。

**使用指南**：[中文](docs/guide.zh-CN.md) · [English](docs/guide.md)（一周怎么用、担保和 OPT 标签怎么判、准确度局限、数据在哪、怎么彻底删除、故障排查）

### 它做什么

- 把你的旧简历和口述经历整理成一条条**事实**，每条都能追溯到你的原话。
- 写一页的底稿简历，再按每个岗位的 JD 定制；申请表上的文字题也一起准备。
- 每一行都按你的事实检查：你没说过的数字、公司、职位、日期、技能会被拒收。
- 按你要不要担保、身份、方向和地点给岗位排序，并标出雇主过去的 H-1B 担保记录和 JD 里关于担保的说法。
- 浏览器插件把定制简历和答案填进公司的申请表，要你自己答的题标红。
- 界面有中文和英文：默认跟着浏览器的语言，右上角的 `EN` / `中文` 按钮可以切换。

### 截图

下面的人和岗位都是虚构的（样例数据）。

| 今天的岗位 | 岗位详情和担保记录 |
| --- | --- |
| ![按档案排好的今天的岗位](docs/images/today.zh.png) | ![带 H-1B 申报记录的岗位详情](docs/images/job.zh.png) |
| **底稿简历，已按事实检查** | **交给你的 AI** |
| ![标着已按事实检查通过的底稿简历](docs/images/resume.zh.png) | ![交给 AI 去定制时要说的那句话](docs/images/hand-to-ai.zh.png) |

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

跟 AI 说中文或英文都可以。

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
5. "刷新岗位"要上网读招聘页，Codex 默认的沙箱不让联网：它问是否允许 `python3 pipeline/run.py` 时选允许（在沙箱外运行）；或者你自己在终端里运行这一条，再让它导入。

### Antigravity

1. 在 Antigravity 里新建对话，项目选 **New Project → Add Folder**，选这个项目文件夹。
2. 说：**开始**，后面同上。Antigravity 读 `.agents/skills/` 里的步骤。
3. 默认的 Auto 模式下，`node oj.mjs` 这类命令会直接运行；如果它停下来问你是否允许，选允许。

### 拿到真实岗位

跟你的 AI 说：**刷新岗位**。它会运行这两步（也可以自己在项目文件夹里运行）：

```bash
python3 pipeline/run.py --limit 300
```

```bash
node oj.mjs jobs import
```

- 需要 Python 3.9 或更新版本：终端里运行 `python3 --version` 看看；没有的话去 [python.org](https://www.python.org/) 装（macOS 也可能弹窗让你装命令行工具，点安装即可）。Windows 上命令是 `py` 而不是 `python3`：`py pipeline/run.py --limit 300`。
- 抓岗位要联网。结尾写 `boards read 0/...`、一个招聘页都没读到时，是这台电脑（或 AI 工具的沙箱）连不上外网：检查网络、代理或 VPN 后再跑，这次没有东西可导入。
- `--limit 300` 先读 300 个招聘页，几分钟。去掉它读全部，第一次大约十分钟（看网速）；中途停了再跑会接着读，之后每天再跑快很多。
- 第一次导入真实岗位后，虚构的样例岗位会自动清掉（你已经点过"想投"的留着）。
- 不花钱：JD 用规则在你电脑上读。详见 `pipeline/README.md`。

### 装浏览器插件（可选，1 分钟）

按 [`extension/README.md`](extension/README.md) 在电脑上的 Chrome 里加载 `extension` 文件夹。之后在申请页点"投递"，公司的申请表打开时已经填好，你检查后自己点提交。

### 每天怎么用

1. 想要新岗位时说"刷新岗位"（一天一次就够）。打开网页的"今天的岗位"，滑一遍或看列表，点"想投"。
2. 挑完后页面上会出现一句话 **"把要投的都改好"**，复制给你的 AI。它会把每个想投的岗位都定制好，一份一份交给网页检查，页面自己更新。
3. 到顶部的"要投的"，点 **"开始投"**：每份点"投递"（装了插件会把申请表填好），你检查后自己点提交，回来点"已提交，下一个"。
4. 在别处看到的岗位，用顶部的"贴链接"贴链接或 JD 全文；也可以直接把 JD 贴给你的 AI，让它出申请材料。

## 花费

- 网页本身免费，不调用任何收费服务。
- AI 的部分用你已有的 Claude（Claude Code）或 ChatGPT（Codex）订阅，或 Antigravity 的额度；按那个工具自己的规则计。
- 任何地方都不需要、也不使用 API Key。网页自己从不调用 AI 服务。

## 数据和隐私

- 你的档案、事实、简历都存在 `web/.devdata/`（本机的嵌入式数据库），这个文件夹永远不会进 Git。
- 你的 AI 交给网页之前，会把草稿（里面有你旧简历的原文）写在项目里的 `.oj/` 文件夹，它也不进 Git。
- 交给你的 AI 时，它会读你的档案和岗位原文，这些内容按那个 AI 工具自己的条款处理。
- 网页里的"数据说明"页（`/privacy`）写了完整的说明。
- 发现隐私或安全问题，请按 [SECURITY.md](SECURITY.md) 私下报告。

## 数据来源

- 真实岗位：各公司在 Greenhouse、Lever、Ashby 上公开的招聘页，由你的电脑直接读取（`pipeline/boards.json` 是招聘页名单）。
- 大公司岗位（**默认开启，可以关**）：我们自己读不到的一些大公司，比如 NVIDIA、Amazon、Google，用 [Stapply](https://stapply.ai) 整理并公开的岗位数据加进来（名单在 `pipeline/extra_sources.json`）。不用注册 Stapply，也不用申请 Key。这些岗位都标着来源和数据日期，投之前请先打开官网确认岗位还在。
  - 什么时候更新：建好档案、第一批真实岗位到了以后，每天第一次打开"今天的岗位"时。网页先看一个很小的清单文件，有新数据才弹窗告诉你并开始下载，弹窗里有进度。你可以让它在后台继续、今天先不更新，或者以后不要大公司岗位；勾了"以后自动更新，不用每天弹"之后没有弹窗，打开时直接开始下载。没开网页时不会自己开始。跟 AI 说"刷新岗位"不会下载这部分，用 `OJ_AUTO_REFRESH=0` 关了自动更新也不会下载。
  - 下载多少：第一次大约 200 MB；以后通常更少，看更新了多少。
  - 它怎么采集：Stapply 对 Workday、Meta、Tesla 用了模拟浏览器的工具来绕过网站的机器人验证。**我们自己的程序不这样做**：只下载 Stapply 已经公开的文件；自己读招聘页时遇到机器人验证就跳过，不绕过。
  - 怎么关：弹窗里点「以后不要大公司岗位」，或者在「我的档案」的「大公司岗位」里点「关掉」。这些岗位会从岗位库移除，你标过想投、已投或不合适的保留，之后的更新也不会再带回来。
  - 隐私：下载时不会发出你的档案或简历；岗位数据只在你的电脑上筛选，本项目不再转发。
- 担保记录：美国移民局（USCIS）公开的 H-1B Employer Data Hub，FY2021–FY2023（`pipeline/README.md` 写了怎么加新年份）。只说明雇主过去担保过，不代表这个岗位一定担保。
- 样例岗位和样例雇主都是**虚构**的，放在 `shared/sample/`，格式见 `shared/schema/`（岗位数据格式 v1）。
- 自己添加的岗位：Greenhouse、Lever、Ashby 上公开的岗位链接网页会直接去读；其他网站读不到时请贴 JD 全文；LinkedIn 的链接不会去读，直接贴全文。
- 担保记录只是过去的申报，不保证某个岗位担保；本项目不提供移民或法律建议。身份相关的问题请问学校的国际学生办公室。

## 给开发者

- 代码：`web/`（Next.js 网页，`web/src/lib/agent.ts` 是给 AI 的接口）、`db/`（SQL）、`shared/`（数据格式和样例）、`oj.mjs`（AI 用的命令）、`pipeline/`（抓岗位，只用 Python 标准库）、`extension/`（Chrome 插件）。
- 测试：`npm test`（包括一个端到端测试，会在别的端口另起一个网页，用临时数据文件夹，不碰你的资料）。
- skill 只在 `.agents/skills/` 里改，改完运行 `node tools/sync-skills.mjs` 同步到 `.claude/skills/`。
- 提 PR 之前，再跑一下 `npm run typecheck`、`npm run lint` 和 `npm run privacy`；CI 也会跑，说明见 [docs/privacy-checks.md](docs/privacy-checks.md)。
- 各部分怎么拼起来：[docs/architecture.zh-CN.md](docs/architecture.zh-CN.md)。
- 想参与开发：先读 [CONTRIBUTING.md](CONTRIBUTING.md)。所有参与者都遵守[行为准则](CODE_OF_CONDUCT.md)。

## 常见问题

更多见[使用指南的常见故障](docs/guide.zh-CN.md#常见故障)。

- **AI 说 `web_not_running`**：网页没开，或者开在别的端口。先在项目文件夹里运行 `npm run dev`，保持开着。
- **AI 交的简历一直被退回**：看它收到的错误，通常是写了你的事实里没有的东西。在网页的"我的档案"里补上真实的经历，再让它重做。
- **想重新开始**：停掉网页，删掉 `web/.devdata/` 和 `.oj/`，再 `npm run dev`。
- **`npm install` 之后 `git status` 显示 `package-lock.json` 有改动**：不同版本的 npm 写锁文件的格式略有不同，不影响使用。

## 许可

[MIT](LICENSE)。按原样提供，不保证求职结果；简历内容和是否提交由你自己负责。
