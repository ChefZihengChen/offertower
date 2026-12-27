# Privacy checks / 隐私检查

This project is about personal data, so the repository checks itself before anything is published.
这个项目处理的是个人资料，所以仓库在发布前会先自查。

## What runs in CI / CI 跑什么

`tools/merge-prs.sh` runs the same tests, type check, lint and privacy scan on your own computer before it merges
anything, the browser tests included (it stops and prints the install command when Playwright with Chromium is
missing, and fails when a browser test skips itself); gitleaks only if it is installed. GitHub runs the quick ones again
after each push to `main`, as a last check, not on every push to a pull request, to save Actions minutes.

- **checks** and **quick** (`.github/workflows/ci.yml`, side by side on six runners; skipped when only `docs/`, README,
  CHANGELOG, CONTRIBUTING, CODE_OF_CONDUCT, SECURITY, LICENSE, NOTICE, TRADEMARKS or THIRD_PARTY_NOTICES changed):
  - checks: `npm run typecheck`, `npm run lint`, the tools tests, `pipeline/test_*.py` and the two speed tests
    (`perf` and `library-perf`, alone because they have limits in milliseconds). Each runs even when one before it failed.
  - quick: every other web test, without a browser, in five parts. The tests that need a browser skip themselves here.
- **browser** (same file, by hand only: Actions > CI > Run workflow, tick the box): every test in a real headless
  Chromium, including the browser extension tests (the job fails if they skip). About two hours of Actions minutes.
- **privacy** (`.github/workflows/privacy.yml`, on every pull request and every push to `main`, about a minute):
  - `node tools/privacy-scan.mjs` looks at every tracked file and every commit for real emails, phone numbers,
    home folder paths (`/Users/<name>`), LinkedIn profiles, this repository's own URL, API keys, private keys, and
    files that must never be committed (`.devdata/`, `.env`, `*.db`, resumes as PDF/Word, `CLAUDE.local.md`).
  - Commit messages (a `Co-authored-by:` trailer shows up as a co-author on GitHub) and every line any commit
    ever added, including lines a later commit removed, get the same rules.
  - Every commit's author and committer must be `open-jobhunt <open-jobhunt@users.noreply.github.com>` (or
    Dependabot / GitHub Actions). A merge made with GitHub's merge button carries the merger's own account and
    fails this check, so merge with `tools/merge-prs.sh` instead.
  - gitleaks scans the branch's whole history for secrets (`.gitleaks.toml`).

## Your own names / 你自己的名字

The rules in the repository are generic on purpose: they must not contain anyone's real name. Put your own name
(Chinese and pinyin), school, past employers, city and the like in a file that git ignores:

```sh
# one regular expression per line, matched without case; # starts a comment
printf '%s\n' 'Your Name' 'Your School' > .privacy-patterns.local
npm run privacy
```

To have CI check them too, save the same lines as the repository secret `OJ_PRIVACY_PATTERNS`
(Settings, Secrets and variables, Actions). A hit only prints the file and line, never the pattern.

## Optional pre-commit hook / 可选：提交前自动扫描

```sh
npm run hooks                       # = git config core.hooksPath tools/git-hooks
git config user.name  open-jobhunt  # the identity CI expects, in this clone only
git config user.email open-jobhunt@users.noreply.github.com
git config oj.requiredIdentity "open-jobhunt <open-jobhunt@users.noreply.github.com>"   # hook refuses any other
```

Every `git commit` then runs the privacy scan first and stops if it finds something. Undo with
`git config --unset core.hooksPath`.

## Merging pull requests / 合并 PR

```sh
tools/merge-prs.sh 3 2 5            # merge in this order in a temp folder, run every check, push nothing
tools/merge-prs.sh --push 3 2 5     # the same, then push main
tools/merge-prs.sh --push 3@5261f98 2@ab12cd3   # only if each PR is still at the commit you reviewed
tools/merge-prs.sh --resolve-from origin/claude/integration-preview 3 4 5   # a conflicted file is taken from that branch
```

The script merges as `open-jobhunt`, runs install, tests, type check, lint, pipeline tests, the privacy scan (with
your `.privacy-patterns.local` and the open-jobhunt identity check) and gitleaks if installed, and pushes only with `--push`, never with force.

## Fake values in tests / 测试里的假数据

Use `example.com` / `example.edu` / `.local` emails, `555` phone numbers and `linkedin.com/in/sample`. A line that
must hold something else can end with the comment `privacy-scan: allow`.

Tests and screenshots never use a real AI: set `OJ_AI_CLAUDE` / `OJ_AI_CODEX` to a stand-in
(`web/scripts/fixtures/fake-ai.mjs`), and `OJ_DATA_DIR` to a temporary folder.
测试和截图都不用真的 AI：把 `OJ_AI_CLAUDE` / `OJ_AI_CODEX` 指到替身程序（`web/scripts/fixtures/fake-ai.mjs`），
`OJ_DATA_DIR` 指到临时文件夹。
