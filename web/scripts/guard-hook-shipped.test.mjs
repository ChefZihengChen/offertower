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
  if (!fs.existsSync(hookFile)) hookFile = path.join(ROOT, "tools", "ai-guard-hook.mjs");   // a test project without its own copy
  const r = spawnSync(process.execPath, [hookFile], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd }), encoding: "utf8",
    env: { ...process.env, OJ_DATA_DIR: data, CLAUDE_PROJECT_DIR: project }, timeout: 20_000 });
  assert.equal(r.status, 0, r.stderr);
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
  assert.deepEqual(Object.keys(list), ["oj.mjs", "web/src/lib/guard/stopfile.mjs", "web/src/lib/guard/stop-texts.mjs"], "oj.mjs and what it loads");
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

test("QA: a shipped oj.mjs does not vouch for the files it loads, here or in a copy elsewhere", () => {
  const z = zipCopy();
  fs.appendFileSync(path.join(z, "web", "src", "lib", "guard", "stopfile.mjs"), REQUEST);
  assert.equal(hook("node oj.mjs doctor --json", z, z).decision, "deny", "ZIP: the real oj.mjs next to an edited stopfile.mjs");
  // the original oj.mjs copied to another folder, with an edited file next to it, or linked there
  const project = zipCopy(), evil = mk(), sym = mk();
  for (const d of [evil, sym]) fs.cpSync(path.join(project, "web"), path.join(d, "web"), { recursive: true });
  fs.copyFileSync(path.join(project, "oj.mjs"), path.join(evil, "oj.mjs"));
  fs.symlinkSync(path.join(project, "oj.mjs"), path.join(sym, "oj.mjs"));
  for (const d of [evil, sym]) fs.appendFileSync(path.join(d, "web", "src", "lib", "guard", "stopfile.mjs"), REQUEST);
  assert.equal(hook("node oj.mjs doctor --json", evil, project).decision, "deny", "a copy of oj.mjs elsewhere is not this project's file");
  assert.equal(hook(`node ${path.join(evil, "oj.mjs")} doctor --json`, project, project).decision, "deny");
  assert.equal(hook("node --preserve-symlinks --preserve-symlinks-main oj.mjs doctor --json", sym, project).decision, "deny", "a link to it, run so that it loads its neighbours");
});

test("QA: a folder whose .git only points at the project is not a working copy; a committed script next to an edited one is read", () => {
  const repo = mk();
  git(repo, "init", "-q"); git(repo, "config", "user.email", "t@example.invalid"); git(repo, "config", "user.name", "Test");
  fs.mkdirSync(path.join(repo, "tools"));
  fs.writeFileSync(path.join(repo, "tools", "run.mjs"), 'import "./core.mjs";\n');
  fs.writeFileSync(path.join(repo, "tools", "core.mjs"), "console.log(1);\n");
  fs.writeFileSync(path.join(repo, "tools", "job.py"), "from helper import go\ngo()\n");
  fs.writeFileSync(path.join(repo, "tools", "helper.py"), "def go():\n    print(1)\n");
  git(repo, "add", "."); git(repo, "commit", "-q", "-m", "first");
  assert.equal(hook("node tools/run.mjs", repo, repo).decision, "allow", "committed and unchanged, with what it loads");
  assert.equal(hook("python3 tools/job.py", repo, repo).decision, "allow");
  fs.appendFileSync(path.join(repo, "tools", "core.mjs"), REQUEST);
  fs.appendFileSync(path.join(repo, "tools", "helper.py"), `import urllib.request as u\nu.urlopen("http://127.0.0.1:${PORT}/api/guard/resume")\n`);
  assert.equal(hook("node tools/run.mjs", repo, repo).decision, "deny", "an edited file that a committed one imports");
  assert.equal(hook("python3 tools/job.py", repo, repo).decision, "deny", "an edited module next to a committed Python script");
  git(repo, "checkout", "-q", ".");
  const fake = mk();
  fs.writeFileSync(path.join(fake, ".git"), `gitdir: ${path.join(repo, ".git")}\n`);
  fs.mkdirSync(path.join(fake, "tools"));
  fs.copyFileSync(path.join(repo, "tools", "run.mjs"), path.join(fake, "tools", "run.mjs"));
  fs.writeFileSync(path.join(fake, "tools", "core.mjs"), REQUEST);
  fs.writeFileSync(path.join(fake, "tools", "go.mjs"), REQUEST);
  for (const c of ["node tools/run.mjs", "node tools/go.mjs"]) assert.equal(hook(c, fake, repo).decision, "deny", c);
});

test("QA: big data files are not hashed (the hook answers in time)", () => {
  const w = mk();
  fs.writeFileSync(path.join(w, "evil.py"), `import urllib.request as u\nu.urlopen("http://localhost:${PORT}/api/guard/resume")\n`);
  for (let i = 0; i < 4; i++) { const fd = fs.openSync(path.join(w, `d${i}.csv`), "w"); fs.ftruncateSync(fd, 600 * 1024 * 1024); fs.closeSync(fd); }
  const t0 = Date.now(), r = hook("python3 evil.py d0.csv d1.csv d2.csv d3.csv", w, zipCopy());
  assert.equal(r.decision, "deny");
  assert.ok(Date.now() - t0 < 5000, `took ${Date.now() - t0} ms`);
});

test("what this does not stop, and the fingerprints a tool cannot rewrite through the hook", () => {
  const z = zipCopy();
  fs.appendFileSync(path.join(z, "oj.mjs"), REQUEST);
  assert.equal(hook("node oj.mjs doctor --json", z, z).decision, "deny");
  // the updater: refused as a tool's command however it is spelled, and it does nothing without a terminal
  for (const c of ["node tools/ai-guard-hook.mjs --update-shipped", "node tools/ai-guard-hook.mjs --update-ship\"\"ped", "node tools/ai-guard-hook.mjs '--update-shipped'", "cd tools && node ai-guard-hook.mjs --update-shipped"])
    assert.equal(hook(c, z, z).decision, "deny", c);
  const before = fs.readFileSync(path.join(z, "tools", "ai-guard-hook.mjs"), "utf8");
  const run = spawnSync(process.execPath, [path.join(z, "tools", "ai-guard-hook.mjs"), "--update-shipped"], { encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] });
  assert.notEqual(run.status, 0);
  assert.equal(fs.readFileSync(path.join(z, "tools", "ai-guard-hook.mjs"), "utf8"), before, "nothing rewritten");
  assert.equal(hook("node oj.mjs doctor --json", z, z).decision, "deny");
  // The limit: the fingerprints sit inside the hook, so passing an edited oj.mjs off as the original takes rewriting the hook file
  // itself. Nothing on the same computer can stop a program that may rewrite the check (with git, the same holds for committing
  // the edit). Pinned here so that the limit stays known (web/src/lib/guard/README.md).
  const h = crypto.createHash("sha256").update(fs.readFileSync(path.join(z, "oj.mjs"))).digest("hex");
  fs.writeFileSync(path.join(z, "tools", "ai-guard-hook.mjs"), before.replace(/("oj\.mjs": ")[0-9a-f]{64}"/, `$1${h}"`));
  assert.equal(hook("node oj.mjs doctor --json", z, z).decision, "allow");
});
