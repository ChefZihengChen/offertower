# 岗位抓取 / The job pipeline

在你自己电脑上抓真实岗位：读 6,700 多家公司在 Greenhouse、Ashby、Lever 上的公开招聘页，留下对在美留学生和应届生有用的岗位（美国或远程、不是资深岗、需要学位），读每份 JD，标出雇主过去的 H-1B 担保记录，写成网页能导入的文件。

Reads the public job boards of 6,700+ companies (Greenhouse, Ashby, Lever) on your own computer, keeps the jobs that
can matter to an international student or new graduate in the US, reads each JD, marks the employer's H-1B record,
and writes the files the web app imports.

只用 Python 自带的库，不用装任何东西（需要 Python 3.9 或更新）。Python's standard library only (3.9+).

## 用法 / Usage

```bash
python3 pipeline/run.py --limit 100
```

先试 100 个招聘页，一两分钟。Try 100 boards first.

```bash
python3 pipeline/run.py
```

全部招聘页。第一次要读很多（见下面"第一次要多久"）；中途停了再跑一次会接着读。之后每天再跑，没变的招聘页会直接跳过，快很多。
Every board. A stopped run carries on; later runs skip boards that have not changed.

把结果装进网页（网页要开着）/ Load the result into the app (it must be running):

```bash
node oj.mjs jobs import pipeline/out/jobs.v1.jsonl.gz
```

也可以直接跟你的 AI 说"刷新岗位"，它会跑这两步。Or tell your AI "refresh jobs".

## 花钱吗 / Does it cost anything

默认**不花钱**：JD 用规则读（`rough.py`），不调用任何 AI。By default nothing is spent: rules read the JDs.

想让 AI 读得更准（职能、年限、学历、担保说法都更准），可以加 `--ai`，用你自己 `.env.local` 里的 `ANTHROPIC_API_KEY`：

```bash
python3 pipeline/run.py --ai --estimate
```

只算要读多少个岗位、大概花多少钱，不调用 AI，不写文件。Prints how many jobs and the cost; sends and writes nothing.

```bash
python3 pipeline/run.py --ai
```

先打印预估，等你输入 `y` 才开始。每次最多读 1,000 个（`--ai-max` 改），读过的岗位不会再付第二次钱。价格是写代码时的标价，可能变。
Asks before spending; at most 1,000 jobs a run; a job is paid for once. Prices may have changed.

AI 读过的岗位，签证相关的标签（写明不担保、限公民或安全许可、欢迎 OPT/CPT）还会跟规则读的结果对一遍：两边不一致时取更保守的那个，比如规则看到 "we do not sponsor" 而 AI 漏了，就算"不担保"。
For jobs the AI read, the sponsorship tags are checked against the rules: where they disagree, the one that promises
less wins (a "no" or citizens-only sentence either found stands; "sponsors" only when the AI read it).

## 重复的岗位 / Duplicate jobs

同一家公司、同一个职位名，算一个岗位。公司名只差写法（"Acme" 和 "Acme, Inc."，比如一个在 Greenhouse、一个在 Workday），而且地点有重合的，也合成一条。
Same company and title is one job; company names that differ only in form ("Acme", "Acme, Inc.") with a place in
common are merged too.

## 第一次要多久 / How long the first run takes

全部招聘页一共 6,752 个。2026-12 在一台家用网络的 Mac 上实测：

- 第一次全量：约 9 分钟，得到约 3.7 万个在招岗位；输出文件约 40 MB，缓存约 60 MB；运行时内存最高约 0.9 GB。
- 有几十个招聘页会读失败（超时或公司换了系统），不影响其他；下次运行会再试。
- 第二天再跑：没变的招聘页只回一个"没变"，快很多。

Measured in 2026-12 on a Mac on home internet: the first full run took about 9 minutes and gave about 37,000 open
jobs (output about 40 MB, cache about 60 MB, peak memory about 0.9 GB). A few dozen boards fail (timeouts, companies
that moved to another system); the next run tries them again.

## 文件 / Files

| 文件 | 作用 |
|---|---|
| `run.py` | 一次完整运行。The whole run. |
| `boards.py` | 读招聘页，缓存在 `pipeline/.work/boards/`。Reads the boards, with a cache. |
| `rough.py` | 用规则读 JD（免费）。Rules that read a JD. |
| `ai_parse.py` | 可选：用 Claude 读 JD（`--ai`）。Optional AI parse. |
| `sponsor.py` | H-1B 担保记录：公司名对到申报主体，判断状态。Sponsorship records and status. |
| `build.py` | 拼成 `shared/schema/jobs.v1.json` 格式的行。Rows in the v1 format. |
| `boards.json` | 招聘页名单（公司名、系统、地址代号）。想加公司就往里加一行（Workday、SmartRecruiters 的写法见上）。The board list; add a line to add a company. |
| `ref/employers.json.gz` | 美国移民局（USCIS）H-1B Employer Data Hub 的公开数据，FY2021–FY2023。Public USCIS data. |
| `ref/employer_matches.json`、`employer_aliases.json` | 招聘页上的公司名对应哪个申报主体。Which filer a board name is. |
| `test_fixtures/` | 测试用的虚构 Workday、SmartRecruiters 接口回答。Made-up API answers for the tests. |
| `out/` | 输出，网页导入它。不进 git。The output; not in git. |
| `.work/` | 缓存和中间文件。删掉就从头读。不进 git。Cache; delete it to start over. |

