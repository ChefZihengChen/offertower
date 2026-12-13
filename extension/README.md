# 浏览器插件：一键填表 / Browser extension: form filler

在 Open JobHunt 的申请页点"投递"，公司的申请表打开时已经填好：插件把定制简历 PDF 传上去，把申请包里的答案填进表格，用红框标出要你自己答的题和没填上的题。**最后的 Submit 由你自己点。** 提交成功后，插件把这份申请记成"已申请"。

Click Apply on an Open JobHunt apply page and the company's form opens filled in: your tailored resume PDF uploaded,
the pack's answers typed in, and the questions only you can answer marked in red. **You click Submit yourself.**

支持 Greenhouse、Ashby、Lever 三家招聘系统，只支持电脑上的 Chrome（Edge 等同内核浏览器大概率也行，没测过）。SmartRecruiters 的申请表不支持。
Greenhouse, Ashby and Lever; desktop Chrome. SmartRecruiters forms are not filled.

**Workday（实验，默认关）**：在 `chrome://extensions` → Open JobHunt → 详细信息 → 扩展程序选项里打开。打开后，在 Workday 申请表上，每一步出现时自动填基础字段：My Information（姓名、邮箱、电话、地址第一行、城市、邮编），My Experience（简历文件、学校、学位），Application Questions 里的"是否有工作授权""是否需要担保"两题只在你档案里有明确的"是/否"时才填，否则标红留给你。登录、选 Apply Manually、点 Next 和 Submit 都由你自己来；已经有内容的格子不覆盖。申请包由网页的申请页交过来：Workday 岗位的包里没有题目，只有你的基础资料（`web/src/lib/workday-pack.ts`），街道地址和邮编网页里没存，所以不填。
Workday (experimental, off by default; turn it on in the extension's options): fills the basic fields of each step
as it opens, and the two work-authorization questions only with the profile's own Yes or No. You sign in and click
Next and Submit. The apply page hands over a pack with no questions, only the basic data
(`web/src/lib/workday-pack.ts`); street address and postal code are not kept by the app, so they stay empty.

## 安装（约 1 分钟）/ Install

1. Chrome 地址栏打开 `chrome://extensions`。
2. 打开右上角的"开发者模式"。
3. 点"加载已解压的扩展程序"，选这个仓库里的 `extension` 文件夹。

以后仓库更新了，在 `chrome://extensions` 里点这个插件的刷新按钮。
After pulling a new version, press the extension's reload button in `chrome://extensions`.

## 语言 / Language

插件自己显示的文字（右上角小窗、标签）跟着浏览器的语言：中文浏览器显示中文，其他语言显示英文。文字在 `_locales/zh_CN/messages.json` 和 `_locales/en/messages.json`，两份要有同样的条目。
The panel follows the browser's language: Chinese for a Chinese browser, English otherwise. The words live in
`_locales/<language>/messages.json`; both files must have the same entries.

## 打包 / Packing a zip

```bash
node tools/pack-extension.mjs                 # dist/open-jobhunt-extension-v<版本>.zip
node tools/pack-extension.mjs --bump patch    # 先把版本号加一（patch / minor / major），再打包
```

打包前会先检查：`manifest.json` 能读、两种语言的条目一致、代码里用到的每条文字都有。zip 可以发给别人：解压后在 `chrome://extensions` 用"加载已解压的扩展程序"选解压出来的文件夹。版本号在 `manifest.json` 的 `version`，改了插件代码就 `--bump` 一下，用户在 `chrome://extensions` 里能看到。
It checks the extension first (manifest, both languages, every message the code uses), then writes a zip named with
the version. Unzip it and "Load unpacked" the folder. Bump the version when the extension changes.

## 它做什么、不做什么 / What it does and does not do

- 做：填表、上传简历、标红要你答的题，灰色虚线标出自愿题（性别、种族、退伍、残障）和同意条款；右上角小窗列出这些题，点一下跳过去；看到成功页后记"已申请"。
- 不做：**不点提交**，不勾同意条款，不答自愿题，不读别的网站。
- 它只跟你电脑上的 Open JobHunt 网页说话（`http://127.0.0.1` 或 `http://localhost`，任何端口），不连任何外部服务器。发回网页的只有：填了几项、哪几项没填上（题目编号），以及"已申请"。
- It only talks to the Open JobHunt app on this computer, never to an outside server.

## 文件 / Files

| 文件 | 作用 |
|---|---|
| `manifest.json` | 权限只有 `storage`；网站权限只有本机。Permissions: storage, and this computer only. |
| `site.js` | 在本机网页上运行：告诉网页插件在，把网页交来的申请包转给后台。On the local app's pages. |
| `background.js` | 把申请包存在浏览器会话里（最多 6 小时，关浏览器就清空），把结果发回交包的那个本机网页。Keeps packs for the session. |
| `fill.js` | 往表单里填值（React 表单、可搜索下拉框、地点联想、上传文件）。Fills form fields. |
| `ats.js` | 三家系统各自怎么认岗位、找题目、填表、标记、看成功页。Per-system logic. |
| `workday.js` | Workday 的实验性填写（默认关）。Experimental Workday filling, off by default. |
| `options.html`、`options.js` | 插件设置页（Workday 开关）。Settings. |
| `_locales/` | 插件显示的中英文文字。The extension's words, in English and Chinese. |

## 测试时 / When testing

用真实公司的表测试时只用虚构资料，拦掉发往招聘网站的提交和上传请求，永远不点提交。
Use fictional data on real forms, block the submit and upload requests, and never click Submit.
