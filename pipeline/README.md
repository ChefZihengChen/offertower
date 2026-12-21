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

### 网页开着时会自动刷新 / The web app refreshes by itself

网页开着时，会每天在后台自动跑一次 `run.py` 再导入，不用你动手。不想要就用 `OJ_AUTO_REFRESH=0 npm run dev` 启动（之后仍可手动跑上面两步）。
While the web app is open it runs `run.py` in the background once a day and imports the result. To turn that off, start
it with `OJ_AUTO_REFRESH=0 npm run dev` (you can still run the two steps above by hand).

### 退出码 / Exit codes

网页和 AI 按这些数字显示说明。The web app and your AI show a message for each:

| 码 | 意思 |
|---|---|
| 0 | 成功。Done. |
| 1 | 一个招聘页都没读到（多半没联网），什么都没写。Not one board could be read (no internet); nothing written. |
| 2 | 参数有问题，或者没有要读的招聘页。Bad arguments, or no boards to read. |
| 3 | 另一次刷新正在进行（`pipeline/.work/run.lock`），这次什么都没做，不用重试。Another refresh is running; nothing was done, do not retry now. |

锁文件记着进程号和开始时间；那个进程已经不在，或者锁超过 3 小时，就当作过期，新的一次会接管。
The lock file holds a process id and a start time; if that process is gone, or the lock is over 3 hours old, it is
stale and the next run takes it over.

### 找更多公司的招聘页 / Finding more boards

`boards.json` 里没有的大雇主（H-1B 申报多的公司），可以让 `find_boards.py` 去猜它们的招聘页地址并验证：
For the big H-1B filers that `boards.json` does not cover yet, `find_boards.py` guesses their board addresses and checks them:

```bash
python3 pipeline/find_boards.py --dry         # 只看要问多少个地址，不发请求 / count the requests, ask nobody
python3 pipeline/find_boards.py --top 100     # 只找最大的 100 家（默认 500）/ only the top 100 (default 500)
python3 pipeline/find_boards.py               # 找，结果写到 pipeline/.work/find_boards/
python3 pipeline/find_boards.py --apply       # 同上，并把"确定"的加进 boards.json
```

先不加 `--apply`，看 `pipeline/.work/find_boards/found.json`（确定的）和 `review.json`（要你看一眼的：名字相近、名字太常见，或 Lever、Ashby 这种没有公司名、只在岗位正文里看到公司名的），觉得没问题再加 `--apply`。只有 `--apply` 会改 `boards.json`。已经问过的有缓存，再跑很快。
Run it without `--apply` first and read `found.json` (sure finds) and `review.json` (look at these yourself: a related or
common name, or Lever and Ashby, which give no company name and are matched only by the name in job texts); then add
`--apply`. Only `--apply` changes `boards.json`. Answers are cached, so a rerun is quick.

## 大公司的公开数据（默认开启，可以关）/ Public data for big companies (on by default, you can turn this off)

