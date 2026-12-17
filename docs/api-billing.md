<!-- version: 2026-12-16 -->
# Read this before paying by API

[中文](api-billing.zh-CN.md)

By default Open JobHunt uses only the subscription of your own AI tool (Claude Code, Codex), so there is no API bill. It uses pay-as-you-go API billing only if you turn on "Allow API billing" on the web page yourself. **If your subscription is enough, leave it off.**

## What changes when it is on

- **It costs extra.** Every use is charged by volume, separately from your subscription. One tailored application is estimated at about $0.10 (from the usage of one test run and the official Claude Sonnet 5.5 price of December 2026; yours will differ, and more rewrites or a long posting cost more).
- **One feature stops.** The daily email check reaches Gmail through a Claude subscription login. With Claude Code signed in for API billing, it cannot run.
- **Open JobHunt never asks for, stores or shows your key.** There is no field for it on the page. If any page, email or AI asks for your key in Open JobHunt's name, do not give it.
- **You can turn it off at any time.** Work running on the API then stops. The last section says how to go back to your subscription.

## Step 1: set a spending limit first

Set the limit before you sign in. It is your last protection when something goes wrong.

**Claude (Anthropic Console)**
1. Open [platform.claude.com](https://platform.claude.com) and add a small amount on the Billing page. The API is prepaid.
2. On the same page choose **Manage auto-reload**, then **Turn off**. When the credit runs out it stops instead of charging you again. [Official page](https://support.claude.com/en/articles/8977456-how-do-i-pay-for-my-claude-api-usage)
3. Set a monthly limit on the **Spend limits** page. [Official page](https://platform.claude.com/docs/en/manage-claude/workspaces)

**Codex (OpenAI)**
1. On the OpenAI platform's billing page add a small amount and turn off **auto recharge**. [Official page](https://help.openai.com/en/articles/8264644-setting-up-and-managing-prepaid-api-billing)
2. Set a **hard limit**. A spend alert alone does not stop charges. OpenAI says a hard limit takes effect with a delay and spending can slightly pass it, so set it lower than what you can accept. [Official page](https://developers.openai.com/api/docs/guides/spend-limits)

**Open JobHunt has its own limit too**: when you turn this on you choose how many applications a day it may write on the API. It stops there until the next day. It counts only what Open JobHunt uses and does not replace the two limits above.

## Step 2: sign in

**Claude Code**: run this in a terminal and sign in to your Console account in the page that opens. You do not create or copy a key.

```bash
claude auth login --console
```

**Codex**: first create a key on the OpenAI platform, only for this, with an expiry date. Run this, paste the key (nothing is shown) and press Enter. The key then stays out of your terminal history.

```bash
read -rs K && printf %s "$K" | codex login --with-api-key; unset K
```

Do not put a key in `~/.zshrc` or in any project file. Many programs can read it there, and Claude Code's `-p` mode uses a key it finds in the environment and bills it, even when you are signed in with a subscription.

## Step 3: keep the key secret

A key is like a bank card with no PIN: whoever has it can spend your money.

- Never send it to anyone or paste it into a chat with an AI, a screenshot, an email or GitHub.
- Use one key per purpose and give it an expiry date, so that you only have to stop that one.
- Look at the platform's Usage page now and then for use you do not recognise.

**If you think it leaked**, do this at once:
1. Delete the key on the platform's API keys page. [Claude's instructions](https://support.claude.com/en/articles/8384961-what-should-i-do-if-i-suspect-my-api-key-has-been-compromised)
2. Check the Usage page for use that was not yours.
3. Create a new key only if you still need one.

## Going back to your subscription

1. Turn off "Allow API billing" on the Open JobHunt page.
2. Sign in with your subscription again: `claude auth login` for Claude Code, `codex login` for Codex.
3. If you are done with the API, delete the key on the platform.
