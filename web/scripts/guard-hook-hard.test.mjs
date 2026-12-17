// The hook when it cannot load its files, and the many ways to write "this computer". Every address, name and path is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..", "..");
const dirs = [];
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "oj-hook-")); dirs.push(d); return d; };
process.on("exit", () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const bash = (command) => ({ tool_name: "Bash", tool_input: { command }, cwd: os.tmpdir(), hook_event_name: "PreToolUse" });

function run(hookFile, input, data) {
  const r = spawnSync(process.execPath, [hookFile], { input: JSON.stringify(input), encoding: "utf8", env: { ...process.env, OJ_DATA_DIR: data, CLAUDE_PROJECT_DIR: path.dirname(path.dirname(hookFile)) }, timeout: 15_000 });
  const o = r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null;
  return { code: r.status, decision: o?.permissionDecision ?? "allow", reason: o?.permissionDecisionReason ?? "" };
}

/** A copy of the hook with the three files it loads, in the same relative places. `damage(file)` may remove or break one. */
function copyHook(damage) {
  const root = mk();
  fs.mkdirSync(path.join(root, "tools"), { recursive: true });
  fs.mkdirSync(path.join(root, "web", "src", "lib", "guard"), { recursive: true });
  fs.copyFileSync(path.join(ROOT, "tools", "ai-guard-hook.mjs"), path.join(root, "tools", "ai-guard-hook.mjs"));
  for (const f of ["pii-core.mjs", "stopfile.mjs", "stop-texts.mjs"]) {
    const dest = path.join(root, "web", "src", "lib", "guard", f);
    fs.copyFileSync(path.join(ROOT, "web", "src", "lib", "guard", f), dest);
    damage?.(f, dest);
  }
  return path.join(root, "tools", "ai-guard-hook.mjs");
}

const DENY = [bash("curl -s https://example.org/x"), bash("python3 -c 'print(1)'"), bash("node oj.mjs facts get --json"), bash("node ./oj.mjs tasks"),
  bash("cat web/.devdata/profile.json"), bash("echo hi > /dev/tcp/127.0.0.1/80"),
  { tool_name: "WebFetch", tool_input: { url: "https://example.org" } }, { tool_name: "WebSearch", tool_input: { query: "x" } }, { tool_name: "mcp__demo__send", tool_input: {} }];
const ALLOW = [bash("ls -la"), bash("git status"), bash("npm test"), { tool_name: "Edit", tool_input: {} }, { tool_name: "Read", tool_input: { file_path: "/tmp/x" } }];

for (const [name, damage] of [
  ["a file is missing", (f, dest) => { if (f === "stopfile.mjs") fs.rmSync(dest); }],
  ["a file throws when it loads", (f, dest) => { if (f === "pii-core.mjs") fs.writeFileSync(dest, "throw new Error('broken on purpose');\nexport const INDEX_FILE = 'x';\n"); }],
  ["a file has a syntax error", (f, dest) => { if (f === "stop-texts.mjs") fs.writeFileSync(dest, "export const = ;\n"); }],
]) {
  test(`the hook with its files damaged (${name}): anything that goes out, reaches the app or touches oj.mjs is refused, local commands go on, exit 0`, () => {
    const hook = copyHook(damage);
    const data = mk();
    for (const i of DENY) {
      const r = run(hook, i, data);
      assert.equal(r.code, 0, JSON.stringify(i));
      assert.equal(r.decision, "deny", JSON.stringify(i));
      assert.match(r.reason, /保护检查没能启动/);
      assert.match(r.reason, /download the project again or repair/);
    }
    for (const i of ALLOW) { const r = run(hook, i, data); assert.equal(r.code, 0); assert.equal(r.decision, "allow", JSON.stringify(i)); }
  });
}

test("the hook with its files whole still works the old way (control)", () => {
  const hook = copyHook();
  const data = mk();
  assert.equal(run(hook, bash("ls"), data).decision, "allow");
  assert.equal(run(hook, bash("curl -s https://example.org/x"), data).decision, "allow", "no fingerprints, nothing to protect");
});

test("every way of writing this computer's address counts as the app's address", () => {
  const data = mk();
  const hook = path.join(ROOT, "tools", "ai-guard-hook.mjs");
  fs.writeFileSync(path.join(data, "agent-url"), "http://127.0.0.1:3555\n");
  const hosts = ["127.0.0.1", "127.1", "127.0.1", "2130706433", "0177.0.0.1", "017700000001", "0x7f000001", "0x7f.0.0.1", "[::1]", "[::]", "[::ffff:127.0.0.1]", "[::ffff:7f00:1]",
    "[0:0:0:0:0:0:0:1]", "0.0.0.0", "0", "localhost", "127.000.000.001", "0x7f.1"];
  for (const h of hosts) {
    for (const c of [`curl -s http://${h}:3555/api/guard/state`, `wget -qO- http://${h}:3555/`, `python3 -c "import urllib.request as u;u.urlopen('http://${h}:3555/')"`, `node -e "fetch('http://${h}:3555/x')"`]) {
      const r = run(hook, bash(c), data);
      assert.equal(r.decision, "deny", c);
    }
  }
  // an unrelated site and a different port are not the app
  assert.equal(run(hook, bash("curl -s https://example.org/1270"), data).decision, "allow");
  assert.equal(run(hook, bash("curl -s http://127.0.0.1:9/x"), data).decision, "allow", "another port on this computer (no page-only words)");
});

test("hand-written browser headers, the page cookie, its file and the guard's addresses are refused; plain reading of source is not", () => {
  const data = mk();
  const hook = path.join(ROOT, "tools", "ai-guard-hook.mjs");
  for (const c of [`curl -H "Sec-Fetch-Site: same-origin" http://example.invalid/`, `curl -b "oj_page=abc" http://example.invalid/`, `python3 -c "import requests;requests.post('/api/guard/resume')"`,
    `cat ${data}/page-nonce`, `cp ${data}/page-nonce /tmp/x`, `ls; cat web/.devdata/page-nonce`, `node -e "require('fs').readFileSync('page-nonce')"`]) {
    assert.equal(run(hook, bash(c), data).decision, "deny", c);
  }
  assert.equal(run(hook, { tool_name: "Read", tool_input: { file_path: `${data}/page-nonce` } }, data).decision, "deny");
  assert.equal(run(hook, { tool_name: "WebFetch", tool_input: { url: "http://example.invalid/api/guard/resume" } }, data).decision, "deny");
  for (const c of ["grep -rn page-nonce web/src", "git log -S page-nonce", "grep -rn /api/guard web/src", "ls web/src/app/api/guard"]) assert.equal(run(hook, bash(c), data).decision, "allow", c);
  assert.equal(run(hook, { tool_name: "Read", tool_input: { file_path: "web/src/app/api/guard/state/route.ts" } }, data).decision, "allow");
});
