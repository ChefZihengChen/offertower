---
name: oj-refresh
description: 刷新 Open JobHunt 的岗位库：在这台电脑上从公开招聘看板抓最新岗位，再导进网页。用户说"刷新岗位"、"更新岗位"、"抓新岗位"、"没有真实岗位"时使用。Refresh the job library on this computer and load it into the app.
---

# 刷新岗位

岗位是这台电脑自己从 Greenhouse、Lever、Ashby 的公开看板抓的（`pipeline/run.py`），抓完写成 `pipeline/out/jobs.v1.jsonl.gz`，再由 `node oj.mjs jobs import` 导进网页。不需要任何账号或 Key。

## 铁律

- 只运行下面步骤里的命令；不改 `web/`、`db/`、`shared/`、`oj.mjs`、`pipeline/`、`extension/`，不碰 `web/.devdata/`。

## 步骤

1. `node oj.mjs doctor --json`。`web_not_running` 时请用户先运行 `npm run dev`，并保持开着。
   - 网页开着时会自己在后台每天刷新岗位。先看一眼：`curl -s <doctor 返回的 url>/api/refresh/status`（例如 `http://127.0.0.1:3000/api/refresh/status`），看 `running` 和 `lastSuccessAt`。`running` 是 true，或 `lastSuccessAt` 在 20 小时内，就告诉用户"网页刚刷新过 / 正在刷新，不用手动刷新"，到此为止。
2. 抓岗位：`python3 pipeline/run.py`。
   - 退出码 3：另一次刷新正在进行（网页的后台刷新，或另一个窗口）。告诉用户稍后再看，**不要重试**。
   - 第一次全量大约十分钟（看网速），先告诉用户；想先试试就用 `python3 pipeline/run.py --limit 300`（只读前 300 个看板，几分钟）。
   - 中途停了可以直接再跑一遍：20 小时内读过的看板会跳过。
   - 没有 `python3`：Windows 上先试 `py pipeline/run.py`（或 `python pipeline/run.py`）；都没有就请用户装 Python 3（python.org），不要换别的方法抓。
   - 输出 `boards read 0/...`、退出码 1：一个招聘页都没读到，是这台电脑或你的沙箱连不上外网，不是公司都挂了。**不要导入**。在 Codex 里请用户允许这条命令联网（在沙箱外运行），或请用户自己在终端里运行这一条，跑完告诉你；然后再做第 3 步。
   - 第一次运行时你的工具可能问用户是否允许这条命令（它要上网读招聘页），请用户选允许。
3. 导入：`node oj.mjs jobs import`。它会打印新增和更新了多少个岗位；第一次导入真实岗位时，虚构的样例岗位会被清掉（用户收藏了的样例留着）。
   - 退出码 2、`no_file`：第 2 步没跑完，先跑完再导。
4. 告诉用户：新增了多少个岗位，打开返回的网址（`doctor` 的 `url` 加 `/library`）看岗位库，新岗位会按匹配度排进去；以后想更新就说"刷新岗位"，一天一次就够。
