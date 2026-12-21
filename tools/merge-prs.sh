#!/usr/bin/env bash
# Merge pull requests into main on your own computer, as the anonymous "open-jobhunt" author, so the merge
# commit never carries your GitHub name or email (a merge button on github.com would).
#
#   tools/merge-prs.sh 2 5 3            merge PRs #2, #5, #3 in that order, run every check, do NOT push
#   tools/merge-prs.sh --push 2 5 3     the same, then push main if everything passed
#   tools/merge-prs.sh --squash ...     one squashed commit per PR instead of a merge commit
#   tools/merge-prs.sh 3@5261f98 2@ab12cd3   only if each PR's head is still the commit you reviewed
#   OJ_TEST_CONCURRENCY=4 tools/merge-prs.sh ...
#                                       run 4 test files at a time (a laptop on battery): the same tests
#   tools/merge-prs.sh --resolve-from origin/claude/integration-preview 3 4 ...
#                                       when a merge conflicts, take each conflicted file as it is on that branch
#                                       (a preview where the conflicts were already resolved and tested), then go on
#
# What it does, in a temporary folder (your working copy is not touched):
#   1. starts from origin/main and fetches each PR's branch (refs/pull/N/head)
#   2. merges them in the order given (stops at the first conflict: nothing is pushed)
#   3. installs and runs: npm test (with the browser tests: see below), type check, lint, the Python pipeline tests,
#      the privacy scan, gitleaks if installed
#   4. with --push: pushes main (a normal push; it fails instead of overwriting if main moved meanwhile)
#
# With merge commits (the default), GitHub marks each PR as merged once main is pushed. With --squash it does not:
# close those PRs by hand. Needs git, node, npm, python3; gitleaks is optional (brew install gitleaks).
#
# The browser tests are part of every merge: GitHub does not run them on its own. They need Playwright with Chromium,
# kept outside the repository (no lockfile changes). It is found through NODE_PATH if that already has it, otherwise in
# OJ_PLAYWRIGHT_DIR (default ~/.cache/open-jobhunt/playwright). If it is not there the script stops before merging and
# prints the one command that installs it. A browser test that skips itself anyway fails the run.

set -euo pipefail

PLAYWRIGHT_VERSION="1.66.0"   # the same as .github/workflows/ci.yml
# a test that skips itself for want of a browser says so in its skip message; any of these in the test output fails the run
# (tools/merge-prs.test.mjs checks that every such message in web/scripts matches)
BROWSER_SKIP_RE='#.*(playwright.*not installed|chromium.*not available)'

NAME="open-jobhunt"
EMAIL="open-jobhunt@users.noreply.github.com"
REMOTE="${OJ_REMOTE:-origin}"
PUSH=0
SQUASH=0
RESOLVE=""
PRS=()

while [ $# -gt 0 ]; do
  a="$1"; shift
  case "$a" in
    --resolve-from) RESOLVE="${1:-}"; shift || true; [ -n "$RESOLVE" ] || { echo "--resolve-from needs a branch" >&2; exit 1; } ;;
    --push) PUSH=1 ;;
    --squash) SQUASH=1 ;;
    -h|--help) sed -n '2,28p' "$0"; exit 0 ;;
    [0-9]*@[0-9a-f]*) PRS+=("$a") ;;
    *[!0-9]*|"") echo "not a PR number (or NUMBER@SHA): $a" >&2; exit 1 ;;
    *) PRS+=("$a") ;;
  esac
done
if [ ${#PRS[@]} -eq 0 ]; then echo "usage: tools/merge-prs.sh [--push] [--squash] PR [PR...]" >&2; exit 1; fi

say() { printf '\n== %s\n' "$*"; }
# After a conflicted merge: with --resolve-from, take every conflicted file from that branch and go on; without it
# (or when a conflicted file is not on that branch), stop. Returns 0 when resolved.
resolve() {
  local files f
  files="$(git diff --name-only --diff-filter=U)"
  if [ -z "$RESOLVE" ] || [ -z "$files" ]; then return 1; fi
  while IFS= read -r f; do
    if ! git cat-file -e "$RESOLVE_REF:$f" 2>/dev/null; then echo "  $f is not on $RESOLVE" >&2; return 1; fi
    git checkout "$RESOLVE_REF" -- "$f"
    git add -- "$f"
    echo "  conflict in $f: taken from $RESOLVE"
  done <<EOF_FILES
$files
EOF_FILES
}
export GIT_AUTHOR_NAME="$NAME" GIT_AUTHOR_EMAIL="$EMAIL" GIT_COMMITTER_NAME="$NAME" GIT_COMMITTER_EMAIL="$EMAIL"

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/oj-merge.XXXXXX")"
BRANCH="oj-merge-$$"
TEST_LOG=""
cleanup() {
  [ -n "$TEST_LOG" ] && rm -f "$TEST_LOG"
  cd "$ROOT"
  git worktree remove --force "$WORK" >/dev/null 2>&1 || rm -rf "$WORK"
  git branch -D "$BRANCH" >/dev/null 2>&1 || true
  for r in $(git for-each-ref --format='%(refname)' refs/oj-merge/); do git update-ref -d "$r"; done
}
trap cleanup EXIT

say "browser for the tests"
PW_DIR="${OJ_PLAYWRIGHT_DIR:-$HOME/.cache/open-jobhunt/playwright}"
if ! node -e 'require.resolve("playwright")' >/dev/null 2>&1; then
  export NODE_PATH="$PW_DIR/node_modules${NODE_PATH:+:$NODE_PATH}"
fi
if ! node -e 'require("playwright").chromium.launch().then((b) => b.close())' >/dev/null 2>&1; then
  echo "Playwright with Chromium was not found (looked in NODE_PATH and $PW_DIR). Nothing was merged." >&2
  echo "Install it once (about 200 MB, outside the repository), then run again:" >&2
  echo "  npm install --prefix \"$PW_DIR\" --no-save --no-audit --no-fund playwright@$PLAYWRIGHT_VERSION && \"$PW_DIR/node_modules/.bin/playwright\" install chromium" >&2
  exit 2
fi
echo "Playwright: $(node -e 'console.log(require.resolve("playwright"))')"

say "fetching main and PRs ${PRS[*]} from $REMOTE"
git fetch --quiet "$REMOTE" main
if [ -n "$RESOLVE" ]; then
  git fetch --quiet "$REMOTE" "+refs/heads/${RESOLVE#"$REMOTE"/}:refs/oj-merge/resolve"
  RESOLVE_REF="refs/oj-merge/resolve"
fi
for a in "${PRS[@]}"; do
  n="${a%%@*}"
  git fetch --quiet "$REMOTE" "+refs/pull/$n/head:refs/oj-merge/pr-$n"
  if [ "$a" != "$n" ]; then
    want="${a#*@}"
    got="$(git rev-parse "refs/oj-merge/pr-$n")"
    case "$got" in
      "$want"*) ;;
      *) echo "PR #$n is now at ${got:0:7}, not the $want you gave. Nothing was merged. Review the new commits, then run again." >&2; exit 2 ;;
    esac
  fi
