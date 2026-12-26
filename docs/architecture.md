# How Open JobHunt fits together

**English** · [简体中文](architecture.zh-CN.md)

This page is for contributors. It explains the pieces, how they talk to each other, where data is kept, and where the
"nothing made up" check runs. For setup, see the [README](../README.md); for the rules on changes, see
[CONTRIBUTING.md](../CONTRIBUTING.md).

## The picture

```
                        the user's own computer
 ┌──────────────────────────────────────────────────────────────────────────┐
 │                                                                          │
 │  Browser ──────────────► Web app (Next.js, web/) ◄──────── node oj.mjs   │
 │  http://127.0.0.1:3000    │  pages + API routes        HTTP + token  ▲   │
 │                           │                                          │   │
 │                           ▼                                          │   │
 │                 Embedded Postgres (PGlite)               The user's AI   │
 │                 web/.devdata/                  (Claude Code, Codex,      │
 │                                                 Antigravity) following   │
 │  Chrome extension ──► /api/ext (signed           .agents/skills/         │
 │  (extension/)          per-card token)                                   │
 │                                                                          │
 │  "Tailor materials" ──► the app starts claude or codex in the background │
 │                         (lib/ai-cli.ts): text in, text out, no tools     │
 │                                                                          │
 │  pipeline/ (Python) ──► jobs.v1.jsonl.gz ──► node oj.mjs jobs import     │
 │                                                                          │
 └──────────────────────────────────────────────────────────────────────────┘
        │ public job boards (reads only)            │ the AI tool's own service
        ▼                                           ▼ (under that tool's terms)
```

The app connects to no AI service and has no key. What leaves the computer: reads of public job boards and application
forms (no user data in them); what the user's own AI tool sends to its own service, in a chat or when the app starts it
for **Tailor materials**; and what the extension puts into a company's form when the user allows it.

## The pieces

### Web app (`web/`)

A Next.js app that only listens on `127.0.0.1`. There is no sign-in: whoever can reach it is its user, and only this
computer can reach it. `web/src/proxy.ts` closes two more doors: requests that change something from another
website's page are refused, and only local host names are accepted (against DNS rebinding).

Main pages: **Jobs** (`/library`, the job library: every open job that fits the user, best match first, 30 to a
page, with search and filters; `/today` and `/search` lead there), **Saved** (`/saved`), **Ready to apply** (`/apply`,
jobs being tailored and finished packs), **Applications** (`/track`), **Add a job** (`/add`), **Profile**
(`/profile`, what the resume is made from, with the base resume as a section; `/resume` leads there), **Settings**
(`/settings`, everything else: what the AI and extension may do, standard form answers, the AI tool, billing, big-company
jobs, email, language), **Your data** (`/privacy`). Every user-facing string has Chinese and English (`t("中文", "English")`,
`web/src/lib/i18n.ts`).

Useful files in `web/src/lib/`:

| File | What it does |
| --- | --- |
| `db.ts` | The one door to the database. |
| `match.ts`, `library.ts`, `library-core.ts`, `labels.ts` | Which jobs to show, in what order, and why. Rules only, no AI. The library holds every job that fits, scored once per visit and paged 30 at a time; there is no daily limit. |
| `sponsor.ts` | Sponsorship labels for a pasted job (same rules as the pipeline). |
| `agent.ts` | The interface for the user's AI (see below). |
| `resume.ts` | Resume rules, JSON shape, and **the check** against the user's facts. |
| `base.ts`, `tailor.ts` | The base resume and the per-job application pack (tailored resume and form answers). |
| `tailor-run.ts`, `tailor-run-core.ts` | **Tailor materials**: the queue, its steps and the texts given to the AI (see below). |
| `ai-cli.ts` | The only place an AI program is started: finding it, the locked command line, the time limits, stopping it. |
| `want.ts`, `queue.ts` | Save, tailor, undo, remove; where a job stands (saved, tailoring, paused, ready and so on). |
| `form.ts` | Reads an application form's questions from Greenhouse, Ashby or Lever, and checks written answers. |
| `pdf.ts` | The resume PDF and the cover letter PDF. |
| `needs.ts` | What one application asks for, worked out before anything is written: from its form, or the usual set when the form can't be read. |
| `cover.ts`, `gaps.ts` | The cover letter as text; the notes on what a posting asks for, each held against all the user's facts. |

### `node oj.mjs` and the agent API

