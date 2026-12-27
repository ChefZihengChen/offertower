# Contributing to OfferTower

Thank you for helping. OfferTower is a job search helper that runs on the user's own computer, for international
students and new grads looking for work in the US. Many of its users are not programmers and are under real pressure
(visa deadlines, a first job in a new country), so two things matter more than any feature: **the app never makes up
anything about the user**, and **the user's data never leaves their computer** unless they choose an AI tool that sends
it.

Issues and pull requests are welcome in English or Chinese.

## Before you start

- For a bug, open an issue with the **Bug report** form. For a new feature or a bigger change, open a **Feature
  request** first, so we can agree on the approach before you write code.
- **Do not report security or privacy problems in a public issue.** Follow [SECURITY.md](SECURITY.md) instead.
- Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Set up

You need [Node.js](https://nodejs.org/) 20.9 or newer, and Git.

```bash
git clone <your fork's address> offertower
cd offertower
npm install
npm run dev
```

Then open <http://127.0.0.1:3000>. It starts with 50 fictional sample jobs and an empty profile. Your local data is
in `web/.devdata/`; delete that folder (with the app stopped) to start fresh.

## Where things are

[docs/architecture.md](docs/architecture.md) explains how the pieces talk to each other, where data is kept and
where the check against the user's facts runs. In short:

| Path | What it is |
| --- | --- |
| `web/` | The Next.js app. `web/src/lib/agent.ts` is the interface the user's AI talks to. |
| `db/` | SQL for the embedded database. |
| `shared/` | Job data format v1 (`shared/schema/`) and the fictional sample data (`shared/sample/`). |
| `oj.mjs` | The command the user's AI runs (`node oj.mjs`). Node's built-in modules only. After changing it (or the guard files it loads), put their new fingerprints into `SHIPPED` in `tools/ai-guard-hook.mjs` by hand: `npm test` fails and prints the line. |
| `.agents/skills/` | Step-by-step skills for the user's AI (`oj-start`, `oj-tailor`, `oj-today`). |
| `.claude/skills/` | A generated copy of `.agents/skills/` for Claude Code. Do not edit it by hand. |
| `AGENTS.md`, `CLAUDE.md` | Instructions for the **user's** AI when it works in this folder. |
| `tools/` | Maintenance scripts, such as `sync-skills.mjs`. |

Note that `AGENTS.md` and `.claude/settings.json` are written for the end user's AI: they tell it not to edit `web/`,
`db/`, `shared/` or `oj.mjs` and not to read `web/.devdata/`. If you use an AI coding tool to work on the code itself,
expect those rules to apply, and keep them as they are in your pull request.

## Rules for changes

1. **No fabrication, ever.** The checks that compare a resume or an answer with the user's facts are the core of the
   product. Do not loosen them, add a way around them, or let any path store AI output without them. If you believe a
   check is wrong, open an issue with an example.
2. **Local only.** The app listens on 127.0.0.1 and sends no user data anywhere by itself. Do not add analytics,
   telemetry, crash reporting, remote fonts or any other network call that carries user data. A new outbound request
   of any kind needs a clear reason in the pull request.
3. **No real personal data in the repository.** Tests, fixtures, screenshots and sample data use fictional people,
   employers and links (`example.com`). Never commit anything from `web/.devdata/`, `.env.local` or a real resume.
4. **Both languages.** Every user-facing string in the app has a Chinese and an English version (the `t("中文",
   "English")` pattern). Docs that users read should stay in step between `README.md` and `README.zh-CN.md`.
5. **No legal or visa advice.** Sponsorship data shows past filings only. Wording must not promise that a job
   sponsors, and questions about status go to the school's international student office.
6. **Skills** are edited in `.agents/skills/` only. Then run `node tools/sync-skills.mjs` to copy them to
   `.claude/skills/`. A test checks that the two match and that each file stays under 24,000 bytes. Skills must work
   for Claude Code, Codex and Antigravity alike.
7. **Docs describe what the code does today.** Planned work goes in an issue, not in the instructions.

## Before you open a pull request

```bash
npm test            # unit tests and an end-to-end test (uses its own port and a temporary data folder)
npm run typecheck   # TypeScript
npm run lint        # ESLint
npm run privacy     # scans for personal data, local paths and secrets
```

Run them before you open a pull request: on a pull request GitHub runs only the privacy scan; the maintainer runs
every check before merging, and GitHub runs the quick ones again on `main`. [docs/privacy-checks.md](docs/privacy-checks.md) explains them, the
private patterns file you can keep for your own details, and the optional pre-commit hook (`npm run hooks`).

- Commit as `open-jobhunt <open-jobhunt@users.noreply.github.com>` (author and committer). The project publishes
  no personal names or emails, and CI fails any commit with another identity; see
  [docs/privacy-checks.md](docs/privacy-checks.md).
- Keep a pull request to one change, and say how you checked it.
- If you changed what the user sees, include a screenshot made with sample data only.
- If you changed `oj.mjs`, the skills or the AI interface, say which AI tools (Claude Code, Codex, Antigravity) you
  tried it with.
- Fill in the pull request template. A maintainer reviews every pull request before it is merged.

## License

The project is under the [GNU AGPL, version 3 only](LICENSE) (`AGPL-3.0-only`). By contributing, you agree that your
contribution is licensed under the same terms, including the additional terms in [NOTICE](NOTICE), and you confirm that
you have the right to contribute it. You keep the copyright in your contribution. There is no contributor license
agreement (CLA) to sign.

If you bring in code, data, images or fonts made by someone else, say so in the pull request, with the source and its
license, and add it to [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