done
git worktree add --quiet -b "$BRANCH" "$WORK" "$REMOTE/main"
cd "$WORK"

for a in "${PRS[@]}"; do
  n="${a%%@*}"
  ref="refs/oj-merge/pr-$n"
  title="$(git log -1 --format=%s "$ref")"
  if command -v gh >/dev/null 2>&1; then
    t="$(gh api "repos/{owner}/{repo}/pulls/$n" --jq .title 2>/dev/null || true)"
    [ -n "$t" ] && title="$t"
  fi
  say "merging PR #$n: $title"
  if [ "$SQUASH" = 1 ]; then
    if ! git merge --squash --quiet "$ref" && ! resolve; then
      echo "CONFLICT merging PR #$n. Nothing was pushed. Fix the conflict on the PR's branch, then run again." >&2
      exit 2
    fi
    git commit --quiet -m "$title (#$n)"
  else
    if ! git merge --no-ff --quiet -m "Merge PR #$n: $title" "$ref"; then
      if resolve; then git commit --quiet --no-edit -m "Merge PR #$n: $title"; continue; fi
      echo "CONFLICT merging PR #$n. Nothing was pushed. Fix the conflict on the PR's branch, then run again." >&2
      exit 2
    fi
  fi
done

say "install"
npm ci --ignore-scripts --no-audit --no-fund
npm ci --prefix web --no-audit --no-fund

say "tests"
unset OJ_NO_REAL_EXT   # it would skip the tests that load the real extension
TEST_LOG="$(mktemp "${TMPDIR:-/tmp}/oj-merge-tests.XXXXXX")"
run_tests() {
  if [ -z "${OJ_TEST_CONCURRENCY:-}" ]; then npm test; return; fi
  # the same tests as "npm test", fewer files at a time: on battery (low power) many servers starting at once time out
  echo "($OJ_TEST_CONCURRENCY test files at a time)"
  (cd web && node --test --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test-concurrency="$OJ_TEST_CONCURRENCY" scripts/*.test.mjs) \
    && node --test tools/*.test.mjs
}
run_tests 2>&1 | tee "$TEST_LOG"
# the browser tests skip themselves when they cannot start a browser; here that is a failure, not a pass
if grep -iqE "$BROWSER_SKIP_RE" "$TEST_LOG"; then
  grep -iE "$BROWSER_SKIP_RE" "$TEST_LOG" | head -5 >&2
  echo "Browser tests were skipped (no browser). Nothing was pushed." >&2
  exit 1
fi
say "type check"
npm run typecheck
say "lint"
npm run lint
if ls pipeline/test_*.py >/dev/null 2>&1; then
  say "pipeline tests"
  for t in pipeline/test_*.py; do python3 "$t"; done
fi

say "privacy scan"
# your own .privacy-patterns.local (not in git) is used too
[ -f "$ROOT/.privacy-patterns.local" ] && cp "$ROOT/.privacy-patterns.local" "$WORK/.privacy-patterns.local"
# every commit about to reach main must carry the anonymous identity, as CI checks after the push
OJ_REQUIRED_IDENTITY="$NAME <$EMAIL>" node tools/privacy-scan.mjs
rm -f "$WORK/.privacy-patterns.local"
if command -v gitleaks >/dev/null 2>&1; then
  say "gitleaks"
  gitleaks git --redact --no-banner --log-opts="--full-history HEAD" .
else
  echo "(gitleaks not installed: skipped here, CI runs it after the push)"
fi

say "result"
git log --format='%h %an <%ae>  %s' "$REMOTE/main..HEAD" --first-parent
if [ "$PUSH" = 1 ]; then
  say "pushing main"
  git push "$REMOTE" HEAD:main
  echo "Done. Main is pushed."
  if [ "$SQUASH" = 1 ]; then echo "Squashed: close PRs ${PRS[*]%%@*} on GitHub by hand."; fi
else
  echo
  echo "All checks passed. Nothing was pushed. To push, run again with --push."
fi
