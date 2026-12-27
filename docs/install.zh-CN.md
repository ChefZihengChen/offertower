# 安装和设置

[English](install.md) · [README](../README.zh-CN.md) · [使用指南](guide.zh-CN.md)

README 里"快速开始"的详细版：每一步怎么做、应该看到什么、不一样时怎么办。

## 1. 跑起网页

需要：一台 Mac 和 [Node.js](https://nodejs.org/) 20.9 或更新版本。这一版在 macOS 上开发和测试；Windows 以后支持，Linux 没测过。

**先拿到代码**，两种办法选一种：

- **用 Git**（以后更新只要一条命令）：照下面的顺序一条一条运行。
- **不用 Git**：点绿色的 **Code** 按钮，再点 **Download ZIP**，双击下载的文件解压，把解压出来的文件夹挪到你打算长期放的地方。打开终端，输入 `cd `（后面有个空格），把文件夹拖进终端窗口，按回车。然后从 `npm install` 那一步接着做。

<pre lang="bash">git clone https://github.com/ChefZihengChen/offertower.git<!-- privacy-scan: allow --></pre>

```bash
cd offertower
```

```bash
npm install
```

安装时终端里可能出现几行黄色的 `npm warn`（例如 `ERESOLVE overriding peer dependency`），不用管；只有出现 `npm error` 才是没装好。

```bash
npm run dev
```

终端里出现 `Local: http://127.0.0.1:3000` 后，用浏览器打开这个地址。直接进网页，没有登录页。这个终端窗口要一直开着，关掉它网页就停了；后面的步骤另开一个终端。

- "岗位库"里先看到的是 **50 个虚构的样例岗位**（公司都是编的，链接都指向 `example.com`），让你先熟悉怎么用。
- 网页只在本机地址 127.0.0.1 上打开，别的电脑访问不到。
- 停掉网页：在终端按 `Ctrl+C`。想清空全部资料：照[怎么彻底删除](guide.zh-CN.md#怎么彻底删除)做。
- 3000 端口被别的程序占着时，网页会自动换到 3001 等端口，终端里会写 `Port 3000 is in use ... using available port 3001`：打开 `Local:` 后面写的那个地址就行，你的 AI 也会自己找到它。想固定端口：`npm run dev -- --port 3100`。

## 2. 接上你自己的 AI

读旧简历、整理经历、写简历这些需要 AI 的事，交给你电脑上已经在用的 AI 编程工具。它用你已有的订阅，网页不需要 API Key。**网页要一直开着**（第 1 步的 `npm run dev`）。

电脑上还没有 AI 工具的话，先装 [Claude Code](https://code.claude.com/docs/en/quickstart) 或 [Codex](https://developers.openai.com/codex/cli) 中的一个，用你的订阅账号登录。

让 AI 干活有两种方式：

- **在对话里**（Claude Code、Codex、Antigravity 都行）：在这个文件夹里打开它，跟它说话。它只通过仓库根目录的一个小命令 `node oj.mjs` 跟网页打交道。建档可以从头到尾都在这里做完。
- **在网页上**（Claude Code 或 Codex）：在岗位上点【定制材料】，网页就在后台启动你电脑上的这个工具。它只收文字、回文字，这时候不能读文件、上网或跑命令。网页找的是 `claude` 或 `codex` 命令，Mac 上也会找 ChatGPT 桌面版里的 Codex；它要用你的订阅账号登录着。两个都有的话，在"设置"的"定制材料用的 AI"里选一个。

不管哪种方式，每份简历、每段答案，网页都会按你的事实再检查一遍：多了你没说过的数字、公司、职位、日期、工具，就退回去让它改，网页上不会出现。

想先自己确认能接上：网页开着的时候，另开一个终端，在项目文件夹里运行

```bash
node oj.mjs doctor
```

看到 `"web": "running"` 就是通了；看到 `NOT DONE (web_not_running)` 就是网页没开。

跟 AI 说中文或英文都可以。

### Claude Code

1. 在**这个项目文件夹**里打开 Claude Code（终端里 `cd offertower` 后运行 `claude`，或在桌面版里打开这个文件夹）。
2. 第一次打开时会问是否信任这个文件夹，选信任。之后仓库自带的 `.claude/settings.json` 会让 `node oj.mjs` 免确认运行，并且不让 AI 改网页的代码和数据库文件。
3. 说：**开始**。把旧简历给它（拖进去、给文件路径或贴文字都行），一次答一题：找什么工作、简历上没写清楚的经历、申请表总问的几题。随时可以停，下次说"接着建档"。
4. 检查通过的底稿简历会直接在对话里给你看，网页"我的档案"的"简历"那一块也有。

不想聊天、想自己点？网页上点"开始建档"也能从头做到尾（它在后台用你的 Claude Code 或 Codex）。两边是同一份进度，中途换过去接着来。

### Codex

1. 在这个项目文件夹里打开 Codex（ChatGPT 桌面版里的 Codex，或终端里 `cd offertower` 后运行 `codex`）。它会读仓库根目录的 `AGENTS.md` 和 `.agents/skills/` 里的步骤。
2. 说：**开始**，后面同上。
3. 第一次运行 `node oj.mjs ...` 时 Codex 可能问你是否允许，选允许。想免确认：信任这个项目（仓库里的 `.codex/rules/oj.rules` 只有信任后才生效，它让 `node oj.mjs` 免确认）。
4. 如果它说连不上网页（`web_not_running`），而 `npm run dev` 明明开着，是 Codex 的沙箱没放行网络：允许这条命令在沙箱外运行，或在 Codex 设置里给工作区打开网络访问。
5. "刷新岗位"要上网读招聘页，Codex 默认的沙箱不让联网：它问是否允许 `python3 pipeline/run.py` 时选允许（在沙箱外运行）；或者你自己在终端里运行这一条，再让它导入。

### Antigravity

1. 在 Antigravity 里新建对话，项目选 **New Project → Add Folder**，选这个项目文件夹。
2. 说：**开始**，后面同上。Antigravity 读 `.agents/skills/` 里的步骤。
3. 默认的 Auto 模式下，`node oj.mjs` 这类命令会直接运行；如果它停下来问你是否允许，选允许。
4. 网页启动不了 Antigravity，所以【定制材料】要有 Claude Code 或 Codex 才能用。只有 Antigravity 的话，就在对话里做：说**帮我投 5 个**，或者把 JD 贴给它，让它出申请材料。

## 3. 拿到真实岗位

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
- 第一次导入真实岗位后，虚构的样例岗位会自动清掉（你收藏了的留着）。样例岗位只用来熟悉操作，不会给它们写材料。
- 不花钱：JD 用规则在你电脑上读。详见 `pipeline/README.md`。

## 4. 装浏览器插件（可选，1 分钟）

1. 在电脑上的 Chrome 里打开 `chrome://extensions`。
2. 打开右上角的**开发者模式**。
3. 点**加载已解压的扩展程序**，选这个项目里的 `extension` 文件夹。

之后在写好材料的岗位上点【自动申请】，公司的申请表会打开，插件替你填好，你检查后自己点提交。它填什么、每种标记是什么意思，见 [`extension/README.md`](../extension/README.md)。

## 出问题时

更多见[使用指南的常见故障](guide.zh-CN.md#常见故障)。

- **AI 说 `web_not_running`**：网页没开，或者开在别的端口。先在项目文件夹里运行 `npm run dev`，保持开着。
- **AI 交的简历一直被退回**：看它收到的错误，通常是写了你的事实里没有的东西。在网页的"我的档案"里补上真实的经历，再让它重做。
- **想重新开始**：停掉网页，删掉 `web/.devdata/` 和 `.oj/`，再 `npm run dev`。
- **`npm install` 之后 `git status` 显示 `package-lock.json` 有改动**：不同版本的 npm 写锁文件的格式略有不同，不影响使用。
