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
 │  pipeline/ (Python) ──► jobs.v1.jsonl.gz ──► node oj.mjs jobs import     │
 │                                                                          │
 └──────────────────────────────────────────────────────────────────────────┘
        │ public job boards (reads only)            │ the AI tool's own service
        ▼                                           ▼ (under that tool's terms)
```

Nothing in the app sends the user's data off the computer. The only things that leave are: reads of public job
boards and application forms (no user data in them), and what the user's chosen AI tool sends to its own service.
The app never calls an AI service itself.

## The pieces

### Web app (`web/`)

A Next.js app that only listens on `127.0.0.1`. There is no sign-in: whoever can reach it is its user, and only this
computer can reach it. `web/src/proxy.ts` closes two more doors: requests that change something from another
website's page are refused, and only local host names are accepted (against DNS rebinding).

Main pages: **Today** (`/today`, the daily list), **To apply** (`/apply`, one application pack per job you want),
**Resume** (`/resume`, the base resume), **Add a job** (`/add`), **Search** (`/search`), **Profile** (`/profile`),
**Your data** (`/privacy`). Every user-facing string has Chinese and English (`t("中文", "English")`,
`web/src/lib/i18n.ts`).

Useful files in `web/src/lib/`:

| File | What it does |
| --- | --- |
| `db.ts` | The one door to the database. |
| `match.ts`, `feed.ts`, `labels.ts` | Which jobs to show and why. Rules only, no AI. Up to 10 cards a day. |
| `sponsor.ts` | Sponsorship labels for a pasted job (same rules as the pipeline). |
| `agent.ts` | The interface for the user's AI (see below). |
| `resume.ts` | Resume rules, JSON shape, and **the check** against the user's facts. |
| `base.ts`, `tailor.ts` | The base resume and the per-job application pack (tailored resume and form answers). |
| `form.ts` | Reads an application form's questions from Greenhouse, Ashby or Lever, and checks written answers. |
| `pdf.ts` | The resume PDF. |

### `node oj.mjs` and the agent API

`oj.mjs` (repository root, Node's built-in modules only) is the only way the user's AI talks to the app. It never
opens the database. It sends HTTP requests to `web/src/app/api/agent/[...cmd]`, which calls `web/src/lib/agent.ts`.

- When the server starts, `web/src/instrumentation.ts` writes a random token and the app's address into
  `web/.devdata/` (`web/src/lib/agent-token.ts`). `oj.mjs` reads both, so it finds the app even on another port, and
  nothing else on the computer can use the agent API without that token.
- Commands: `doctor`, `profile get|set`, `facts get|add`, `interview next`, `tasks`, `task get|submit`, `applied list`,
  `track submit`, `jobs add|import|pick`, `want`, `unwant`. No command submits an application. Add `--json` for the raw
  answer. Exit code 0 is done, 2 needs the AI or the user (`check_failed`, missing answers), 1 is an
  error.
- Work flows as **tasks**. The app creates a `base` task once there are facts, and a `tailor` task when the user
  presses **Hand it to your AI** on a job. The AI runs `task get <id>` (facts with ids, the writing rules, the JSON
  shape) and hands back a JSON file with `task submit <id> <file>`.

### Skills (`.agents/skills/`)

Step-by-step instructions the user's AI follows: `oj-start` (first run: facts, profile, base resume), `oj-tailor`
(one job's resume and answers), `oj-today` (today's jobs), `oj-apply` ("apply to N jobs today"), `oj-refresh` (fetch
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
that Stapply publishes. The app reads it on the user's own computer, keeps what fits, and downloads only after the daily
pop-up has been shown. It is on by default and can be turned off on the profile page.

### Browser extension (`extension/`)

A Chrome extension for Greenhouse, Ashby and Lever application forms. From an apply page in the app, it opens the
company's form (up to 5 at once), uploads the tailored PDF and types in the pack's answers. Work authorization,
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
| The AI's drafts before it submits them (contain the old resume's text) | `.oj/` | Never |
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
