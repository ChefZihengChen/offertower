---
name: oj-today
description: 看 Open JobHunt 今天推荐的岗位、帮用户挑、把要定制的岗位交给 oj-tailor。用户说"今天的岗位"、"有什么新岗位"、"帮我挑岗位"时使用。Today's matched jobs: help the user pick, then tailor.
---

# 今天的岗位

岗位的挑选和排序在网页里做（按用户档案匹配，每天一批）。你的活是帮用户看懂、做决定，再把要投的岗位定制好。

## 铁律

只通过 `node oj.mjs ...` 读写；不改 `web/`、`db/`、`shared/`、`oj.mjs`、`pipeline/`、`extension/`，不碰 `web/.devdata/`。

## 步骤

1. `node oj.mjs doctor --json`。
   - `web_not_running`：请用户运行 `npm run dev`。
   - 档案没建好（没有事实或 `missing` 不为空）：先按 `oj-start` 做。
2. 网页里还只有虚构的样例岗位、或者用户想要新岗位时，先按 `oj-refresh` 刷新岗位。请用户打开网页的"今天的岗位"（`node oj.mjs doctor` 返回的 `url` 加 `/today`），滑一遍或看列表，把想投的点"想投"。没建档时那里显示的是虚构的样例岗位。
3. 用户拿不准时帮他判断：他贴岗位名或链接给你，你对照他的事实说哪几条要求对得上、哪几条是缺口、担保情况页面上怎么写的。只讲事实，不替他做决定。签证问题不给法律意见。
4. 想投的岗位要定制简历时，请他在岗位页上点"交给你的 AI"，把页面上那句话发给你，然后按 `oj-tailor` 做。也可以直接 `node oj.mjs tasks --json` 看有哪些待办。
5. 收尾告诉用户：做好了几份、在哪看（每份交上去时返回的 `open` 网址）；提交申请由他自己在公司网站上完成。
