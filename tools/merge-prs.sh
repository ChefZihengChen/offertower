#!/usr/bin/env bash
# Merge pull requests into main on your own computer, as the anonymous "open-jobhunt" author, so the merge
# commit never carries your GitHub name or email (a merge button on github.com would).
#
#   tools/merge-prs.sh 2 5 3            merge PRs #2, #5, #3 in that order, run every check, do NOT push
#   tools/merge-prs.sh --push 2 5 3     the same, then push main if everything passed
#   tools/merge-prs.sh --squash ...     one squashed commit per PR instead of a merge commit
#   tools/merge-prs.sh 3@5261f98 2@ab12cd3   only if each PR's head is still the commit you reviewed
#
# What it does, in a temporary folder (your working copy is not touched):
#   1. starts from origin/main and fetches each PR's branch (refs/pull/N/head)
#   2. merges them in the order given (stops at the first conflict: nothing is pushed)
#   3. installs and runs: npm test, type check, lint, the Python pipeline tests, the privacy scan, gitleaks if installed
#   4. with --push: pushes main (a normal push; it fails instead of overwriting if main moved meanwhile)
#
# With merge commits (the default), GitHub marks each PR as merged once main is pushed. With --squash it does not:
# close those PRs by hand. Needs git, node, npm, python3; gitleaks is optional (brew install gitleaks).

set -euo pipefail

NAME="open-jobhunt"
EMAIL="open-jobhunt@users.noreply.github.com"
REMOTE="${OJ_REMOTE:-origin}"
PUSH=0
SQUASH=0
PRS=()

for a in "$@"; do
  case "$a" in
    --push) PUSH=1 ;;
    --squash) SQUASH=1 ;;
    -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
    [0-9]*@[0-9a-f]*) PRS+=("$a") ;;
    *[!0-9]*|"") echo "not a PR number (or NUMBER@SHA): $a" >&2; exit 1 ;;
    *) PRS+=("$a") ;;
  esac
done
if [ ${#PRS[@]} -eq 0 ]; then echo "usage: tools/merge-prs.sh [--push] [--squash] PR [PR...]" >&2; exit 1; fi

say() { printf '\n== %s\n' "$*"; }
export GIT_AUTHOR_NAME="$NAME" GIT_AUTHOR_EMAIL="$EMAIL" GIT_COMMITTER_NAME="$NAME" GIT_COMMITTER_EMAIL="$EMAIL"

ROOT="$(git rev-parse --show-toplevel)"
cd "$ROOT"
WORK="$(mktemp -d "${TMPDIR:-/tmp}/oj-merge.XXXXXX")"
BRANCH="oj-merge-$$"
cleanup() {
  cd "$ROOT"
  git worktree remove --force "$WORK" >/dev/null 2>&1 || rm -rf "$WORK"
  git branch -D "$BRANCH" >/dev/null 2>&1 || true
  for r in $(git for-each-ref --format='%(refname)' refs/oj-merge/); do git update-ref -d "$r"; done
}
trap cleanup EXIT

say "fetching main and PRs ${PRS[*]} from $REMOTE"
git fetch --quiet "$REMOTE" main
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
    if ! git merge --squash --quiet "$ref"; then
      echo "CONFLICT merging PR #$n. Nothing was pushed. Fix the conflict on the PR's branch, then run again." >&2
      exit 2
    fi
    git commit --quiet -m "$title (#$n)"
  else
    if ! git merge --no-ff --quiet -m "Merge PR #$n: $title" "$ref"; then
      echo "CONFLICT merging PR #$n. Nothing was pushed. Fix the conflict on the PR's branch, then run again." >&2
      exit 2
    fi
  fi
done

say "install"
npm ci --ignore-scripts --no-audit --no-fund
npm ci --prefix web --no-audit --no-fund

say "tests"
npm test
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
