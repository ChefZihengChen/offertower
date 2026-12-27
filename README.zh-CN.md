<p align="center"><img src="docs/images/banner.zh.png" width="100%" alt="OfferTower。留学生在美国找工作，从挑岗位到投递跟进。图里是岗位库和浏览器插件填好的申请表。"></p>

<p align="center">
  <a href="LICENSE"><img alt="AGPL-3.0 许可" src="https://img.shields.io/badge/license-AGPL--3.0-1447e6"></a>
  <img alt="支持 macOS" src="https://img.shields.io/badge/platform-macOS-1447e6">
  <img alt="Node.js 20.9+" src="https://img.shields.io/badge/Node.js-20.9%2B-1447e6">
  <img alt="支持 Claude Code、Codex、Antigravity" src="https://img.shields.io/badge/works_with-Claude_Code_%7C_Codex_%7C_Antigravity-1447e6">
</p>

<p align="center"><a href="README.md">English</a> · <b>简体中文</b></p>

# OfferTower

**给在美国找工作的留学生和应届生用的求职助手。** 它帮你挑出适合的岗位，标明担保情况；让你自己的 AI 为每个岗位写一份简历；替你填申请表；投完以后跟进回音。整个程序跑在你自己的电脑上，用你已经在付费的 AI 订阅。

