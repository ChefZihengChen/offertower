#!/usr/bin/env bash
# Before going public: delete the branches on GitHub that are no longer needed, so only main is left.
#
#   tools/prune-branches.sh            list what would be deleted, delete nothing
#   tools/prune-branches.sh --delete   delete them on GitHub (asks once before it starts)
#
# Deleted: every branch whose last commit is already in main, every dependabot/* branch, and the old previews named
# below. Kept: main, and any branch that still has work main does not have (they are listed so you can decide).
# A deleted branch can be pushed again from any clone that still has it, as long as you have not deleted it there too.
set -euo pipefail

STALE=(claude/integration-preview claude/integration-preview-v2 claude/security-web-import)

cd "$(git rev-parse --show-toplevel)"
git fetch --prune --quiet origin

delete=()
keep=()
for ref in $(git for-each-ref --format='%(refname:strip=3)' refs/remotes/origin/); do
  [ "$ref" = "HEAD" ] || [ "$ref" = "main" ] && continue
  if git merge-base --is-ancestor "origin/$ref" origin/main || [[ "$ref" == dependabot/* ]] || [[ " ${STALE[*]} " == *" $ref "* ]]; then
    delete+=("$ref")
  else
    keep+=("$ref ($(git rev-list --count "origin/main..origin/$ref") commit(s) not in main)")
  fi
done

echo "To delete (${#delete[@]}):"
printf '  %s\n' "${delete[@]}"
echo "Kept, still has work main does not have (${#keep[@]}):"
[ ${#keep[@]} -gt 0 ] && printf '  %s\n' "${keep[@]}"

if [ "${1:-}" != "--delete" ]; then
  echo "Nothing deleted. Run again with --delete to delete the first list on GitHub."
  exit 0
fi
[ ${#delete[@]} -eq 0 ] && exit 0
read -r -p "Delete these ${#delete[@]} branches on GitHub? Type yes: " ok
[ "$ok" = "yes" ] || { echo "Stopped, nothing deleted."; exit 1; }
for ref in "${delete[@]}"; do git push --quiet origin --delete "$ref" && echo "deleted $ref"; done