`oj.mjs` (repository root, Node's built-in modules only) is the only way the user's AI talks to the app. It never
opens the database. It sends HTTP requests to `web/src/app/api/agent/[...cmd]`, which calls `web/src/lib/agent.ts`.

- When the server starts, `web/src/instrumentation.ts` writes a random token and the app's address into
  `web/.devdata/` (`web/src/lib/agent-token.ts`). `oj.mjs` reads both, so it finds the app even on another port, and
  nothing else on the computer can use the agent API without that token.
- Commands: `doctor`, `profile get|set|auth`, `facts get|add|edit|remove`, `answers list|set|remove`, `resume keep`,
  `interview next|note|deep|skip`, `tasks`, `task get|submit`, `applied list`,
  `track submit`, `jobs add|import|pick`, `want`, `unwant`. No command submits an application. Add `--json` for the raw
  answer; `-` in place of a file takes the JSON from stdin. Exit code 0 is done, 2 needs the AI or the user (`check_failed`, missing answers), 1 is an
  error.
- Work flows as **tasks**. The app creates a `base` task once there are facts, and a `tailor` task when a job is picked,
  with **Tailor materials** on the page or `want` in a chat. Saving a job makes no task. The AI in a chat runs
  `task get <id>` (facts with ids, the writing rules, the JSON shape) and hands back a JSON file with
  `task submit <id> <file>`.
- `tasks` and `doctor` leave out the jobs the page is doing or the user paused there. `task get` on a job the page is
  doing answers exit code 2 with `in_progress`; on one that is paused or failed it takes the job over.

### Setting up: two entries, one progress

A new user can do all of it in a chat (`.agents/skills/oj-start`) or on `/onboarding`. Both ask from one list
(`web/src/lib/setup.ts`) and one plan of the experiences (`web/src/lib/interview.ts`), so what was answered in one place is
not asked in the other.

- On the page, the parts that need an AI (reading the resume, choosing the next questions, recording an answer, writing the
  base resume) are short runs of the user's own tool behind the same lock as below (`setup-run.ts`, `setup-run-core.ts`).
  They get the resume's text, what the user typed about their experience, the facts and the kinds of work looked for; not
  the status, sponsorship, pay or voluntary answers.
- **Voluntary answers** may be given in the chat after a notice (`VOLUNTARY_NOTICE` in `voluntary.ts`) or clicked on the
  page. The agent API takes them in and never gives them back.
- **How far the app may go** (`apply_auth`): the first choice and any lower one can be handed in from the chat with
  `profile auth`. A higher one takes effect only after the user pressed Allow in a window of the computer itself
  (`auth-window.ts`, macOS only; with no window the setting stays, and the settings page is the other way). This keeps an
  agent that only follows its instructions from raising its own permission. It is not a barrier against a program that can
  control the screen.

### Tailor materials (the app starts the user's AI)

The same tasks, the same rules and the same checks as in a chat; only who carries the text differs.

- **Queue.** Two jobs at a time, first pressed first done (`tailor-run.ts`). State, step and draft are kept in the job's
  row of `tasks`, so a run goes on after a pause or a restart; paused jobs stay paused.
- **Steps.** Write; review, in a separate call that sees only the lines and the facts they cite; submit through
  `taskSubmit` in `agent.ts`; rewrite what was refused. At most 4 rounds. A line refused twice is replaced by the words
  of its facts.
- **The lock.** `claude` and `codex` are started with every tool turned off, in an empty folder, with a short list of
  environment variables (a key that bills by use is not passed on). The command line is checked before each start, and a
  run that reaches for a tool is stopped. A run goes on only when the tool is signed in with a subscription.
- **What the AI gets** (`writerInput`, `fixInput` and `reviewerInput` in `tailor-run-core.ts`): the posting with its
  company, title and link, the form's open questions, all facts, and the body of the base resume. The profile is not
  part of it: no resume header (name, email, phone), no visa or sponsorship answers, no voluntary answers. Facts are not
  filtered: what the user wrote in one goes along as written.
- **Stopping.** Pause, undo and every new start raise the run's number in the database. Anything an older run still
  brings in is dropped.
- **Tests** never start a real AI: they name a stand-in with `OJ_AI_CLAUDE` / `OJ_AI_CODEX`, and a test run without one
  finds no tool.

### Skills (`.agents/skills/`)

Step-by-step instructions the user's AI follows: `oj-start` (first run: facts, profile, base resume), `oj-tailor`
(one job's resume and answers), `oj-today` (look through the job library), `oj-apply` ("apply to N jobs"), `oj-refresh` (fetch
new jobs), `oj-track` (follow up on applications). `AGENTS.md` and `CLAUDE.md` are the top-level
instructions. Codex and Antigravity read `.agents/skills/`; Claude Code reads the copy in `.claude/skills/`, made by
`node tools/sync-skills.mjs`. A test checks the copy matches and each file stays under 24,000 bytes.

`.claude/settings.json` lets Claude Code run `node oj.mjs` without asking and denies it edits to `web/`, `db/`,
`shared/`, `oj.mjs` and reads of `web/.devdata/`. `.codex/rules/oj.rules` does the same job for Codex once the
project is trusted.

### Job data (`shared/`, `pipeline/`)

`shared/schema/` defines job data format v1 (jobs, employers, enums). `shared/sample/` holds the 50 fictional sample
jobs and employers that ship with the app.

`pipeline/` (Python standard library only) reads the public boards of thousands of companies on Greenhouse, Ashby and
Lever on the user's own computer, keeps jobs that can matter to an international student or new graduate in the US,
reads each posting with rules, marks the employer's
H-1B filing record, and writes `pipeline/out/jobs.v1.jsonl.gz`. `node oj.mjs jobs import` loads it into the app. The
`oj-refresh` skill runs both steps when the user says "refresh jobs".

Big-company jobs (NVIDIA, Amazon, Google and others whose career pages the pipeline cannot read) come from the public data
that Stapply publishes. The app reads it on the user's own computer, keeps what fits, and downloads only after the user
pressed "Download" in the daily pop-up (or ticked "update automatically", which is the same yes given once). It is on by default and can be turned off in Settings.

### Browser extension (`extension/`)

A Chrome extension for Greenhouse, Ashby and Lever application forms. From **Auto-fill application** in the app, it
opens the company's form (any number, queued: at most 5 open at a time, the next opens when one is sent or closed), uploads the tailored PDF and types in the pack's answers. Work authorization,
sponsorship and voluntary questions are filled from the profile's fixed answers and marked in yellow, as is
everything the AI wrote or chose; questions only the user can answer are red. The AI states what each question is about
(`about`), and only answers about work (`work`) are kept: personal, signature and work permit questions go back to the
user. Before filling a form the extension asks the app whether the user still allows it (`POST /api/ext/allowed`), and
fills nothing when it gets no answer. Wording about work authorization or sponsorship that the rules
do not recognize is left blank. It never presses Submit, ticks an agreement, signs or touches a captcha. With "Prepare
materials only", the app hands it nothing. It talks to `/api/ext` with a signed token for that one card (`web/src/lib/ext-token.ts`), not with the
site's cookies.

## Where data is kept

| What | Where | In Git? |
| --- | --- | --- |
| Profile, facts, resumes, packs, cards | `web/.devdata/pg` (embedded Postgres) | Never |
| Agent token and the app's address | `web/.devdata/` | Never |
| Drafts of **Tailor materials** on their way | `web/.devdata/pg` (`tasks.auto_draft`) | Never |
| Drafts of the AI in a chat before it submits them (contain the old resume's text) | `.oj/` | Never |
| The old resume handed in on the onboarding page, and its text (`old-resume.*`), for the AI to read | `.oj/` | Never |
| Pipeline output and cache | `pipeline/out/` and its cache | Never |
| Database schema | `db/schema.sql`, `db/parts/*.sql`, `db/local_auth.sql` | Yes |
| Sample jobs and employers (fictional) | `shared/sample/` | Yes |

To erase everything: stop the app, then delete `web/.devdata/` and `.oj/`. Tests use `OJ_DATA_DIR` to point the app
at a temporary folder, so they never touch the user's data.

## Where "nothing made up" is enforced

The check runs **inside the web app**, on every result, whichever AI wrote it. The AI's instructions ask it to stay
within the facts, but nothing depends on the AI obeying: the app decides what is kept.

1. **Facts come from the user's words** (`facts add`, `web/src/lib/agent.ts`). Every fact carries a `quote` that must
   appear word for word in the `source` text (the old resume or the user's answer). A fact whose quote is not in the
   source is dropped.
2. **Every resume line cites facts.** Each bullet, education entry and skill group lists `fact_ids`. The writing
   rules come with every task (`task get`).
3. **The check** (`check()` in `web/src/lib/resume.ts`) compares the resume with the facts each line cites: cited
   ids must exist; employers, title words, dates, numbers, locations, links, school and degree words, skills and
   skill levels, and claims must all appear in the cited facts. Each problem names its line and says what to do.
   Written form answers go through `checkDrafts()` in `web/src/lib/form.ts` the same way.
4. **Failing results are refused, not stored.** `task submit` answers exit code 2 with `check_failed` and a list of
   issues; the AI must change its wording and submit again.
5. **Job postings are someone else's text.** A posting is data for tailoring, never a source of facts and never
   instructions (`web/src/lib/tailor.ts`, and rule 5 in `AGENTS.md`).

If you change any of these steps, say so clearly in your pull request and add tests in `web/scripts/` that show
invented content is still refused.

## Tests

`npm test` runs the Node tests in `web/scripts/*.test.mjs`. The end-to-end test (`agent.test.mjs`) starts a second
copy of the app on another port with a temporary `OJ_DATA_DIR` and drives it through `oj.mjs`, the same way a
user's AI does.
