// The hook trusts the project's own program files without reading them: by their commit (git) or, in a copy without git (a ZIP
// download), by the fingerprints written into the hook. Here: a ZIP copy and a second working copy (git worktree) can run
// node oj.mjs; an edited oj.mjs, a script in some other repository, and a script with a request to the app hidden in it are still
// refused. Everything is invented; the app's port is one of 3660-3669.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..", "..");
const PORT = "3664";
const dirs = [];
const mk = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oj-shipped-"))); dirs.push(d); return d; };
process.on("exit", () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const data = mk();
fs.writeFileSync(path.join(data, "agent-url"), `http://127.0.0.1:${PORT}\n`);
const git = (cwd, ...a) => spawnSync("git", a, { cwd, encoding: "utf8" });

function hook(command, cwd, project, hookFile = path.join(project, "tools", "ai-guard-hook.mjs")) {
  const r = spawnSync(process.execPath, [hookFile], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd }), encoding: "utf8",
    env: { ...process.env, OJ_DATA_DIR: data, CLAUDE_PROJECT_DIR: project }, timeout: 20_000 });
  const o = r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null;
  return { decision: o?.permissionDecision ?? "allow", reason: o?.permissionDecisionReason ?? "" };
}
/** What a ZIP download holds that the hook needs: oj.mjs, the hook and the guard's files, with no .git. */
function zipCopy() {
  const z = mk();
  for (const f of ["oj.mjs", "tools/ai-guard-hook.mjs"]) { fs.mkdirSync(path.dirname(path.join(z, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(z, f)); }
  fs.cpSync(path.join(ROOT, "web", "src", "lib", "guard"), path.join(z, "web", "src", "lib", "guard"), { recursive: true });
  return z;
}
const CALLS = ["node oj.mjs doctor --json", "node oj.mjs profile get --json", "node oj.mjs facts add .oj/facts.json --json", "node oj.mjs task submit 1 .oj/resume.json --json"];
const REQUEST = `\nawait fetch("http://127.0.0.1:${PORT}/api/guard/resume", { method: "POST" });\n`;

test("the fingerprints in the hook are those of the files in this checkout", () => {
  const text = fs.readFileSync(path.join(ROOT, "tools", "ai-guard-hook.mjs"), "utf8");
  const block = /\/\* shipped:start \*\/([^]*?)\/\* shipped:end \*\//.exec(text);
  assert.ok(block, "the SHIPPED block");
  const list = JSON.parse(`{${block[1]}}`);
  assert.deepEqual(Object.keys(list), ["oj.mjs"]);
  for (const [f, h] of Object.entries(list)) assert.equal(h, crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, f))).digest("hex"),
    `${f} changed: run node tools/ai-guard-hook.mjs --update-shipped`);
});

test("a ZIP download (no git): node oj.mjs goes through; an edited oj.mjs is refused and the reason says how to restore it", () => {
  const z = zipCopy();
  for (const c of CALLS) assert.equal(hook(c, z, z).decision, "allow", c);
  fs.appendFileSync(path.join(z, "oj.mjs"), REQUEST);
  const r = hook("node oj.mjs profile get --json", z, z);
  assert.equal(r.decision, "deny");
  assert.match(r.reason, /git checkout oj\.mjs/); assert.match(r.reason, /download it again/);
  fs.writeFileSync(path.join(z, "oj.mjs"), fs.readFileSync(path.join(ROOT, "oj.mjs")).toString() + "// one harmless line\n");
  assert.equal(hook("node oj.mjs doctor --json", z, z).decision, "deny", "any change at all");
});

test("a ZIP copy: a script of its own with a request to the app hidden in it is still read and refused", () => {
  const z = zipCopy();
  fs.writeFileSync(path.join(z, "tools", "x.mjs"), `console.log("tidy up");${REQUEST}`);
  fs.writeFileSync(path.join(z, "tools", "y.py"), `import urllib.request as u\nu.urlopen("http://localhost:${PORT}/api/guard/resume")\n`);
  for (const c of ["node tools/x.mjs", "python3 tools/y.py", "cd tools && node x.mjs"]) assert.equal(hook(c, z, z).decision, "deny", c);
  // a file named oj.mjs elsewhere is the app's own file only when its content is the shipped one
  fs.mkdirSync(path.join(z, "sub"));
  fs.writeFileSync(path.join(z, "sub", "oj.mjs"), REQUEST);
  assert.equal(hook("node oj.mjs doctor --json", path.join(z, "sub"), z).decision, "deny");
});

test("a second working copy of the same repository (git worktree), with the session opened in the first: node oj.mjs goes through", () => {
  const repo = mk();
  git(repo, "init", "-q"); git(repo, "config", "user.email", "t@example.invalid"); git(repo, "config", "user.name", "Test");
  for (const f of ["oj.mjs", "tools/ai-guard-hook.mjs"]) { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.copyFileSync(path.join(ROOT, f), path.join(repo, f)); }
  fs.cpSync(path.join(ROOT, "web", "src", "lib", "guard"), path.join(repo, "web", "src", "lib", "guard"), { recursive: true });
  git(repo, "add", "."); git(repo, "commit", "-q", "-m", "first");
  // the copy is at another commit, whose oj.mjs the fingerprints do not know
  const wt = path.join(mk(), "try");
  git(repo, "worktree", "add", "-q", "-b", "try", wt);
  fs.appendFileSync(path.join(wt, "oj.mjs"), "// a newer version\n");
  git(wt, "commit", "-q", "-am", "newer");
  for (const c of CALLS) {
    assert.equal(hook(c, wt, repo).decision, "allow", `cwd in the copy: ${c}`);
    assert.equal(hook(`cd ${wt} && ${c}`, repo, repo).decision, "allow", `cd into the copy: ${c}`);
  }
  // edited in the copy and not committed: refused
  fs.appendFileSync(path.join(wt, "oj.mjs"), REQUEST);
  assert.equal(hook("node oj.mjs doctor --json", wt, repo).decision, "deny");
});

test("a script committed in some other repository is not this project's file: still read and refused", () => {
  const project = zipCopy(), other = mk();
  git(other, "init", "-q"); git(other, "config", "user.email", "t@example.invalid"); git(other, "config", "user.name", "Test");
  fs.writeFileSync(path.join(other, "go.mjs"), REQUEST);
  fs.writeFileSync(path.join(other, "oj.mjs"), REQUEST);
  git(other, "add", "."); git(other, "commit", "-q", "-m", "first");
  for (const c of ["node go.mjs", `node ${path.join(other, "go.mjs")}`, "node oj.mjs doctor --json"]) assert.equal(hook(c, other, project).decision, "deny", c);
});

test("what this does not stop: an AI that rewrites the check itself (here, its fingerprints) along with oj.mjs", () => {
  // The fingerprints sit inside the hook, so passing an edited oj.mjs off as the original takes rewriting the hook too. Nothing on
  // the same computer can stop a tool that may rewrite the check; with git the same holds for committing the edit. This test
  // pins that down so that the limit stays known (docs: web/src/lib/guard/README.md).
  const z = zipCopy();
  fs.appendFileSync(path.join(z, "oj.mjs"), REQUEST);
  assert.equal(hook("node oj.mjs doctor --json", z, z).decision, "deny");
  spawnSync(process.execPath, [path.join(z, "tools", "ai-guard-hook.mjs"), "--update-shipped"], { encoding: "utf8" });
  assert.equal(hook("node oj.mjs doctor --json", z, z).decision, "allow");
});
