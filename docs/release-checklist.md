# 公开前清单（维护者用）

仓库从私有改成公开之前，按顺序做下面的事。这份清单只列步骤，每一步由维护者自己确认后再做。仓库一旦公开，提交历史、
分支和 PR 里的内容都可能被别人复制，删不回来。

## 1. 合并 PR

1. 确认要发布的 PR 都通过了 CI，并且自己看过一遍。
2. 在自己电脑上用 `tools/merge-prs.sh` 按顺序匿名合并（顺序以整合预演 PR #7 为准），**不要用 GitHub 网页上的 Merge 按钮**（网页合并会把你的
   GitHub 账号记成提交作者）。#3 放在最前面，因为脚本依赖它加的 npm 命令。先不加 `--push` 试一遍：

   ```bash
   tools/merge-prs.sh 3 5 4 2 6 8 9 10 1
   ```

3. 全部检查通过后，再加 `--push` 跑一次，把 `main` 推上去。
4. 用 `--squash` 合并的 PR，GitHub 不会自动标成已合并，要手动关掉。
5. 合并后再看一遍 `CHANGELOG.md`，把 `0.1.0 - Unreleased` 改成发布日期。

## 2. 换成不带真名的账号或组织

1. 新建一个不带真名的 GitHub 账号或组织（用户名、显示名、头像、简介、邮箱都不能指向你本人）。
2. 在 Settings → General → Danger Zone → Transfer ownership 把仓库转过去。转之前确认新账号没有同名仓库。
3. 转完后检查：仓库页面、Contributors、PR 和 issue 的作者、Actions 记录里有没有出现原账号。PR 和评论的作者会显示
   原账号，需要的话把这些 PR 关掉或删掉后再公开。
4. 更新本地仓库的远程地址：`git remote set-url origin <新地址>`。
5. 文件里不要写仓库地址（README 用的是"在 Code 按钮里复制"）；隐私扫描会拦住写进去的仓库地址。

## 3. 收起给开发者用的页面

1. 把导航栏里的"测试"（`/dev/tools`）对普通用户隐藏，它的按钮会改用户自己的数据。
2. 改完跑 `npm test`，确认测试工具页本身还能在需要时用。

## 4. 打开 GitHub 的安全设置

1. Settings → Code security → 打开 **Private vulnerability reporting**。`SECURITY.md` 和行为准则都让大家用
   Security → Report a vulnerability 私下报告，这个开关不开，报告入口就不存在。
2. 顺手打开 Dependabot alerts 和 secret scanning（公开仓库免费）。
3. Settings → Secrets and variables → Actions 新建 `OJ_PRIVACY_PATTERNS`：每行一个正则，写你的真名（中英文、拼音）、
   常用用户名、学校、邮箱前缀等。CI 的隐私扫描用它，命中时只报文件和行号，不打印内容。本地同样的内容放在
   `.privacy-patterns.local`（不进 Git）。

## 5. 清理分支

1. 删掉已经合并或不再需要的 `claude/*` 分支和 `web-import`，只留 `main`。删之前确认每个分支的内容都已经在 `main`
   里，或者确定不要了。
2. 特别是 `claude/integration-preview`（只是预演）和 `claude/project-thread-8jb9pl-batch2`（已经过时）。
3. 本地备份分支里有带真名的原始提交，**永远不要推上去**。

## 6. 最后一次全量隐私扫描

在一份全新克隆的 `main` 上做：

1. `npm run privacy`（带上你的 `.privacy-patterns.local`）。
2. `gitleaks detect --redact`，扫全部历史。
3. 看一遍提交作者：`git log --all --format='%an <%ae> / %cn <%ce>' | sort -u`，应该只有
   `open-jobhunt <open-jobhunt@users.noreply.github.com>`（以及 Dependabot、GitHub Actions 这类机器人）。
4. 看一遍 `docs/images/` 里的截图：只能有虚构的人和样例岗位。
5. 确认没有被跟踪的 `.devdata/`、`.env*`、`.oj/`、PDF、Word 文件：`git ls-files | grep -E 'devdata|\.env|\.oj/|\.pdf$|\.docx?$'`
   应该没有输出（`.env.local.example` 除外）。

## 7. 三家 AI 回归

在一份全新克隆上，按 README 一步一步走，Claude Code、Codex、Antigravity 各走一遍：

1. `npm install`、`npm run dev`，打开网页能看到样例岗位。
2. `node oj.mjs doctor` 显示 `"web": "running"`。
3. 用虚构的旧简历说"开始"，得到检查通过的底稿简历。
4. "想投"一个岗位 → "要投的" → "交给你的 AI" → 把那句话给 AI，得到定制简历和申请表答案；中间故意让它编一个数字，
   确认会被退回。
5. "刷新岗位"能抓到真实岗位并导入（Codex 要允许联网）。
6. 插件在 Greenhouse、Ashby、Lever 各填一张真实的表，不点提交。
7. 中英文界面各看一遍。

## 8. 公开

1. Settings → General → Danger Zone → Change visibility → Public。
2. 公开后用没登录的浏览器打开仓库，看一遍 README、截图、Security 页面的报告入口。
3. 打一个 `v0.1.0` 的 tag 和 Release，正文用 `CHANGELOG.md` 里 0.1.0 那一节。
