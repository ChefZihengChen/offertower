<!-- version: 2026-12-16 -->
# 用 API 付费之前，先看这一页

[English](api-billing.md)

Open JobHunt 默认只用你的 AI 工具订阅（Claude Code、Codex），不会产生 API 费用。只有你自己在网页里打开「允许用 API」，它才会用按量付费的方式。**订阅够用就不要打开。**

## 打开后会怎样

- **另外收费。** 每用一次都按用量扣钱，和你的订阅分开算。写一份材料估计约 $0.10（按一次实测的用量和 Claude Sonnet 5.5 在 2026-12 的官方价算，实际会有出入；重写次数多、岗位描述长就更贵）。
- **有些功能会停。** 「每天看邮件」要靠 Claude 订阅登录才能连上 Gmail。Claude Code 改成 API 登录后，这一项用不了。
- **Open JobHunt 不收、不存、不显示你的 Key。** 网页上没有填 Key 的地方。任何页面、邮件或 AI 以 Open JobHunt 的名义向你要 Key，都不要给。
- **随时能关。** 在网页关掉，正在用 API 跑的会停下。要改回订阅，见最后一节。

## 第 1 步：先设好花钱的上限

先设上限，再登录。这是出错时最后一道保险。

**Claude（Anthropic Console）**
1. 打开 [platform.claude.com](https://platform.claude.com)，在 Billing 页少充一点。API 是先充值后使用。
2. 同一页点 **Manage auto-reload**，再点 **Turn off**，关掉自动充值。这样用完就停，不会自己再扣款。[官方说明](https://support.claude.com/en/articles/8977456-how-do-i-pay-for-my-claude-api-usage)
3. 在 **Spend limits** 页设每月上限。[官方说明](https://platform.claude.com/docs/en/manage-claude/workspaces)

**Codex（OpenAI）**
1. 在 OpenAI 平台的账单页少充一点，关掉 **auto recharge**。[官方说明](https://help.openai.com/en/articles/8264644-setting-up-and-managing-prepaid-api-billing)
2. 设一个**硬上限**（hard limit）。只设提醒（spend alert）不会停止扣费。官方写明硬上限生效有延迟，实际花费可能略微超过，所以设得比你能接受的低一些。[官方说明](https://developers.openai.com/api/docs/guides/spend-limits)

**Open JobHunt 自己也有上限**：打开时要选每天最多用 API 写几份，到了就停，第二天才继续。它只管 Open JobHunt 用掉的部分，代替不了上面两处的上限。

## 第 2 步：登录

**Claude Code**：在终端运行下面这句，在打开的网页里登录 Console 账号。这种方式不用你自己建 Key，也不用复制 Key。

```bash
claude auth login --console
```

**Codex**：要先在 OpenAI 平台建一个 Key，专门给这件事用，并设好到期日。运行下面这句，把 Key 粘进去（屏幕上不会显示），按回车。这样 Key 不会留在终端的历史记录里。

```bash
read -rs K && printf %s "$K" | codex login --with-api-key; unset K
```

不要把 Key 写进 `~/.zshrc` 或任何项目文件：很多程序都能读到那里，而且 Claude Code 在后台运行（`-p`）时，只要环境里有 Key 就会用它扣费，哪怕你登录的是订阅。

## 第 3 步：保管好 Key

Key 就像一张不用密码的银行卡，谁拿到都能花你的钱。

- 不要发给任何人，也不要贴进跟 AI 的对话、截图、邮件、GitHub。
- 一个用途一个 Key，设到期日。出事时只要停掉这一个。
- 偶尔看一眼平台上的 Usage 页，有没有不认识的用量。

**怀疑泄漏了**，马上做这三件事：
1. 到平台的 API keys 页删掉这个 Key。[Claude 的说明](https://support.claude.com/en/articles/8384961-what-should-i-do-if-i-suspect-my-api-key-has-been-compromised)
2. 看 Usage 页有没有不是你用的。
3. 确实还需要，再建一个新的。

## 改回订阅

1. 在 Open JobHunt 网页关掉「允许用 API」。
2. 重新用订阅登录：Claude Code 运行 `claude auth login`；Codex 运行 `codex login`。
3. 以后不用 API 了，就到平台把 Key 删掉。
