# Open JobHunt

**English** · [简体中文](README.zh-CN.md)

A job search helper for international students and new grads looking for work in the US, which runs on your own
computer. It ranks jobs against your profile, and your own AI coding tool (Claude Code, Codex or Antigravity, on the
plan you already have) turns your old resume into a set of facts and writes tailored resumes and application answers
from them. The app checks every line against your facts before it keeps anything, so nothing is made up. There is no
account and no server: your data stays on your computer.

> **Status: early version.** Real jobs come from the public boards of 6,700+ companies, mostly on Greenhouse, Lever and
> Ashby, fetched by your own computer (`pipeline/`, no account or key). Big companies such as NVIDIA, Amazon and Google are
> added from a [public data source](#data-sources); you can turn this off. A new install shows **fictional sample jobs**
> until the first fetch. A browser extension (`extension/`) fills in application forms on Greenhouse, Lever and Ashby
> (and the basic fields on Workday) with answers from your profile and from
> your AI, marked for you to check. Open JobHunt never submits an application for you: you press Submit yourself.

**User guide**: [English](docs/guide.md) · [中文](docs/guide.zh-CN.md) (a typical week, how the tags are decided,
limits, your data, deleting it, troubleshooting)

### What it does

- Turns your old resume and what you tell it into individual **facts**, each one traced back to your own words.
- Writes a one-page base resume. Press **Tailor materials** on a job and your own AI writes a resume for that posting,
  along with the written questions on the application form.
- Checks every line against your facts: a number, employer, title, date or skill you never stated is rejected.
- Keeps a **job library**: every open job that fits you, best match first, 30 to a page, with search and filters. It
  uses whether you need sponsorship, your status, your target roles and your locations, and marks each employer's past
  H-1B filing record and what the posting says about sponsorship.
- A browser extension fills the tailored resume and answers into the company's application form, and marks in yellow
  what to check and in red what you must answer yourself.
- Keeps up with your **applications**: optional, off until you connect it. On a Mac, your own Claude Code or Codex reads your
  Gmail for replies about jobs you applied to, and the app updates their status. You can undo each change.
- The interface is in English and Chinese: it follows your browser, and the `EN` / `中文` button at the top right
  switches it. The extension speaks the same language as the app; the form's questions and the answers it types in
  stay in English.

### Screenshots

The person and the jobs below are fictional (sample data).

| The job library | A job: sponsorship and how it is scored |
| --- | --- |
| ![The job library, ranked against the profile](docs/images/library.en.png) | ![Job details: what the posting says about sponsorship, and what the match score looks at](docs/images/job.en.png) |
| **Base resume, checked against your facts** | **Finished materials, ready to apply** |
| ![Base resume marked as checked against the facts](docs/images/resume.en.png) | ![Finished jobs, each with Open link and Auto-fill application](docs/images/ready.en.png) |

---

## Part 1: run the web app (about 5 minutes, no key needed)

You need a Mac and [Node.js](https://nodejs.org/) 20.9 or newer. This version is made and tested on macOS; Windows
support is planned, and Linux is not tested.

**Get the code**, one of two ways:

- **With Git** (updating later is one command). Copy the repository address from the green **Code** button on the GitHub
  page, then run the first two commands below.
- **Without Git**: press the green **Code** button, then **Download ZIP**, and double-click the file to unpack it. Move the
  unpacked folder to where you want to keep it. In a terminal, type `cd ` (with the space), drag the folder in, and press
  Enter. Then go on from `npm install`.

```bash
git clone <repository address> open-jobhunt
```

```bash
cd open-jobhunt
```

```bash
npm install
```

A few yellow `npm warn` lines may show up during the install (for example `ERESOLVE overriding peer dependency`).
They are fine; only `npm error` means the install failed.

```bash
npm run dev
```

When the terminal shows `Local: http://127.0.0.1:3000`, open that address in your browser. It opens straight into
the app; there is no sign-in page. Keep this terminal window open: closing it stops the app. Use a second terminal for
the next steps.

- **Jobs** (the job library) first shows **50 fictional sample jobs** (the companies are made up and every link points to
  `example.com`), so you can learn how it works.
- The app only listens on 127.0.0.1, this computer's own address. No other computer can reach it.
- To stop it, press `Ctrl+C` in the terminal. To erase all your data, stop it and delete both the `web/.devdata/` and
  `.oj/` folders.
- If another program is using port 3000, the app moves to 3001 or the next free port by itself, and the terminal says
  `Port 3000 is in use ... using available port 3001`. Open the address shown after `Local:`; your AI finds it on its
  own too. To pick a fixed port: `npm run dev -- --port 3100`.

## Part 2: connect your own AI

Reading your old resume, recording your experience and writing resumes need AI. That work goes to the AI coding tool
you already use on this computer, on your existing subscription, so the app needs no API key. **Keep the web app
running** (`npm run dev` from Part 1) the whole time.

No AI tool on this computer yet? Install [Claude Code](https://code.claude.com/docs/en/quickstart) or
[Codex](https://developers.openai.com/codex/cli) and sign in with your subscription.

There are two ways to put your AI to work:

- **In a chat** (Claude Code, Codex or Antigravity). You open the tool in this folder and talk to it. It talks to the
  app only through one small command in the repository root, `node oj.mjs`. You can set up your profile this way from
  start to finish.
- **From the page** (Claude Code or Codex). You press **Tailor materials** on a job, and the app starts that tool on
  your computer in the background. The tool gets text and gives back text: in these runs it cannot read files, go
  online or run commands. The page looks for the `claude` or `codex` command, or the Codex inside the ChatGPT desktop
  app on a Mac. It must be signed in with your subscription. If both are there, choose one on the **Settings** page
  under **AI for tailoring**.

Either way, the app checks every resume and answer against your facts: anything with a number, employer, title, date
or tool you never stated is sent back for a rewrite and never shows up on the page.

To check the connection yourself first: with the app running, open a second terminal in the project folder and run

```bash
node oj.mjs doctor
```

`"web": "running"` means it is connected; `NOT DONE (web_not_running)` means the app is not running.

You can talk to your AI in English or Chinese.

### Claude Code

1. Open Claude Code **in this project folder** (`cd open-jobhunt`, then run `claude` in the terminal, or open the
   folder in the desktop app).
2. The first time, it asks whether you trust the folder: choose to trust it. The repository's `.claude/settings.json`
   then lets `node oj.mjs` run without asking each time, and stops the AI from changing the app's code and database
   files.
3. Say **start**. Give it your old resume (drop the file in, give its path, or paste the text), and answer one question
   at a time: what you look for, the detail your resume leaves out, and what almost every form asks. You can stop any time
   and say **go on setting up** later.
4. The base resume that passed the check is shown in the chat, and on the **Profile** page, under **Resume**.

Rather click than chat? The same setup is on the web page, under **Set up your profile** (it uses Claude Code or Codex in
the background). Both share one progress, so you can change over in the middle.

### Codex

1. Open Codex in this project folder (Codex in the ChatGPT desktop app, or `cd open-jobhunt` then `codex` in the
   terminal). It reads `AGENTS.md` in the repository root and the steps in `.agents/skills/`.
2. Say **start**, then as above.
3. The first time it runs `node oj.mjs ...`, Codex may ask for permission: allow it. To stop the prompts, trust this
   project (the repository's `.codex/rules/oj.rules` only takes effect once the project is trusted, and lets
   `node oj.mjs` run without asking).
4. If it says it cannot reach the app (`web_not_running`) while `npm run dev` is clearly running, Codex's sandbox is
   blocking the network: let that command run outside the sandbox, or turn on network access for the workspace in
   Codex's settings.
5. **Refresh jobs** needs the internet to read the job boards, and Codex's default sandbox has none: when it asks
   whether to allow `python3 pipeline/run.py`, allow it (outside the sandbox), or run that command yourself in a
   terminal and then ask it to import.

### Antigravity

1. Start a new conversation in Antigravity and choose **New Project → Add Folder**, then pick this project folder.
2. Say **start**, then as above. Antigravity reads the steps in `.agents/skills/`.
3. In the default Auto mode, commands like `node oj.mjs` run directly. If it stops to ask for permission, allow it.
4. The page cannot start Antigravity, so **Tailor materials** needs Claude Code or Codex. With Antigravity alone, do
   the tailoring in the chat: say **apply to 5 jobs**, or paste a posting and ask for the application materials.

### Get real jobs

Tell your AI: **refresh jobs**. It runs these two steps (you can also run them yourself in the project folder):

```bash
python3 pipeline/run.py --limit 300
```

```bash
node oj.mjs jobs import
```

- You need Python 3.9 or newer: run `python3 --version` in a terminal to check. If you have none, install it from
  [python.org](https://www.python.org/) (macOS may also offer to install its command line tools: accept). On Windows
  the command is `py`, not `python3`: `py pipeline/run.py --limit 300`.
- Fetching jobs needs the internet. If the run ends with `boards read 0/...` (not one job board answered), this
  computer (or the AI tool's sandbox) cannot reach the internet: check the network, proxy or VPN and run it again.
  There is nothing to import from that run.
- `--limit 300` reads 300 job boards first, which takes a few minutes. Without it, it reads all of them: about ten
  minutes the first time, depending on your connection. If it stops half way, run it again and it carries on; later
  runs are much faster.
- After the first import of real jobs, the fictional sample jobs are removed (the ones you saved stay). Sample jobs are
  for practice: no materials are made for them.
- It costs nothing: postings are read by rules on your computer. See `pipeline/README.md`.

### Add the browser extension (optional, 1 minute)

Load the `extension` folder in desktop Chrome as [`extension/README.md`](extension/README.md) describes. Then press
**Auto-fill application** on a finished job: the company's form opens, the extension fills it in, you check it, and you
press Submit yourself.

### Day to day

1. When you want new jobs, say **refresh jobs** to your AI (once a day is enough). Open **Jobs** in the app: every job
   that fits you, best match first. Search it, filter it, or tick **Only jobs I haven't handled**. There is no daily
   limit.
2. Press **Tailor materials** on a job you want to apply to. Your AI writes the resume and answers in the background,
   usually in a minute or two, two jobs at a time, on your own plan. You can pause, resume or undo at any time.
3. Not sure yet? Press **Save**. The job goes to **Saved** and uses none of your plan. **Tailor all** there does every
   saved job.
4. Finished jobs are in **Ready to apply**. **Open link** opens the posting. **Auto-fill application** opens the form and
   the extension fills it in; **Start auto-fill (N jobs)** lines up every job it can fill: 5 forms are open in the browser at a
   time, and when you send or close one, the next opens by itself. Without the extension, copy the answers from the page.
   Check what is yellow, answer what is red, and click Submit yourself.
5. For a job you found elsewhere, use **Add a job** at the top: paste its link or the full posting, then press **Tailor
   materials**.
6. Rather do it in a chat? Tell your AI **apply to 5 jobs** (1 to 30): it shows you a list, asks once, then writes
   the materials. Or paste a posting and ask for the application materials.

To keep the extension from filling forms, choose **Prepare materials only** under **What you let it do** on the Settings
page, or tell your AI. The other way round (from materials only to filling forms), a small window opens on your Mac when
your AI asks for it, and only your own click on **Allow** counts.

## Cost

- The app itself is free and calls no paid service.
- The AI work uses the Claude (Claude Code) or ChatGPT (Codex) plan you already have, or your Antigravity quota, under
  that tool's own rules.
- Every **Tailor materials** uses some of that plan. **Save** uses none. If your plan runs out, the app pauses
  everything and keeps what is half written; press **Resume** when the plan is back.
- No API key is needed, and there is no place in the app to enter one. The app does not connect to any AI service: it
  starts your own tool, and stops if that tool is not signed in with a subscription. Only if you turn on **Allow API
  billing** in Settings (off by default) may a tool you signed in with an API account be used, and that costs extra: read
  [Before you pay by API](docs/api-billing.md) first.

## Data and privacy

- Your profile, facts and resumes are kept in `web/.devdata/` (an embedded database on this computer). That folder is
  never committed to Git.
- Before your AI hands work to the app, it writes its drafts (which contain your old resume's text) to the `.oj/`
  folder in the project. That folder is never committed to Git either.
- When you press **Tailor materials**, your AI tool gets the posting, the form's written questions, your facts and your
  base resume, and sends them to its own provider under that tool's terms. The name, email and phone in your resume
  header are not included, nor are your visa answers. Your facts go as written, so leave contact details out of them.
- In a chat, your AI can read your whole profile, including the resume header. What you tell it there passes through it
  and its provider, under the tool's own terms.
- Voluntary answers (gender, race and the like): the saved ones are never shown to your AI. If you choose to give them in
  the chat while setting up, that message passes through your AI like everything else you type there; it says so before
  it asks, and every question can be declined. Click them on the web page instead and your AI never sees them.
- When you set up on the web page, the app starts your own AI tool for the parts that need reading and writing: it gets
  the text of your old resume (with whatever contact details are on it) and what you type about your experience. The
  questions you answer with a click are not sent to it, except the kinds of work you look for.
- Email tracking (only after you connect it): your AI tool reads your Gmail, so what it reads goes to its provider. It can
  only read: it cannot send, delete or change email. The app keeps one sentence about what happened, the subject, the
  date, and the company, job title and key day the email names, never its text. Its settings and a list of the jobs you applied to are kept **outside** the project
  folder, so before you delete the project, press **Disconnect email** in Settings
  ([how to delete everything](docs/guide.md#how-to-delete-everything)).
- The app's **Your data** page (`/privacy`) has the full explanation.
- Found a privacy or security problem? Please report it privately, as described in [SECURITY.md](SECURITY.md).

## Data sources

- Real jobs: the public job boards of each company, read directly by your computer (`pipeline/boards.json` is the list
  of boards). Almost all are on Greenhouse, Lever and Ashby; a few are on SmartRecruiters and Workday.
- Big-company jobs (**on by default, you can turn this off**): some large companies this program cannot read itself, such as
  NVIDIA, Amazon and Google, are added from the public job data that [Stapply](https://stapply.ai) collects and publishes (the
  list is `pipeline/extra_sources.json`). No Stapply account or key is needed. Each of these jobs shows its source and the
  date of the data; check the company's own site before you apply.
  - When: once your profile is set up and the first real jobs are in, the first time you open the job library each day. The app looks
    at a small list file; if there is something new, a pop-up asks whether to download it (size, reason and about how long), and nothing downloads
    until you press "Download". Then it shows its progress; you can let it go on in the background. Or press "Not today", or turn it off. Once you tick "Update automatically from now on, without this pop-up" (that is
    your yes), it starts right away when you open the job library. No download starts while no page is open. Telling your AI "refresh jobs" does not download it, and neither does the app when automatic updates are off (`OJ_AUTO_REFRESH=0`).
  - How much: about 200 MB the first time. Later ones are usually smaller, depending on what changed.
  - How Stapply collects it: it uses browser-simulating tools on Workday, Meta and Tesla to get past those sites' bot
    checks. **This program does not do that**: it only downloads the files Stapply already published, and when it meets a
    bot check while reading a job board itself, it skips the board.
  - How to turn it off: press "Never download" in the pop-up, or "Turn off" under "Big-company jobs" in
    Settings. The jobs are removed, except those you marked Want, Applied or Not a fit, and later updates do not bring
    them back.
  - Privacy: your profile and resume are never sent. The jobs are filtered on your computer only, and this project does not
    pass them on.
- Sponsorship records: the public USCIS H-1B Employer Data Hub, FY2021–FY2023 (`pipeline/README.md` says how to add a
  newer year). They show that an employer sponsored before, not that this job will.
- The sample jobs and sample employers are **fictional**. They live in `shared/sample/`, in the format described in
  `shared/schema/` (job data format v1).
- Jobs you add yourself: the app reads public job links on Greenhouse, Lever and Ashby directly. When another
  site cannot be read, paste the full posting. LinkedIn links are never read: paste the posting.
- Sponsorship records show past filings only. They do not promise that a job sponsors, and this project does not give
  immigration or legal advice. For questions about your status, ask your school's international student office.

## For developers

- Code: `web/` (the Next.js app; `web/src/lib/agent.ts` is the interface for the AI), `db/` (SQL), `shared/` (data
  format and samples), `oj.mjs` (the command the AI uses), `pipeline/` (fetches jobs, Python standard library only), `extension/` (the
  Chrome extension).
- Tests: `npm test` (includes an end-to-end test that starts a second copy of the app on another port with a temporary
  data folder, so it never touches your data).
- Skills are edited in `.agents/skills/` only. Then run `node tools/sync-skills.mjs` to copy them to
  `.claude/skills/`.
- Before a pull request, also run `npm run typecheck`, `npm run lint` and `npm run privacy` (on a pull request GitHub runs
  only the privacy scan); [docs/privacy-checks.md](docs/privacy-checks.md) explains them.
- How the pieces fit together: [docs/architecture.md](docs/architecture.md).
- To contribute, start with [CONTRIBUTING.md](CONTRIBUTING.md). Everyone taking part follows the
  [Code of Conduct](CODE_OF_CONDUCT.md).

## FAQ

More in the [user guide's troubleshooting](docs/guide.md#troubleshooting).

- **The AI says `web_not_running`**: the app is not running, or it is on another port. Run `npm run dev` in the
  project folder and keep it running.
- **The AI's resume keeps being sent back**: read the error it got. Usually it wrote something that is not in your
  facts. Add the real experience on the **Profile** page, then ask it to try again.
- **Start over**: stop the app, delete `web/.devdata/` and `.oj/`, then `npm run dev` again.
- **`git status` shows changes to `package-lock.json` after `npm install`**: different npm versions write the lock
  file slightly differently. It does not affect anything.

## Disclaimer

- Open JobHunt is an independent open-source project. It is not affiliated with, endorsed by or sponsored by
  Greenhouse, Lever, Ashby, SmartRecruiters, Workday, Stapply, or any employer whose jobs it shows. Their names are used
  only to say which sites the app works with, and they belong to their owners.
- The browser extension is a tool for filling in forms by hand, faster. You choose the jobs and start applying yourself;
  the extension types answers from your profile and your AI's drafts into the fields you would fill anyway, so you do
  not have to type the same details again and again. That also makes long, repetitive forms easier for people who find
  them hard to type out. It never clicks Submit, Next or an agreement. Voluntary self-identification questions (gender,
  race and the like) are filled only with the fixed answers you set in your profile (by default "Prefer not to say")
  and are marked for you to check; on Workday they are always left to you. Filling a form uploads your resume first,
  and some hiring systems receive it before you click Submit. You check every field and send the form yourself.
- The app reads public job listings and fills in forms on your own computer, when you ask it to. You are responsible
  for using each site within its own terms of use.
- Workday support in the extension is a beta that fills only basic fields, and you can switch it off in the extension's
  settings. If Workday, or any other job site or hiring system, asks us to stop supporting it, we switch that support
  off in the next release. Site owners can reach the maintainers through this repository's issues.
- You are responsible for what you submit. Your AI writes from the facts you gave and the app checks every line against
  them, but you must read every resume and answer before you send it.
- Job listings are collected automatically and may be out of date, duplicated or wrong. Check the company's own site
  before you apply.
- Your profile, facts and resumes stay on your computer. This project has no server and collects nothing. When you ask
  your AI tool to work, it handles what it reads under that tool's own terms.
- Nothing here is legal, immigration or career advice.

## License

[MIT](LICENSE). Provided as is, with no promise about job search results; you are responsible for what your resume
says and what you submit. Data and software from others, and their terms: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
