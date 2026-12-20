# 浏览器插件：填表助手 / Browser extension: form-filling helper

在 Open JobHunt 的申请页点【自动申请】（或在「等待投递」点【开始自动申请】一次打开一批），公司的申请表打开时已经填好：插件把定制简历 PDF 传上去，把申请包里的答案填进表格，并用三种框标出来。**最后的 Submit 永远由你自己点。** 提交成功后，插件把这份申请记成「已投」。

Click Apply on an Open JobHunt apply page (or "Start auto-fill (N jobs)" on the Ready to apply list to open a batch) and the company's
form opens filled in: your tailored resume PDF uploaded, the pack's answers typed in, and everything marked in one of
three ways. **You click Submit yourself, always.**

支持 Greenhouse、Ashby、Lever 三家招聘系统；Workday 是测试版，只填基础信息，默认打开，可以在插件设置里关掉（见下文）。只支持电脑上的 Chrome（Edge 等同内核浏览器大概率也行，没测过）。SmartRecruiters 的申请表不支持。
Greenhouse, Ashby and Lever; Workday in beta (basic fields only, on by default, can be switched off in the extension's settings; see below). Desktop Chrome. SmartRecruiters forms are not filled.

## 安装（约 1 分钟）/ Install

1. Chrome 地址栏打开 `chrome://extensions`。
2. 打开右上角的"开发者模式"。
3. 点"加载已解压的扩展程序"，选这个仓库里的 `extension` 文件夹。

Open `chrome://extensions`, turn on Developer mode (top right), click "Load unpacked" and pick this repository's `extension` folder.

## 更新 / Update

以后仓库更新了，在 `chrome://extensions` 里点这个插件的刷新按钮（旧版插件开不了一批，网页会提示）。
After pulling a new version, press the extension's reload button in `chrome://extensions` (an old version cannot open a batch; the app says so).

## 三种标记 / The three marks

每种标记的线型、框角上的字、面板里的符号都不同，看不出颜色的人也分得清；字由样式表画在题目框的角上，不往公司页面里插新元素。
Line style, the word on the box and the panel symbol all differ, so colour is not the only signal. The words are drawn by
a style sheet; no element is inserted into the company's page.

| 标记 / Mark | 线 / Line | 意思 / Meaning |
|---|---|---|
| 红 / red `!` | 实线 / solid | 要你处理：只有你能答的题、没填上的、简历没传上、必填但没有对应选项的自愿题、看得见的验证码。Needs you. |
| 黄 / yellow `✓` | 4px 双线 / double | 按你档案填的（工作许可、担保、自愿题），或你的 AI 写的、代选的，提交前请核对。每次都标，核对后不消失。Filled from your profile (work authorization, sponsorship, voluntary questions), or written or chosen by your AI: please check before you submit. |
| 灰 / grey `○` | 虚线 / dashed | 由你决定：同意条款，选项对不上又不必填的自愿题。Your choice. |

右上角的小窗按红、黄、灰分组；黄色组右边是页面上**真正选中的值**（只显示在小窗里，不发回网页，不写日志；很长的文字只显示开头）。AI 选的行带「AI 代选」小字，AI 写的文字题带「AI 写的」。小窗里的数字只算真正填上的。
The panel groups the same three ways; the yellow group shows the value the page really shows (in the panel only: not sent
to the app, not logged; a long text is cut). A row the AI chose carries "AI's choice", a text the AI wrote "Written by your AI". Counts include only what was actually filled.

## 它做什么、不做什么 / What it does and does not do

- 做：填表、上传简历；工作许可、担保和自愿题（性别、种族、西语裔、退伍、残障）按你在「我的档案」里的固定答案填（默认"不愿透露"），选项对不上就留空，绝不挑最像的；看得见的验证码在小窗里写明"要你本人完成"；看到成功页后记「已投」。
- 不做：**不点 Submit**，不勾同意条款，不点、不绕过验证码，不签名，不注册、不登录、不读密码框，不读别的网站。
- 它只跟你电脑上的 Open JobHunt 网页说话（`http://127.0.0.1` 或 `http://localhost`，任何端口），不连任何外部服务器。**填表时简历会上传到那家公司的申请表，有些招聘系统在你点 Submit 之前就会收到这个文件。** 发回网页的只有：填了几项、哪几项没填上（题目编号）、验证码有没有，以及「已投」；答案不发回。
- Does: fills; answers work authorization, sponsorship and the voluntary questions from the fixed answers in Profile (default "Prefer not to say"), leaves a question blank when no option fits; names a visible CAPTCHA as yours. Does not: click Submit or an agreement, touch a CAPTCHA, sign, sign up or in, read a password box. It talks only to the local app and connects to no outside server; answers are never sent back. **While filling, your resume is uploaded into that company's application form, and some hiring systems receive the file before you click Submit.**

## 语言 / Language

插件自己显示的文字（右上角小窗、框角上的字、插件设置页）跟 Open JobHunt 网页用同一种语言：在网页右上角切换 `EN` / `中文`，之后打开的申请表就跟着换（已经开着的小窗不重画）。还没打开过网页时，按浏览器的语言偏好显示（中文或英文，都不是就用英文）。申请表上的题目、选项、填进去的答案和公司名保持英文原样，不翻译。插件设置页没有单独的语言开关。只有 Chrome 自己画的地方（`chrome://extensions` 里的插件名字和说明）跟 Chrome 的界面语言走。文字在 `_locales/zh_CN/messages.json` 和 `_locales/en/messages.json`，两份要有同样的条目（`i18n.js` 读它们，后台转交，网站读不到）。
The extension's own words (the panel, the words on the boxes, the settings page) are in the language of the Open JobHunt
app: switch `EN` / `中文` at the top right of the app and the forms opened afterwards follow (a panel already open is not
redrawn). Before the app has been opened, the browser's language list decides (Chinese or English; English otherwise).
The form's questions, options, the answers typed in and company names stay in English as they are; nothing is translated.
The settings page has no language switch of its own. Only what Chrome draws itself (the name and description in
`chrome://extensions`) follows Chrome's own language. The words live in `_locales/<language>/messages.json`; both files
must have the same entries (`i18n.js` reads them through the background; websites cannot).

## 给开发者 / For developers

### 打包 / Packing a zip

```bash
node tools/pack-extension.mjs                 # dist/open-jobhunt-extension-v<版本>.zip
node tools/pack-extension.mjs --bump patch    # 先把版本号加一（patch / minor / major），再打包
```

打包前会先检查：`manifest.json` 能读、两种语言的条目一致、代码里用到的每条文字都有。版本号在 `manifest.json` 的 `version`，改了插件代码就 `--bump` 一下。
It checks the extension first (manifest, both languages, every message the code uses), then writes a zip named with
the version. Unzip it and "Load unpacked" the folder. Bump the version when the extension changes.

### 文件 / Files

| 文件 | 作用 |
|---|---|
| `manifest.json` | 权限只有 `storage`；网站权限只有本机。Permissions: storage, and this computer only. |
| `site.js` | 在本机网页上运行：告诉网页插件在，转交申请包和一批的消息，把一批的状态发回网页。On the local app's pages. |
| `background.js` | 把申请包存在浏览器会话里（最多 6 小时），管一批（开标签页、状态、超时），把结果发回交包的那个本机网页；一个页面只拿得到自己岗位的包。Packs and batches. |
| `fill.js` | 往表单里填值、读回页面上选中的值、画三种标记、看得见的验证码检测、工作许可措辞规则。Fills, marks, detects. |
| `ats.js` | 三家系统各自怎么认岗位、找题目、填表、标记、看成功页，以及小窗。Per-system logic and the panel. |
| `workday.js` | Workday：说明小窗，和测试版填写（默认开，可在设置页关）。Workday notes and the beta filling (on by default). |
| `options.html`、`options.js` | 插件设置页（语言说明、Workday 开关）。Settings: which language, the Workday switch. |
| `i18n.js` | 选语言（网页的、浏览器的、英文）并取字；把表单原文标成 `lang="en"`。Picks the language and gives the words. |
| `_locales/` | 插件显示的中英文文字。The extension's words, in English and Chinese. |

### Ashby 怎么找题 / How Ashby questions are found

Ashby: a question is found by its id (`data-field-path` / `data-field-entry-id`, radio and checkbox names and ids) and only then by its title. When two boxes on the page share the title and the id does not tell them apart, nothing is guessed: with several questions of the pack under that title they go in page order, except legal questions, which are never matched by order; with one question, or when the counts differ, none is filled and all are red. Greenhouse and Lever treat a title shared by two boxes the same way. A Yes / No question has a hidden checkbox beside its buttons, which is not an agreement; a single visible checkbox is. 页面上问题按 id 找，标题只是后备；同名题 id 对不上时不猜，法律题绝不按顺序对应。

### 一次开一批 / Opening a batch

「等待投递」页点一下【开始自动申请】，网页把申请包交给插件（`batch-start`，之后还可以用 `batch-add` 追加），份数不限，同时最多开 5 张表：前 5 份标签页一起开，其余排队（`waiting`），其中一张投完、关掉、停掉、没有表或被标成已投后，下一张在后台自动打开。第一份在最前面，马上填；其余的在后台打开但先不填（`on_focus`），你切过去才填。包存在 `chrome.storage.session`（容量约 10 MB，一份包带一份 base64 简历约 0.1–0.3 MB，大约能排几十份）；存不下的那几份回 `rejected: too_many`，已存下的照常进行。原因：浏览器会把不在前台的标签页压得很慢，实测一份 40 来题的表在后台要 260 秒，在前台只要 10 秒。填超过 240 秒还没完的标成 `timeout`。面板里的「下一份」切到已经开好的标签页，不自动跳，也不替你关标签页；没有下一份时点它直接回到「等待投递」。关掉某个标签页它就标为 closed，网页上能重新打开。批的状态存在 `chrome.storage.session`（浏览器会随时停掉插件的后台，所以不放内存），关浏览器就清空。
The app hands over any number of packs (`batch-start`, and `batch-add` for more later), with at most 5 forms open at a time: the rest
wait (`waiting`) and the next opens behind when one is submitted, closed, stopped, has no form or is marked applied. A pack that does
not fit in session storage (about 10 MB; a pack with its base64 resume is roughly 0.1-0.3 MB) is rejected as `too_many`; the kept ones carry on.
The first five tabs open at once: the first in front, filled at once; the others
open behind and are not filled until you switch to them (`on_focus`), because the browser slows a tab that is not shown (measured:
a ~40-field form took 260 s in the background, 10 s in front). A form still filling after 240 s is `timeout`. "Next" in the panel switches to a tab that is already open (with no next form it goes back to Ready to apply); it never
jumps by itself or closes a tab. Closing a tab marks it `closed`; the app can reopen it. Batch state lives in
`chrome.storage.session` (the browser stops the background worker whenever it likes). Only Greenhouse, Ashby and Lever
https addresses are opened, and each must be the address its pack's key names. Without alarms permission, a form that never
loads is timed out the next time anything wakes the worker (a message, a tab switch, the app asking).

网页和插件的消息（`window.postMessage`，`source` 是 `jh-page` / `jh-ext`，只收本机网页自己发的）：

| 网页发 / page to extension | 内容 / payload |
|---|---|
| `handoff` | 一份包 / one pack |
| `batch-start` | `payload: { packs: [...] }`，份数不限，按顺序，同时最多开 5 张 / any number, in order, 5 open at a time |
| `batch-add` | 同上，追加到正在进行的批（0.5.0 起）；没有进行中的批就当 `batch-start`；已在批里的 key 回 `duplicate` / same, appended to the batch going on (0.5.0+); a `batch-start` when none is going on; a key already in the batch is `duplicate` |
| `batch-get` | 取当前状态（网页刷新后用）/ read the state |
| `batch-focus` | `payload: { card_id }`，切到那份，关了就重开 / switch to it, reopen if closed |
| `batch-end` | 结束这一批，不关标签页 / end the batch; tabs stay open |
| `batch-mark` | `payload: { card_id, applied: true \| false }`：用户在网页上点「标为已投」发 true（这份变 `submitted`，不再算「还有几份」，「下一份」跳过它，不向网页重复上报）；点「撤销」发 false（恢复成之前的状态，标签页已关就是 `closed`）。只认当前批里的 card_id / mark a form applied on the page (it becomes `submitted`, is skipped by "next", nothing is reported again) or undo that |
| `revoke` | 用户把授权改成只生成材料：清掉所有没用的包，结束这一批，开着的表停下并显示「授权已改，插件不再填这张表…」，不再自动记已申请；标签页不关。回 `batch-state`，`for: "revoke"`，`items` 为空 / the user no longer allows filling: every unused pack and the batch are cleared, open forms stop and say so, nothing is recorded as applied by the extension, no tab is closed |

插件回 `{ source: "jh-ext", type: "batch-state", for, ok, items, active, rejected }`，`items` 每份 `{ card_id, state, filled, left, check, captcha }`；`state` 是 `waiting` / `filling` / `on_focus` / `filled` / `no_form` / `timeout` / `closed` / `submitted`。状态有变化时插件主动推（`for: "push"`）。网页从 `data-jh-ext`（插件版本号）判断支不支持一批：0.4.0 及以后。
The page reads support for a batch from `data-jh-ext` (the extension's version, 0.4.0 or later; 0.5.0 or later for `batch-add`).

每个 `batch-start` 的包和单个 `handoff` 的包可带 `issued_at`（毫秒时间戳，网页在用户要这份包时取）：早于最近一次 `revoke` 的包被拒（`handoff` 回 `{ok:false, reason:"revoked"}`，`batch-start` 的 `rejected` 里 `reason:"revoked"`），用户重新授权后新发的包正常；收到过 `revoke` 之后，没带 `issued_at` 的包也一律拒收，从没 revoke 过则照收；单份 `handoff` 被拒时 `handoff-ok` 带 `reason`。
A pack issued before the latest `revoke` is refused (`handoff` answers `{ok:false, reason:"revoked"}`, a batch lists it in `rejected`); once a revoke has happened a pack with no `issued_at` is refused too, before any it is taken; `handoff-ok` carries `reason` when refused.

每次把包交给表单页之前，插件的后台先问本机网页：`POST <网页地址>/api/ext/allowed`，body `{ "token": 包里的 token }`，2 秒内没答就算没答。这样用户在别的浏览器（没装插件）里改了授权，这里也拦得住。时机：表单页第一次取包、刷新、Workday 换一步、批量里排在后面的表单被切到前面（页面发 `confirm`）、面板「下一份」打开的表单（它自己取包时问）。包交出去之后，填的过程中也会再问（见下面的 `recheck`，每约 300 毫秒一次，等候选项的时候也一样）。结果：

| 网页答 / app says | 插件做 / extension does |
|---|---|
| 200 `{ "ok": true }` | 交出包，照常填 / hand the pack over |
| 403 | 当作收到 `revoke`：清掉所有包、结束这一批、开着的表停下并显示「授权已改…」；这张表拿到 `{ blocked: "revoked" }`，不拿到任何姓名、邮箱、简历 / same as `revoke` |
| 连不上、2 秒没答、401、404、5xx、200 但没有 `ok` / no connection, 2 s timeout, 401, 404, 5xx, odd 200 | 这次不填，包留着，批不结束；表单页拿到 `{ blocked: "unconfirmed" }`，面板写「没能确认授权，这张表先没填…」并有「重试」按钮，点了重新问。从不默认放行 / nothing is filled, the pack is kept, the panel has a Retry button; never an implicit yes |

答案回来之后才下判断：收到 200 后，后台在锁里重新读一遍包，只有「询问期间没有发生过 `revoke`（按 `revokeN` 计数）且包还是被问的那一份（token 相同）」才交出去；期间 revoke 过就回 `{blocked:"revoked"}`，包被换了就回 `unconfirmed`，包没了回 null。页面从一开始就监听 `revoked`，取包途中收到通知就一个框也不填。
The answer is judged when it is in: after a 200 the pack is read again inside the lock and goes out only if no revoke happened meanwhile and it is still the pack that was asked about; the page listens for `revoked` from the start.

包到了页面之后也会再问：页面在附简历之前、以及填每一栏之前（一个授权答案从问题发出那一刻起管 300 毫秒，所以不是每栏都问；应用回答慢时的规则见下）发 `recheck`，后台再 `POST /api/ext/allowed`，只回 `{ok:true}` 或 `{blocked:"revoked"|"unconfirmed"}`，不重新交包。不是 ok 就立刻停，页面把内存里的包（答案、简历）丢掉：`revoked` 是终局，面板写「你改了投递授权」；`unconfirmed` 暂停并给「重试」，重试时重新取包，从停下的地方接着填，不覆盖用户手填的内容（Workday 同理，每一栏前问）。已经附上简历或填了内容时，面板写「这张表只填了一部分」并提醒简历已附上、请自己移除，插件不自动清表单。等候选项、点选项、写入之前也看停止标记（放在 `fill.js` 共用的等待和写入函数里，不是逐处补），收回后不会再写一个字。重试后从停下的地方接着填：暂停期间用户改过的栏（下拉、单选、多选框、搜索框、Ashby 的 Yes/No 按钮、文本框）是用户的，不碰、不计数、不标色；没人动过的栏照常填，计数和一次填完一致。连按几次重试（网页还没恢复）也一样：改过的栏只在第一次暂停时记快照，之后只累加，全程不会被写回。包里每道题可带可选的 `hint` 字段（字符串，网页的提示代码；插件只认 `someone_else` 和 `legal` 这两个，别的值或没有都忽略）：`someone_else` 表示网页没能确定这是在问用户本人，面板会写网页同款的话「没能确定这是在问你本人，请自己填。」；`legal` 表示这是法律身份方面的问题，面板写网页同款的「这是法律身份方面的问题，档案里的信息不足以确定答案：请自己如实回答。」用户自己改过的栏（填完之后用真实按键或点击改的，或暂停期间改的，包括停之前已填好的）不再算插件填的：去掉我们的标色和标签，面板另列「你改过 N 项」，写「你改成了：表上现在的值」。询问授权的请求提前在后台发出（约每 300 毫秒减去应用的回答时间一次，同时最多三个在路上），所以应用回答慢也不拖慢填表。写入前用的授权答案从问题发出算起管 300 毫秒；应用比这慢时，管「应用的回答时间 + 100 毫秒」（最多 2 秒）；没有管用的答案就当场问一次、拿它的答案（页面总能往下走），同时在路上的问题最多三个，4 秒没有答案就暂停并给「重试」。用户在插件还没填到某一栏之前自己答了它（从拿到包起就记下每栏的初值，并记下用户真实按键或点击发生在哪一栏，下拉列表在框外时算上一次操作的那一栏）：写入之前，若用户在那一栏动过、而且现值和初值不同，就整栏跳过，列为「你改过」；输入、选项、补写的每一步之前也查一次，用户中途接手就停在那一步。页面自己的变化（简历晚读完、自动重排）没有用户操作落在那一栏，不会被当成用户改的。用户的操作从脚本一加载就记下（只记哪一栏动过，在内存里，不存储、不发送），所以包晚到也认得：授权没能确认、面板在等「重试」时用户手填的，用户先打开表填了一部分、之后才从网页过来的，授权收回后又给的。包到时，用户动过、现在有值、而且和插件要填的不同的栏，一律归「你改过」，不覆盖；页面自己预填、没有用户操作的栏照旧。脚本加载晚于用户操作时（比如扩展刚更新），看不到操作，法律题遇到已选了值的（不是我们要填的那个）也不覆盖，同样列为「你改过」；别的题这时分不清是页面预填还是用户填的，仍照旧处理。Workday 同理：用户动过、又有值的栏不覆盖，也列在「你改过」里（法律题已有答案的同样处理）。「表上现在的值是不是插件本来要填的」从不按字母比：选择类先用填写时同一套匹配算出插件会选中哪一项（`fill.js` 的 `plan`），再和现在选中的整项比，所以档案是 No 时，选了 Not sure / I do not know / Prefer not to say / Not applicable / None of the above 的都是别的答案，不会被改成 No；「No, I do not require sponsorship」若正是插件会选的那一项则算相同；Female 不是 Male；文本归一化后整个相等（Alexander 不是 Alex），电话按数字比。没有用户操作、但法律题已有不同的答案：保留不覆盖，不说「你改过」，标黄、写「表上已有答案，请核对」；占位项（Select、Please select、Choose、--、空，value 为 0 的占位）算空，照常填。搜索框里用户只打了半截没选中：不清掉、不替他选，列入要用户自己处理的红色一栏。用户正在打字（真实的按键、粘贴、输入法组字，且光标在表单栏里；停手约 1 秒后算停）时，插件先不写下一栏，面板写「你在打字，插件先等着。」，授权复查照常；写栏时不抢光标（光标在别的栏时，文本框不 focus 也不 blur，写完把光标和选区还给原来的栏；必须 focus 的搜索框在动手前再查一次）。填写期间用户打过字、而且光标还停在他那一栏时，需要占光标的搜索框（combobox、地点框）先跳过、排到最后；轮到时若光标还在用户的栏，再等到他离开那一栏或停手满 5 秒才填；不占光标的栏照常填。搜索框正在搜、光标是插件放过去的时候，若来了用户真实的键盘输入（用户没点进这个框）：立刻停下这次搜索，清掉插件自己打的字和落进去的键，光标还给原来的栏，那几个键补回原来的栏（文本框和多行框能补；补不回就在面板写一行红色提示），这个搜索框排到最后再填（最多重试三次）。不打字时顺序和用时不变。我们自己写入引起的浏览器事件（点单选框会产生「可信」的 input/change）不算用户的操作。等地点候选时被停下，插件自己打进去、没选中的半截文字会清掉（只在框里还是原样时清，用户打的不动），面板分组（四个系统一样）：「替你答好的 N 项 / 按你的档案填的，请核对」只算插件自己选的（黄）；表上原有、和档案不同的答案（法律题，没有用户操作）单独成组「表上本来就有答案的 N 项，请核对」（黄，不标红），每行写「表上：Not sure · 你的档案：Yes」，档案对这题没有答案时只写「表上：…」；表上原有、正好和档案相同的，和插件自己填的一样列进「请核对」组（Workday 现在也标）。等用户打字时面板写「你在打字，插件先等着。你停手几秒后（或点一下别处），会接着填。」。法律题的行（包括「要你处理」「由你决定」组里的，按提示 `legal` / `f1_work` 或题目里的 sponsor、authorized、visa 等词认）允许换行、完整显示题目（至少 60 个字符，悬停也能看全）。「表上原有」组的图标是黄色的「?」，和插件自己选好的「✓」不同。提示 `f1_work`（网页端原样传来）：红色提示写「你是 F-1 在读，还没确认 CPT 或 OPT 已批，请自己答这一题；可以在档案页回答，或者告诉你的 AI」（和网页同一句）；不认识的提示仍按没有处理。Workday：用户自己选了 Gender 等自愿题（之前或列出之后），列进「你改过」，去掉我们的标色，和 Greenhouse、Ashby 一致。「work without sponsorship」这类（`free` 类）问法答 Yes 的条件：档案里 `free`（公民或绿卡，网页端放进包里的布尔，旧包没有就当 false）为真且 sponsor 不是 Yes，或 authorized 为 Yes 且 sponsor 为 No；`free` 为真但 sponsor 为 Yes（档案自相矛盾）留空，不答 No；其余留空。答 No 的路径不变。「是否相同」的文本规则：电话只在 +1 或没写国家码（10 位）时容许国家码不同（+44 开头的不算同一个号码）；邮箱只比大小写（点和连字符是名字的一部分）；网址只去 scheme、www、末尾斜杠（连字符不去）。这是停止后允许的写入之一，只能清空。停止后允许的写入还有第二种：清空搜索框后，把用户自己刚按的键补回他原来的栏（只补用户自己按的键，不写任何档案内容）。「是否相同」另有：搜索框只比整个选项（Female 不是 Male，Asian Indian 不是 Asian，Not a veteran 不是 Veteran），多选逐项比集合，拿不准就算用户的、保留并列为「你改过」；同一个电话（括号、空格、国家码不同）、只差大小写的邮箱、有没有 https 或末尾斜杠的同一网址算相同，不重写也不列出。
After the pack is in the page it is asked again (`recheck`: before the resume goes in and before a field; an answer counts for 300 ms from the moment its question went out, so not every field asks (the rule for a slow app is below); the shared waits and writes in `fill.js` also look at the stop flag and ask on the same rhythm, so a stop is not missed by a place box waiting for suggestions); anything but ok stops the page at once and drops the pack from memory; nothing already in the form is cleared, and the panel says so. A pack's question may carry an optional `hint` field (a string, the web app's hint code; the extension reads `someone_else` and `legal` only, and ignores any other value or none). `hint: "someone_else"` means the app could not tell the question is about the person: the panel then says what the web page says ("Not sure this asks about you, so please fill it in yourself."). `hint: "legal"` makes the panel say what the web page says ("A legal question your profile does not settle: answer it yourself, truthfully."). A box the person changed (after the fill with a real key press or click, or during a pause, even one filled before the pause) is no longer the extension's: our mark and word are taken off, it is not counted as filled, and the panel lists it under "Changed by you: N" as "You changed this: <what the form holds now>". The permission question is sent early while the page works (about every 300 ms minus the app's answer time, up to three on their way), so a slow app does not slow the fill, An answer used before a write counts for 300 ms from the moment its question went out; when the app is slower than that it counts for the app's own answer time plus 100 ms (2 s at most), a direct question is asked whenever none counts (its answer is taken, so the page always goes on), no more than three questions are on their way at once, and a question with no answer for 4 s is a pause with Retry. Every pause (the recheck before a field, the confirm on arriving at a step) goes through one pause/resume pair in Workday, where what each box held is noted once and what the person changed is theirs after Retry; a Workday radio, list or button list that already holds a value is never overwritten. Whether the person changed a box is decided by comparing values, not by where an event landed (a dropdown's list sits outside the question's box): after a real key press or click anywhere on the page, every box the extension wrote is read again, and one that now holds a really different value (case, spaces, brackets and hyphens do not count; a phone number is compared by its digits) is the person's. This covers a box changed while the extension was still filling, after it finished, and during a pause (also one not yet filled). The panel is in one state (filling, paused, stopped, done) and every redraw looks at it: while paused the Retry button and the "only partly filled" sentence stay. A box the person changed shows only "You changed this" (no AI tag). A "changed by you" row follows the person's later changes (read again about 300 ms after the last one; a lone checkbox says ticked / not ticked), and a question's node the page replaced is found again by the question's id (Workday: its label). If a place box is stopped while it waits for suggestions, the half word the extension typed is cleared (only when the box still holds exactly that; what the person typed stays): Panel groups (the same in all four systems): "Answered for you, check before you submit: N" / "From your profile, please check" counts only what the extension chose itself (yellow); an answer already on the form that differs from the profile (a legal question, with no action of the person) is a group of its own, "Already on the form, please check: N" (yellow, never red), each row reading "On the form: Not sure · Your profile: Yes" (only "On the form: ..." when the profile has no answer for the question); an answer already on the form that is exactly the profile's is listed like one the extension filled, in the "please check" group (Workday marks it now too). While the person types the panel says "You are typing, so the extension waits. It goes on a few seconds after you stop, or when you click elsewhere." A legal question's row wraps and shows the whole question (at least 60 characters; hover shows all). Legal rows in every group (also "left to you" and "for you to decide"; recognised by the `legal` / `f1_work` hint or by words like sponsor, authorized, visa in the question) wrap and show the whole question. The "already on the form" group has its own yellow "?" icon, not the "✓" of the chosen ones. The hint `f1_work` (passed through as it is by the web app) shows, in red, the web page's own sentence: "You are on F-1 and have not confirmed that your CPT or OPT is approved: please answer this one yourself. You can answer it on the profile page, or tell your AI."; an unknown hint is ignored like none. Workday: a voluntary question (Gender ...) the person answered themselves (before or after it was listed) is listed under "changed by you" and loses our mark, as in Greenhouse and Ashby. The "work without sponsorship" wording gets Yes only when the profile's `free` (a citizen or a green card; a boolean the web app puts in the pack, read as false when absent) is true and sponsor is not Yes, or authorized is Yes and sponsor is No; `free` with sponsor Yes (a contradicting profile) is left empty, never No; anything else is left empty; the No path is unchanged. "The same" for text: a phone number may differ in the country code only as +1 or with none written (+44 is not the same number); an e-mail by case only (a dot or hyphen is part of the name); a web address by scheme, "www." and the last slash only (a hyphen is part of it). One of two writes allowed after a stop, and it can only empty. The second: after the search box is emptied, the keys the person themselves just pressed are put back in the box they were typing in (only their own keys, never any profile content). "The same" also means: a search box is compared as a whole option (Female is not Male, Asian Indian is not Asian, Not a veteran is not Veteran), a multi-select by the set of its items, and when unsure it is the person's (kept, listed as "You changed this"); the same phone number (other brackets, spaces or country code), an e-mail differing only in case, and a web address with or without https or the last slash count as the same: not rewritten and not listed. The company name in a legal question is compared with the job's company by `sameCompany` (the same rule as `web/src/lib/form.ts`; a test compares the two on every pair of a list of names). A box the person answered before the fill reached it: what every box holds is noted the moment the pack arrives, and every real key press or click is kept with the question box it happened in (a click on a dropdown's list outside every box counts for the box acted in just before). Before a field is written, and before each of its steps (typing, choosing, the follow-up write), a box the person acted in that now holds something else than at the start is theirs: skipped, listed as "You changed this", not counted, no mark. A change the page made by itself (a resume read late, a reformat) has no action of the person in that box and is handled as before. The person's actions are kept from the moment the script loads (only which box was acted in, in memory, never stored or sent), so a pack that comes late is handled too: the person filled boxes by hand while the panel waited on Retry, opened the form first and came from the web page afterwards, or the permission was taken back and given again. When the pack comes, a box the person acted in that holds a value different from what the extension would put there is theirs ("You changed this"), not overwritten; a box the page filled by itself with no action of the person is handled as before. When the script was loaded after the person's action (the extension was just updated) no action is seen: a legal question that already holds a chosen answer other than ours is then left alone and listed as theirs too; other questions cannot be told from the page's own prefill and are handled as before. "Does the form already hold what the extension would put there?" is never a comparison of letters: for a choice the fill's own matching first works out which option the extension would choose (`plan` in `fill.js`) and that whole option is compared with the one selected now, so with the profile saying No, a form that holds Not sure, I do not know, Prefer not to say, Not applicable or None of the above is never turned into No; "No, I do not require sponsorship" counts as the same when it is the very option the extension would choose; Female is not Male; a text box is compared as a whole after case and punctuation are put aside (Alexander is not Alex); a phone number by its digits. A legal question that already holds another answer with no action of the person seen is kept, not called "You changed this", marked yellow and listed as "Already answered on the form, please check". A placeholder (Select, Please select, Choose, --, empty, a value 0 that is only a placeholder) is empty and is filled as usual. A search box the person typed half a word into and did not choose from is not cleared and nothing is chosen for them: it is listed with the red ones for them to finish. Workday does the same: a box that holds an answer the person acted in is kept and listed under "changed by you", while a saved answer the person never touched is left as it is and not listed. While the person is typing (real key presses, a paste, an input method's composition, with the cursor in a form box; typing counts as over about 1 s after the last event) the fill writes nothing more and the panel says "You are typing, so the extension waits." (the permission is still asked on the usual rhythm); writing a box never takes the cursor (with the cursor in another box a text box is written with no focus and no blur; afterwards the cursor and selection are put back in their box; a search box that has to hold the focus checks again for typing first). With nobody typing there is no extra wait. When the person has typed during the fill and their cursor is still in their box, a search box that needs the cursor (a combobox, a place box) is left to the end; when its turn comes and the cursor is still in their box it waits until they leave it or have stopped typing for 5 s; boxes that need no cursor are filled as usual. If real keys arrive while a search box holds the extension's own cursor (the person did not click into it): the search stops at once, what the extension typed and the keys that landed after it are taken out, the cursor goes back to their box, the keys are put back there (a text box or text area; when they cannot be, the panel says so in red), and the search box is tried again at the end (three times at most). With nobody typing the order and the time do not change. (Workday has no search boxes: its lists are buttons that take no cursor.) The browser's own events from one of our writes (a click on a radio makes a "trusted" input / change event) are never taken for the person's actions. After a pause (Retry) the fill goes on from where it stopped; a field the person changed during the pause (select, radio, checkbox, combobox, Yes / No buttons, text) is theirs and is not touched or counted.

The background asks the local app before every hand-over of a pack to a form page (first open, refresh, a Workday step, a batch form brought to the front (`confirm`)); once the form has its pack it is asked again while it fills, through `recheck` (above), on the rhythm described there, also while a box waits for its options. No new permission is needed (127.0.0.1 and localhost are already allowed).

包里每道题可带 `check: "legal" | "voluntary" | "ai"`：`ai` = AI 选的或写的（选择题标签「AI 代选的，请核对」，文字题和长文题「AI 写的，请核对」），同样黄色双线；黄色组标题为「替你答好的 N 项」，顺序 legal、ai、voluntary；只有 `ai` 时不显示「答案不对」那行。题下的说明文字（description）出现就不填法律题，只有 "Select one" 之类无害的除外。包里可带 `company`、`country`（岗位国家，`US` 时「this location」类担保题按标准题答，没有就留空）、`profile_url`（只有本机网址才会变成链接）。
A pack's question may carry `check: "legal" | "voluntary" | "ai"` (`ai`: chosen or written by the AI; yellow like the others, with "Chosen by your AI" or, for text, "Written by your AI"). Any note under a legal question leaves it empty except harmless ones such as "Select one". The pack may carry `company`, `country` (a job in `US` makes "this location" sponsorship questions standard ones; without it they stay empty) and `profile_url` (only a local address becomes a link).

### Workday（测试版，默认开）/ Workday (beta, on by default)

默认打开。不想用，在 `chrome://extensions` → Open JobHunt → 详细信息 → 扩展程序选项里取消勾选（只有你关过才算关；没存过设置就是开）。Workday 填表目前只在我们仿造的页面上测过，所以叫测试版。网页交过某个 Workday 岗位后，不管开关开没开：登录/注册页写明"要你本人注册或登录，插件不会读你的密码"（不读也不写密码框）；表单页开关关着时写"这家的表请你自己填，答案在 Open JobHunt 的申请页上可以复制"，什么都不填。开关开着时，每一步出现时帮你填基础字段：My Information（姓名、邮箱、电话、地址第一行、城市、邮编），My Experience（简历文件、学校、学位），Application Questions 里的"是否有工作授权""是否需要担保"两题只在题目是最普通的问法、且你档案里有明确的"是/否"时才填并标黄；带 without / not / unless / any employer / 永久 / 无限制这类会让意思反过来的问法一律留空标红。自愿题、登录、选 Apply Manually、点 Next 和 Submit 都由你自己来；已经有内容的格子不覆盖。
Workday (beta, on by default; untick it in `chrome://extensions` → Open JobHunt → Details → Extension options to switch it off; only a stored "off" counts as off). It has been tested only on our made-up pages, hence beta. Whenever the app handed the job over, the panel says to sign up or in yourself on the sign-in page (the password box is never read or written), and with the switch off to fill the form yourself. With it on, each step is filled as it opens; the two legal questions only in their plain wording, with the profile's own Yes or No, and marked yellow; any wording that can flip the meaning is left blank and red. The step's heading and the nearest smaller heading above a question must be plain titles; the real Workday markup for headings was not checked.

### 测试时 / When testing

用真实公司的表测试时只用虚构资料，拦掉发往招聘网站的提交和上传请求，永远不点提交。自动测试只用 `web/scripts/fixtures/extension/` 里的虚构页面。
Use fictional data, block the submit and upload requests, and never click Submit. The automated tests use only the made-up pages in `web/scripts/fixtures/extension/`.
