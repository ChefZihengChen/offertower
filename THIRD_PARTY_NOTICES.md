# Third-party notices / 第三方说明

OfferTower's own code is under the [GNU AGPL, version 3 only](LICENSE). This file lists the data and software from others that
the project uses, and the terms they come under.

OfferTower 自己的代码用 [GNU AGPL 第 3 版](LICENSE)（AGPL-3.0-only）。这里列出项目用到的别人的数据和软件，以及它们各自的条款。

## Data in this repository / 仓库里带的数据

| File | Source | Terms |
| --- | --- | --- |
| `pipeline/ref/employers.json.gz` | U.S. Citizenship and Immigration Services (USCIS), H-1B Employer Data Hub, FY2021–FY2023 | U.S. government work, public domain |
| `shared/us-cities.json` | U.S. Census Bureau, city and town population estimates 2020–2024 | U.S. government work, public domain |
| `pipeline/boards.json`, `pipeline/extra_sources.json`, `pipeline/ref/employer_matches.json`, `pipeline/employer_aliases.json` | Lists of company names and their public job-board addresses, put together by this project | AGPL-3.0-only, like the rest of the code |
| `shared/sample/` | Fictional sample jobs and employers made up for this project (every link points to `example.com`) | AGPL-3.0-only |

Company names belong to their owners and are used only to say whose public job listings the app reads.

公司名归各自的所有者，这里只用来说明读的是哪家公司公开的招聘信息。

## Data downloaded on your computer / 在你电脑上下载的数据

- **Job postings from public job boards** (Greenhouse, Lever, Ashby, SmartRecruiters, Workday). Your computer reads
  them when you ask for a refresh. The postings are written by the employers; nothing is republished by this project.
  岗位来自各公司公开的招聘看板，是你让它刷新时由你的电脑读的。岗位文字由雇主写，本项目不另外发布。
- **Stapply's public job data** (`storage.stapply.ai`), for big companies the app cannot read itself; on by default, and
  you can turn it off. Stapply dedicates its free daily snapshot to the public domain under
  [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/); the postings themselves are written by the employers
  that published them. Attribution is not required, and we give it gladly: thank you, [Stapply](https://stapply.ai).
  The app downloads the parts of the data it needs, keeps only the jobs of the companies in
  `pipeline/extra_sources.json`, on your computer, and does not republish them. See the "Data sources" section of the README for how Stapply collects its data.
  Stapply 的公开岗位数据，用来补我们自己读不到的大公司；默认开，可以关。Stapply 把免费的每日数据以
  CC0 1.0 放进公有领域，岗位文字归发布它的雇主。CC0 不要求署名，我们仍然写明来源并致谢。网页下载需要的那几份数据，只留下
  `pipeline/extra_sources.json` 里那些公司的岗位，只放在你的电脑上，不另外发布。Stapply 怎么采集，见 README 的"数据来源"。

## Software installed by npm / npm 装的软件

`npm install` downloads the packages in `web/package.json` (and their own dependencies) from the npm registry; they are
not copied into this repository. Each keeps its own licence, which you can read in `web/node_modules/<name>/`. At the
time of this release almost all of them are under MIT, Apache-2.0, ISC or BSD licences. Three to know about:

- `sharp` (image processing, pulled in by Next.js) uses the libvips library under LGPL-3.0-or-later, as a separate
  prebuilt package.
- `caniuse-lite` (browser support data, used by the build tools) is under CC-BY-4.0.
- `lightningcss` and `axe-core` (used only while building and checking the code) are under MPL-2.0.

`npm install` 从 npm 下载 `web/package.json` 里的包（和它们依赖的包），这些包不在本仓库里，各自保留自己的许可证，
可以在 `web/node_modules/<包名>/` 里看。发布时几乎全是 MIT、Apache-2.0、ISC 或 BSD 许可；需要留意的三处：`sharp`
（Next.js 带进来的图片处理）用 LGPL-3.0-or-later 的 libvips，作为单独的预编译包；`caniuse-lite`（构建工具用的浏览器支持数据）
是 CC-BY-4.0；`lightningcss` 和 `axe-core`（只在构建和检查代码时用）是 MPL-2.0。

## Names / 名称

Greenhouse, Lever, Ashby, SmartRecruiters, Workday, Stapply, Claude, Claude Code, Codex, ChatGPT and Antigravity are
names of their owners. OfferTower is not affiliated with, endorsed by or sponsored by any of them.

以上名称归各自的所有者。OfferTower 和它们都没有关系，也没有得到它们的认可或赞助。
