// tools/merge-prs.sh fails a merge when a browser test skipped itself. It finds those by their skip messages, so every
// such message in web/scripts must match its pattern: a new message that does not would let a merge pass untested.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const script = fs.readFileSync(path.join(root, "tools/merge-prs.sh"), "utf8");

test("every skip message of a browser test matches the pattern merge-prs.sh fails on", () => {
  const m = script.match(/^BROWSER_SKIP_RE='([^']+)'$/m);
  assert.ok(m, "BROWSER_SKIP_RE is set in merge-prs.sh");
  const re = new RegExp(m[1], "i");   // grep -iE
  const dir = path.join(root, "web/scripts");
  const found = [];
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".test.mjs"))) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    for (const [, s] of src.matchAll(/"([^"\n]*(?:playwright|chromium|browser)[^"\n]*(?:not installed|not available|not found|missing)[^"\n]*)"/gi)) found.push([f, s]);
  }
  assert.ok(found.length >= 3, `found the browser skip messages (${found.length})`);
  for (const [f, s] of found) {
    assert.match(`ok 1 - a test # SKIP ${s}`, re, `${f}: "${s}" (TAP)`);
    assert.match(`﹣ a test (1ms) # ${s}`, re, `${f}: "${s}" (spec)`);
  }
  assert.doesNotMatch("✔ the browser opens (12ms)", re, "a passing test is not taken for a skip");
});

test("merge-prs.sh unsets OJ_NO_REAL_EXT and stops when no browser can start", () => {
  assert.match(script, /^unset OJ_NO_REAL_EXT/m);
  assert.match(script, /chromium\.launch\(\)/);
  assert.match(script, /set -euo pipefail/);
});