有些公司我们自己读不到：42 家 Workday 公司的招聘页前面有机器人验证，Amazon、Google、Apple、Meta、Tesla、TikTok 用自己的官网，没有公开的招聘接口。网页用 [Stapply](https://stapply.ai) 整理并公开的岗位数据把这些公司加进来（公司名单在 `extra_sources.json`）。

Some companies cannot be read by this program: 42 Workday companies sit behind a bot check, and Amazon, Google, Apple, Meta,
Tesla and TikTok run their own sites with no public job API. The app adds them from the public job data Stapply collects
and publishes (the list is `extra_sources.json`).

- **数据来源 / Source**：Stapply 公开的岗位数据（`storage.stapply.ai`），不是我们采集的。每个来自这里的岗位在网页里标着"来自 Stapply 公开数据"和数据日期，投之前请先打开官网确认岗位还在。Every job from it is marked as Stapply data with its date in the app; open the company's own site to check the job is still there before you apply.
- **它的采集方式 / How Stapply collects**：Stapply 对 Workday、Meta、Tesla 用了模拟浏览器的工具来绕过网站的机器人验证。**我们自己的程序不这样做**：我们只下载 Stapply 已经公开的文件，我们读招聘页时遇到机器人验证就跳过、不绕过（见上面的 Workday 一节）。Stapply uses browser-simulating tools on Workday, Meta and Tesla to get past those sites' bot checks. This program does not: it only downloads the files Stapply already published, and when it reads a job board itself and meets a bot check it skips the board.
- **默认开启 / On by default**：每天第一次打开"岗位库"、有新数据时，网页弹窗问你要不要下载，点「下载」才开始（勾了"以后自动更新"的，之后直接开始），可以当天停或长期关；没开网页时不会自己开始。只用命令行跑 `run.py` 不会下载。The first time the job library is opened each day, if there is new data, a pop-up asks, and the download starts when you press Download (or by itself once you chose automatic updates); it can be stopped for the day or turned off. No download starts while no page is open, and running `run.py` by hand downloads none of it.
- **怎么关 / How to turn it off**：在弹窗里点「以后都不下载」，或在「设置 › 大公司岗位」里关掉。关掉后来自这里的岗位会从岗位库移除（你标过想投、已投、不合适的保留），之后的刷新也不会再带回来。Press "Never download" in the pop-up, or switch it off under "Big-company jobs" in Settings; the jobs from it are removed (those you marked Want, Applied or Not a fit stay) and later refreshes do not bring them back.
- **我们不对外另发 / We do not republish it**：这份数据只在你的电脑上下载、筛选、使用；我们不把它或筛好的结果另外发给任何人。It is downloaded and used on your computer only; this project does not republish it or the filtered result.
- **怎么合进来 / How it is merged**：网页后台的读取程序（Node）把筛过的岗位写到 `pipeline/.work/extra/`（`jobs.jsonl.gz` 和 `meta.json`），处理这部分数据时，`run.py` 只读这两个文件，不会去 Stapply 下载。没有 `meta.json`（没开过）时，`run.py` 和以前完全一样。The app's Node reader leaves the filtered jobs in `pipeline/.work/extra/`; for this data, `run.py` only reads those two files and never downloads from Stapply. Without `meta.json` it behaves exactly as before.
  - 同公司同标题两边都有：以我们自己读到的为准（链接、JD、日期都用自己的，原来的 job_key 不变）。Same company and title on both sides: our own reading wins; the job_key cards point at stays.
  - 数据超过 3 天没更新、文件坏了、`extra_sources.json` 读不了：这次不收新岗位、也不关闭任何岗位，打印一句原因，退出码不变。Data older than 3 days, a damaged file or an unreadable list: nothing new is taken and nothing is closed; one line says why.
  - 数据是新的、某公司在数据里还有岗位、但某个岗位不见了：标为已关闭。某公司整家不在数据里：当作没读到，不关闭。One job gone from a company the data still covers is closed; a company missing from the data is treated as not read.
  - 外来数据不可信：只收 https 链接，且域名必须是 `extra_sources.json` 里该公司的域名（Workday 还要对上 site）；类型不对、太长、不是 JSON 的行跳过并计数（`last_run.json` 的 `extra.skipped`）；文字长度沿用现有上限；JD 里的话只当文字。Only https links on the company's own host; wrong types, over-long lines and non-JSON lines are skipped and counted; JD text is only text.
  - 公司名单、域名、`skip_title`（读取程序少下载 JD 用的粗筛，只挡 `common.title_ok` 也会挡的标题）都在 `extra_sources.json`，不写死在代码里。The company list, hosts and `skip_title` live in `extra_sources.json`.
- 手动运行 `python3 pipeline/run.py` 时同样如此：开关开着但没有新数据不会误关岗位；开关关着（`meta.json` 里 `"on": false`）不会带回来。Running `run.py` by hand follows the same rules.

## 花钱吗 / Does it cost anything

不花钱，也不需要任何 Key：JD 全部用规则读（`rough.py`、`sponsor.py`），不调用任何 AI 服务。
Free, and no key of any kind: rules read every JD (`rough.py`, `sponsor.py`); no AI service is called.

## 重复的岗位 / Duplicate jobs

同一家公司、同一个职位名，算一个岗位。公司名只差写法（"Acme" 和 "Acme, Inc."，比如一个在 Greenhouse、一个在 Workday），而且地点有重合的，也合成一条。
Same company and title is one job; company names that differ only in form ("Acme", "Acme, Inc.") with a place in
common are merged too.

## 第一次要多久 / How long the first run takes

全部招聘页一共 6,770 个。2026-12 在一台家用网络的 Mac 上实测（从零开始，没有缓存）：

- 第一次全量：约 16 分钟（读招聘页约 13.5 分钟，整理和写文件约 2.5 分钟），得到约 3.4 万个在招岗位；中途网络卡了一阵，有 330 个招聘页超时读失败，再跑一次（约 3 分钟，只补那些没读到的）后共约 3.7 万个。输出文件约 40 MB，缓存约 60 MB。
- 第二天再跑：没变的招聘页回"没变"，通常几分钟。强制重新读一遍所有招聘页（`--fresh-hours 0`）实测约 11 分钟，其中约 3 分钟是网络卡顿，又有约 450 个超时（它们的岗位沿用旧结果，下次再试）。
- 偶尔有一批招聘页超时（网络抖动、公司换了系统），不影响其他；再跑一次会接着读。

Measured in 2026-12 on a Mac on home internet, from scratch with no cache: the first full run took about 16 minutes
(about 13.5 minutes reading the 6,770 boards, about 2.5 minutes sorting and writing) and gave about 34,000 open jobs.
The network stalled for a while and 330 boards timed out; running again (about 3 minutes, it reads only the missing
ones) brought it to about 37,000 (greenhouse 16.9k, ashby 10.5k, lever 9.3k, workday 0.4k, smartrecruiters 0.3k).
Output about 40 MB, cache about 60 MB. A later run with a warm cache and unchanged boards takes a few minutes; forcing a
full re-read (`--fresh-hours 0`) took about 11 minutes, with a network stall and about 450 timeouts (their jobs are
kept as they were and tried again next time).

## 文件 / Files

| 文件 | 作用 |
|---|---|
| `run.py` | 一次完整运行。The whole run. |
| `boards.py` | 读招聘页，缓存在 `pipeline/.work/boards/`。Reads the boards, with a cache. |
| `rough.py` | 用规则读 JD（免费）。Rules that read a JD. |
| `sponsor.py` | H-1B 担保记录：公司名对到申报主体，判断状态。Sponsorship records and status. |
| `build.py` | 拼成 `shared/schema/jobs.v1.json` 格式的行。Rows in the v1 format. |
| `extra.py`、`extra_sources.json` | 大公司的公开数据（默认开启，可以关）：读取程序留下的文件怎么读、公司名单和域名。The big-company public data (on by default, can be turned off): how its files are read; the company list. |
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

很多公司的 Workday 招聘页有机器人验证（Cloudflare），本项目不绕过；读不到的公司不收录（读到一半遇到验证的，本轮跳过，保留昨天的结果）。
Many companies' Workday pages sit behind a bot check (Cloudflare). This project does not bypass it; companies it cannot read are not included. A board that hits the check half way is skipped this round and yesterday's
result is kept.

The slug is `tenant/wdN/site` for Workday (from `https://tenant.wdN.myworkdayjobs.com/site`) and the company id for
SmartRecruiters (from `https://jobs.smartrecruiters.com/<id>`). Try one with `--boards`.

跟另外三家不一样的地方 / How they differ from the other three:

- 这两家的岗位列表里没有 JD 全文，要一个岗位一个岗位地读。所以只读可能有用的岗位（不是资深岗、地点可能在美国），读过的存进缓存，第二天不再读；每家每次最多读 400 个新岗位，剩下的下次接着读。
- 请求按"主机"限速：同一个主机的请求之间至少隔 0.5 秒（`boards.py` 里的 `THROTTLE`、`throttle_key`）。Workday 每家公司自己一个主机（`tenant.wdN.myworkdayjobs.com`），所以不同公司互不排队；SmartRecruiters 共用一个接口主机，算一个。同时最多读 6 家 Workday 公司（`WORKDAY_AT_ONCE`）。一家大公司第一次可能要几分钟。
- 没有"没变"的快速回答，所以每天都会把列表重读一遍（只读列表，不重读 JD）。
- Lists carry no JD text, so texts are read one by one, only for postings that may matter, once (cached), at most
  400 new ones per board per run, with at least 0.5 s between requests to the same host (each Workday company has its
  own host, so companies do not queue behind each other; SmartRecruiters is one host), and at most 6 Workday
  companies read at once.
- 浏览器插件不填 SmartRecruiters 的申请表；Workday 有一个默认关闭的实验功能（见 `extension/README.md`）。这两家的岗位在网页上照样能看、能定制简历。The extension does not fill SmartRecruiters forms; Workday filling is experimental and off by default.

## 担保记录从哪来 / Where the sponsorship records come from

`ref/employers.json.gz` 是美国移民局公开的 H-1B Employer Data Hub（每财年一份 CSV）整理出来的。要换成新年份：

1. 从 uscis.gov 的 H-1B Employer Data Hub 下载各财年的 CSV，放进 `pipeline/.work/uscis/`，文件名以 `h1b_datahubexport-` 开头。
2. 可选：美国劳工部（DOL OFLC）的 LCA 公开数据，`.csv` 放进 `pipeline/.work/lca/`（`.xlsx` 需要另装 openpyxl）。
3. `python3 pipeline/sponsor.py` 生成，`python3 pipeline/sponsor.py --ref` 复制到 `ref/`。

"没有记录"不等于不担保：公司可能用别的名字申报。No record does not mean no sponsorship: the company may file under another name.

## 测试 / Tests

```bash
python3 pipeline/test_run.py && python3 pipeline/test_build.py && python3 pipeline/test_extra.py
```

不联网、不花钱，用的全是虚构公司。No network, no cost, fictional companies only.

## 规矩 / Ground rules

- 只读公开的招聘接口，同时最多 12 个请求；Workday、SmartRecruiters 同一主机的请求至少隔 0.5 秒（Workday 同时最多 6 家公司）；不登录、不提交任何东西。Public read APIs only, at most 12 at a time; Workday and SmartRecruiters requests spaced 0.5 s apart.
- 不碰网页的数据库：只写文件，由网页导入。It never opens the app's database: it writes files the app imports.
- 一个岗位从文件里消失，不会被删：标成"已关闭"，保留 14 天，你已经在准备的申请不会断。A job that left is marked closed and kept 14 days.

## 慢的招聘页 / Slow job boards

读招聘页和整理入库是分开的两半，网页分开跑，已经在电脑上的岗位不用等最慢的那几家：
Reading the boards and building the files are two halves; the app runs them apart, so jobs already on this computer do not wait for the slowest board:

```bash
python3 pipeline/run.py --read-only     # 只读招聘页，存进缓存 / only read the boards into the cache
python3 pipeline/run.py --build-only    # 只用缓存整理，不联网 / only build from the cache, no internet
```

- 上次读得慢的、Workday 和 SmartRecruiters 放最后读。一家最多等 90 秒（后两种 6 分钟），全部最多 20 分钟（`--max-minutes`）。
  Boards that were slow last time, Workday and SmartRecruiters are read last. One board gets 90 seconds (those two: 6 minutes), the whole read 20 minutes.
- 到时没读到的记在 `pipeline/.work/slow_boards.json`，下次再读。它的岗位原样保留，**不会被当成已下架**。
  What was not read in time is written to `pipeline/.work/slow_boards.json` and read the next time. Its jobs stay as they are; they are **not** marked closed.
- 中途停掉、断网、重启都没关系：每个文件先写到临时文件再换过去，下次接着读。
  Stopping half way, losing the network or restarting is fine: every file is written beside and then swapped in, and the next run carries on.