[快速开始](#快速开始) · [怎么用](#怎么用) · [使用指南](docs/guide.zh-CN.md) · [你的数据](#你的数据) · [目前支持什么](#目前支持什么)

## 为什么用 OfferTower

- **担保情况提前看清。** 每个岗位都标着 JD 里怎么说担保、雇主过去有没有 H-1B 记录。你需要担保的话，写明不担保、只要公民的岗位不会出现在你的列表里。
- **简历不编造。** 你的经历存成一条条事实，每条都能追溯到你的原话。哪一行多了你没说过的数字、公司、职位、日期或技能，就退回去重写。
- **每一步你说了算。** 它不会替你提交申请：表由你核对，Submit 由你点。所有 AI 工作一个按钮就能停下，它改过的能撤销，做过什么有记录可查。
- **资料留在你手里。** 不用注册，我们也没有服务器。档案和简历存在你电脑上的数据库里，代码全部公开，随时能看。
- **不多花一份钱。** 写作交给你已有订阅里的 Claude Code、Codex 或 Antigravity，不需要 API Key。

## 怎么用

下面图里的人、公司和岗位都是虚构的。

### 1. 介绍一次自己

交上旧简历，一次答一题，在 AI 对话里或网页上都行。答完就有了一套事实、一页底稿简历，和申请表常问问题的固定答案。简历上灰色的小数字表示这一行依据哪条事实，打印时不会出现。

<img src="docs/images/resume.zh.png" width="100%" alt="我的档案里的底稿简历，已按事实检查，每行后面的小数字是它依据的事实">

### 2. 适合你的岗位，匹配度从高到低

你的电脑直接读 6,700 多家公司的公开招聘页，按你的方向、级别、技能、地点和专业排序。每个岗位都写着为什么适合你、JD 里怎么说担保、雇主以前申报过多少。

<img src="docs/images/job.zh.png" width="100%" alt="岗位详情：匹配分、雇主每年的 H-1B 批准数、岗位要求，和匹配分看什么">

### 3. 点一下，材料就写好

点【定制材料】，你自己的 AI 在后台开工：按这个岗位写简历，写好申请表上的文字题；表上有求职信的位置时，也写一封求职信。写完先审一遍，网页再按你的事实检查。一个岗位一般一两分钟。

<img src="docs/images/ready.zh.png" width="100%" alt="等待投递页：写好材料的岗位，每个都有打开链接和自动申请">

### 4. 表格自动填好，你来提交

Chrome 插件替你上传简历、填好表格。标黄的请你核对，标红的只有你能答。**Submit 永远由你自己点。**

<img src="docs/images/fill.zh.png" width="100%" alt="插件填好的申请表：要核对的答案标黄，留给用户的一题标红，右边的小窗列出全部">

### 5. 每份申请到哪一步，一眼看清

可以连上 Gmail（可选，默认关着）：你的 AI 去看回信，网页自动把岗位改成测评、面试或被拒。它只能读邮件，每一处改动都能撤销。

<img src="docs/images/track.zh.png" width="100%" alt="投递跟进页：按邮件自动改好状态的岗位，每条都写着邮件标题，可以撤销">

## 快速开始

需要一台 Mac、[Node.js](https://nodejs.org/) 20.9 或更新版本，和一个用订阅账号登录好的 AI 工具：[Claude Code](https://code.claude.com/docs/en/quickstart)、[Codex](https://developers.openai.com/codex/cli) 或 Antigravity。

**1. 跑起网页。** 在终端里运行：

<pre lang="bash">git clone https://github.com/ChefZihengChen/offertower.git<!-- privacy-scan: allow -->
cd offertower
npm install
npm run dev</pre>

打开 `Local:` 后面的地址（一般是 `http://127.0.0.1:3000`），终端窗口别关。一开始看到的是 50 个虚构的样例岗位，可以先随便逛逛。

**2. 建档。** 用你的 AI 工具打开 `offertower` 文件夹，说**开始**。想自己点的话，在网页上点**开始建档**（要有 Claude Code 或 Codex）。

**3. 拿到真实岗位。** 跟你的 AI 说**刷新岗位**。这一步需要 Python 3.9 或更新版本。

**4. 装浏览器插件**（可选）：在 Chrome 里打开 `chrome://extensions`，打开开发者模式，点**加载已解压的扩展程序**，选 `extension` 文件夹。

没装 Git，或者看到的和这里写的不一样？[安装和设置](docs/install.zh-CN.md)里有每一步的细节、三种 AI 工具各自要注意的，和常见问题的解决办法。

### 可以跟 AI 说的话

| 你说 | 它做什么 |
| --- | --- |
| **开始** | 建档，写底稿简历；中途停了，下次说**接着建档** |
| **刷新岗位** | 去读招聘页，更新岗位库 |
| **帮我投 5 个** | 先列名单问你一次，你同意后写好材料 |
| *贴一段 JD* | 为这个岗位写简历和答案 |
| **以后 why company 两三句就够** | 记住你想要的写法 |

## 目前支持什么

这是早期版本。

- **电脑：** macOS。Windows 在计划中，Linux 没测过。
- **AI 工具：** Claude Code 和 Codex：对话里、网页上都能用。Antigravity：只能在对话里用。
- **岗位来源：** 6,700 多家公司的公开招聘页，大多在 Greenhouse、Lever、Ashby 上。NVIDIA、Amazon、Google 等 48 家大公司来自[公开数据](#数据来源)。别处看到的岗位，贴进来就行。
- **自动填表：** 电脑上的 Chrome，支持 Greenhouse、Lever、Ashby。Workday 是测试版，只填基础信息。
- **邮件跟进：** Gmail，只支持 Mac，用 Claude Code 或 Codex。
- **语言：** 网页和插件有中文和英文。简历和答案都用英文写。

## 花费

程序免费。每点一次【定制材料】，会用掉一些你已有的 Claude、ChatGPT 或 Antigravity 额度；看岗位、收藏不花额度。额度用完会自动暂停，恢复后点【继续】接着做。用 API 付费默认是关着的，只有你自己能打开，打开前请先看[用 API 付费之前](docs/api-billing.zh-CN.md)。

## 你的数据

- **留在你电脑上的：** 档案、事实、简历、投递记录。本项目没有服务器，不收集任何东西。
- **你的 AI 工具会看到的：** 做你交给它的事所需的文字，按那个工具自己的条款发给它的服务商。点【定制材料】时，是岗位原文、申请表的题、你的事实和底稿简历，不含简历抬头里的姓名、邮箱、电话，也不含签证回答。在对话里，它能读你的整份档案。
- **公司会看到的：** 填进它申请表里的内容。有的招聘系统在简历一上传时就会收到，不等你点 Submit。
- **自愿题**（性别、种族等）：存好的答案从不给 AI 看，每题都可以不答。

使用指南里列了[数据存在哪](docs/guide.zh-CN.md#数据存在哪)和[怎么彻底删除](docs/guide.zh-CN.md#怎么彻底删除)。发现隐私或安全问题，请按 [SECURITY.md](SECURITY.md) 私下报告。

## 数据来源

- **招聘页：** 由你的电脑直接读各公司公开的招聘页。遇到机器人验证就跳过，不绕过。
- **大公司岗位：** 来自 [Stapply](https://stapply.ai) 整理并公开的岗位数据。默认开启，第一次下载（约 200 MB）前会先问你，随时可以关。Stapply 对 Workday、Meta、Tesla 用了模拟浏览器的工具来绕过网站的机器人验证；我们自己的程序不这样做，只下载它已经公开的文件。[详细说明](docs/guide.zh-CN.md#大公司岗位默认开启可以关)。
- **担保记录：** 美国移民局（USCIS）公开的 H-1B Employer Data Hub，FY2021–FY2023。只说明雇主过去担保过，不代表这个岗位一定担保。[标签怎么判](docs/guide.zh-CN.md#担保和-opt-标签是怎么判出来的)。

## 更多文档

- [安装和设置](docs/install.zh-CN.md)：每一步的细节，三种 AI 工具分开讲
- [使用指南](docs/guide.zh-CN.md)：一周怎么用、准确度的局限、怎么更新、常见故障
- [各部分怎么拼起来](docs/architecture.zh-CN.md)：给想改代码的人
- [更新记录](CHANGELOG.md)

## 参与

发现问题、有想法，中文英文都可以，来开一个 [issue](../../issues)。想改代码，先读 [CONTRIBUTING.md](CONTRIBUTING.md)；所有参与者都遵守[行为准则](CODE_OF_CONDUCT.md)。网页用 Next.js 和内嵌数据库（`web/`、`db/`），抓岗位用纯 Python（`pipeline/`），插件是原生 JavaScript（`extension/`）。

## 免责说明

- OfferTower 是独立的开源项目，和 Greenhouse、Lever、Ashby、SmartRecruiters、Workday、Stapply 以及页面上出现的任何雇主都没有关系，也没有得到它们的认可或赞助。提到这些名字只是为了说明网页能配合哪些网站，名字归各自的所有者。
- 浏览器插件是一个帮你更快手动填表的工具。投哪些岗位由你自己选、开始申请由你自己点；插件把你档案里的答案和 AI 准备的草稿填进你本来就要填的格子，省得一遍遍重复打字，对觉得长表格难以一格格打完的人也更友好。它从不点"提交"、"下一步"或同意条款。自愿填写的身份调查题（性别、种族等）只按你在档案里设好的固定答案填（默认"不愿透露"），并标出来请你核对；Workday 上这类题一律留给你自己。填表时会先上传简历，有的招聘系统在你点提交之前就已收到这个文件。每一格由你检查，表由你自己提交。
- 读公开岗位、填申请表都在你自己的电脑上、在你要求时进行。遵守各网站自己的使用条款是你自己的责任。
- 插件对 Workday 的支持是测试版，只填基础信息，可以在插件设置里关掉。如果 Workday 或其他招聘网站、招聘系统要求我们停止支持，我们会在下一个版本里关掉对它的支持。网站方可以通过本仓库的 issue 联系维护者。
- 提交的内容由你自己负责。你的 AI 只从你给的事实写，网页会逐句对照检查，但发出去之前每份简历和每个回答都要你自己看过。
- 岗位信息是自动收集的，可能过时、重复或有错。投之前请先打开公司官网确认。
- 你的档案、事实和简历只存在你自己的电脑上。本项目没有服务器，不收集任何东西。你让 AI 工具干活时，它读到的内容按那个工具自己的条款处理。
- 这里的任何内容都不是法律、移民或求职建议。

## 许可

Copyright (C) 2026 Zane (@ChefZihengChen)。OfferTower 使用 [GNU AGPL 第 3 版](LICENSE)（只限第 3 版，AGPL-3.0-only）。

- 可以用、可以改、可以分享，商用也行。
- 把你的版本给别人，或者让别人通过网络使用你改过的版本，就要按同一份许可证向他们提供完整源码，并保留 [NOTICE](NOTICE) 里的署名。
- 名字和 logo 不在许可证范围内。可以说"基于 OfferTower"，不能让人以为是官方项目，见 [TRADEMARKS.md](TRADEMARKS.md)。
- v0.1.0 及更早的公开内容按 MIT 许可发布，那些版本仍然可以按 MIT 使用。

以上是概括，以许可证原文为准。按原样提供，不保证求职结果；简历内容和是否提交由你自己负责。用到的别人的数据和软件及其条款见 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)。