## Workday 和 SmartRecruiters / Workday and SmartRecruiters boards

很多大公司用 Workday 或 SmartRecruiters 发岗位。pipeline 也能读这两家的公开接口（就是公司招聘页自己用的那份 JSON），但 `boards.json` 里**默认一家都没放**：这两家的地址每家公司不一样，要你自己从公司招聘页的网址里抄出来，加进 `boards.json`。

Many large companies post on Workday or SmartRecruiters. The pipeline reads their public JSON (what the careers page
itself loads), but `boards.json` ships with none: each company's address differs, so you add the ones you want.

**Workday**：打开公司的招聘页，网址长这样 `https://acme.wd5.myworkdayjobs.com/AcmeCareers`（有时中间多一段 `/en-US`，不用管）。把 `acme`、`wd5`、`AcmeCareers` 三段用 `/` 连起来，就是这家的代号：

```json
{"name": "Acme", "ats": "workday", "slug": "acme/wd5/AcmeCareers"}
```

**SmartRecruiters**：招聘页网址是 `https://jobs.smartrecruiters.com/AcmeInc`（或 `careers.smartrecruiters.com/AcmeInc`），最后那段就是代号，大小写照抄：

```json
{"name": "Acme", "ats": "smartrecruiters", "slug": "AcmeInc"}
```

`name` 写你想在网页上看到的公司名（担保记录也按它去对）。加完可以只读这一家试试：`python3 pipeline/run.py --boards workday:acme/wd5/AcmeCareers`。

The slug is `tenant/wdN/site` for Workday (from `https://tenant.wdN.myworkdayjobs.com/site`) and the company id for
SmartRecruiters (from `https://jobs.smartrecruiters.com/<id>`). Try one with `--boards`.

跟另外三家不一样的地方 / How they differ from the other three:

- 这两家的岗位列表里没有 JD 全文，要一个岗位一个岗位地读。所以只读可能有用的岗位（不是资深岗、地点可能在美国），读过的存进缓存，第二天不再读；每家每次最多读 400 个新岗位，剩下的下次接着读。
- 每家系统的请求之间至少隔 0.5 秒（`boards.py` 里的 `THROTTLE`），一家大公司第一次可能要几分钟。
- 没有"没变"的快速回答，所以每天都会把列表重读一遍（只读列表，不重读 JD）。
- Lists carry no JD text, so texts are read one by one, only for postings that may matter, once (cached), at most
  400 new ones per board per run, with at least 0.5 s between requests to the same system.
- 浏览器插件不填 SmartRecruiters 的申请表；Workday 有一个默认关闭的实验功能（见 `extension/README.md`）。这两家的岗位在网页上照样能看、能定制简历。The extension does not fill SmartRecruiters forms; Workday filling is experimental and off by default.

## 担保记录从哪来 / Where the sponsorship records come from

`ref/employers.json.gz` 是美国移民局公开的 H-1B Employer Data Hub（每财年一份 CSV）整理出来的。要换成新年份：

1. 从 uscis.gov 的 H-1B Employer Data Hub 下载各财年的 CSV，放进 `pipeline/.work/uscis/`，文件名以 `h1b_datahubexport-` 开头。
2. 可选：美国劳工部（DOL OFLC）的 LCA 公开数据，`.csv` 放进 `pipeline/.work/lca/`（`.xlsx` 需要另装 openpyxl）。
3. `python3 pipeline/sponsor.py` 生成，`python3 pipeline/sponsor.py --ref` 复制到 `ref/`。

"没有记录"不等于不担保：公司可能用别的名字申报。No record does not mean no sponsorship: the company may file under another name.

## 测试 / Tests

```bash
python3 pipeline/test_run.py && python3 pipeline/test_build.py
```

不联网、不花钱，用的全是虚构公司。No network, no cost, fictional companies only.

## 规矩 / Ground rules

- 只读公开的招聘接口，同时最多 12 个请求；Workday、SmartRecruiters 每家系统的请求至少隔 0.5 秒；不登录、不提交任何东西。Public read APIs only, at most 12 at a time; Workday and SmartRecruiters requests spaced 0.5 s apart.
- 不碰网页的数据库：只写文件，由网页导入。It never opens the app's database: it writes files the app imports.
- 一个岗位从文件里消失，不会被删：标成"已关闭"，保留 14 天，你已经在准备的申请不会断。A job that left is marked closed and kept 14 days.
