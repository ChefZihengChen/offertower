# Open JobHunt

**English** · [简体中文](README.zh-CN.md)

A job search helper for international students and new grads looking for work in the US, which runs on your own
computer. It ranks jobs against your profile, and your own AI coding tool (Claude Code, Codex or Antigravity, on the
plan you already have) turns your old resume into a set of facts and writes tailored resumes and application answers
from them. The app checks every line against your facts before it keeps anything, so nothing is made up. There is no
account and no server: your data stays on your computer.

> **Status: early version.** The daily job list holds **fictional sample jobs** for now. To work on a real job, paste
> its link or the full posting under **Add a job** at the top of the page. Open JobHunt never submits an application for you: when the resume
> and answers are ready, you submit them yourself on the company's site. See [Roadmap](#roadmap) for what is coming.

### What it does

- Turns your old resume and what you tell it into individual **facts**, each one traced back to your own words.
- Writes a one-page base resume, then tailors it to each job posting, along with the written questions on the
  application form.
- Checks every line against your facts: a number, employer, title, date or skill you never stated is rejected.
- Ranks jobs by whether you need sponsorship, your status, your target roles and your locations, and shows each
  employer's past H-1B filing record (the records in the sample data are made up).
- The interface is in Chinese and English: use the language switch on the page.

### Screenshots

The person and the jobs below are fictional (sample data).

| Today's jobs | A job, with its sponsorship record |
| --- | --- |
| ![Today's jobs, ranked against the profile](docs/images/today.en.png) | ![Job details with the H-1B filing record](docs/images/job.en.png) |
| **Base resume, checked against your facts** | **Hand a job to your AI** |
| ![Base resume marked as checked against the facts](docs/images/resume.en.png) | ![The phrase to give your AI for tailoring](docs/images/hand-to-ai.en.png) |

---

## Part 1: run the web app (about 5 minutes, no key needed)

You need [Node.js](https://nodejs.org/) 20.9 or newer, and Git. macOS, Linux and Windows all work. Copy the repository
address from the green **Code** button on the GitHub page.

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

- **Today** first shows **50 fictional sample jobs** (the companies are made up and every link points to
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

The AI talks to the app only through one small command in the repository root, `node oj.mjs`. The app checks every
resume and answer it hands back against your facts: anything with a number, employer, title, date or tool you never
stated is sent back for a rewrite and never shows up on the page.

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
3. Say **start**. Give it your old resume (paste the text or give the file path), and answer the few questions only
   you can answer: whether you need sponsorship, your status, the roles and places you are looking for, and your
   graduation date.
4. A few minutes later, the base resume that passed the check is on the **Resume** page.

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

### Antigravity

1. Start a new conversation in Antigravity and choose **New Project → Add Folder**, then pick this project folder.
2. Say **start**, then as above. Antigravity reads the steps in `.agents/skills/`.
3. In the default Auto mode, commands like `node oj.mjs` run directly. If it stops to ask for permission, allow it.

### Day to day

1. Open **Today** in the app, swipe through or scan the list, and mark the jobs you **Want**.
2. Go to **To apply** at the top, open the job, and press **Hand it to your AI**. The page gives you a short phrase
   such as `tailor #12`: copy it to your AI.
3. When the AI is done, refresh the page: the tailored resume (downloadable as a PDF) and the application answers are
   there. Read them over, then submit them yourself on the company's site.
4. For a job you found elsewhere, use **Add a job** at the top to paste its link or the full posting.

## Cost

- The app itself is free and calls no paid service.
- The AI work uses the Claude (Claude Code) or ChatGPT (Codex) plan you already have, or your Antigravity quota, under
  that tool's own rules.
- **Optional**: if you would rather have the app call AI itself, copy `.env.local.example` to `.env.local` and fill in
  your own `ANTHROPIC_API_KEY`. Your key pays, and `AI_DAILY_BUDGET_USD` caps the spend per day (default: 3 US
  dollars). Results from either path go through the same check.

## Data and privacy

- Your profile, facts and resumes are kept in `web/.devdata/` (an embedded database on this computer). That folder is
  never committed to Git.
- Before your AI hands work to the app, it writes its drafts (which contain your old resume's text) to the `.oj/`
  folder in the project. That folder is never committed to Git either.
- When you hand work to your AI, it reads your profile and the job posting, and that content is handled under that AI
  tool's own terms.
- The app's **Your data** page (`/privacy`) has the full explanation.
- Found a privacy or security problem? Please report it privately, as described in [SECURITY.md](SECURITY.md).

## Data sources

- The sample jobs and sample employers are **fictional**. They live in `shared/sample/`, in the format described in
  `shared/schema/` (job data format v1).
- The sponsorship records follow the structure of public US data: the USCIS H-1B Employer Data Hub and the Department
  of Labor's LCA disclosure data. The numbers in the sample data are made up, for demonstration only.
- Jobs you add yourself: the app reads public job links on Greenhouse, Lever and Ashby directly. For other sites,
  paste the full posting.
- Sponsorship records show past filings only. They do not promise that a job sponsors, and this project does not give
  immigration or legal advice. For questions about your status, ask your school's international student office.

## Roadmap

These are planned or in progress and are **not** in this version yet:

- Real job postings collected every day, on your own computer, to replace the sample list.
- A browser extension that works with the app while you browse job sites.

## For developers

- Code: `web/` (the Next.js app; `web/src/lib/agent.ts` is the interface for the AI), `db/` (SQL), `shared/` (data
  format and samples), `oj.mjs` (the command the AI uses).
- Tests: `npm test` (includes an end-to-end test that starts a second copy of the app on another port with a temporary
  data folder, so it never touches your data).
- Skills are edited in `.agents/skills/` only. Then run `node tools/sync-skills.mjs` to copy them to
  `.claude/skills/`.
- Before a pull request, also run `npm run typecheck`, `npm run lint` and `npm run privacy`; CI runs them too, and
  [docs/privacy-checks.md](docs/privacy-checks.md) explains them.
- How the pieces fit together: [docs/architecture.md](docs/architecture.md).
- To contribute, start with [CONTRIBUTING.md](CONTRIBUTING.md). Everyone taking part follows the
  [Code of Conduct](CODE_OF_CONDUCT.md).

## FAQ

- **The AI says `web_not_running`**: the app is not running, or it is on another port. Run `npm run dev` in the
  project folder and keep it running.
- **The AI's resume keeps being sent back**: read the error it got. Usually it wrote something that is not in your
  facts. Add the real experience on the **Profile** page, then ask it to try again.
- **Start over**: stop the app, delete `web/.devdata/` and `.oj/`, then `npm run dev` again.
- **What is "Test" in the navigation bar?** A tools page for developers. You can ignore it.
- **`git status` shows changes to `package-lock.json` after `npm install`**: different npm versions write the lock
  file slightly differently. It does not affect anything.

## License

[MIT](LICENSE). Provided as is, with no promise about job search results; you are responsible for what your resume
says and what you submit.
