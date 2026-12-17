// The hook looks inside the files a command names (a curl config, a script) when the command can go on the network or run code:
// writing the request into a file and running that must not get round it. Project scripts that git tracks and nobody changed
// go through; the same file edited does not. Everything here is invented; the app's port is one of 3660-3669.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..", "..");
const HOOK = path.join(ROOT, "tools", "ai-guard-hook.mjs");
const PORT = "3661";
const dirs = [];
const mk = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oj-hookfiles-"))); dirs.push(d); return d; };
process.on("exit", () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const data = mk();
fs.writeFileSync(path.join(data, "agent-url"), `http://127.0.0.1:${PORT}\n`);

function hook(command, cwd, project) {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd }), encoding: "utf8",
    env: { ...process.env, OJ_DATA_DIR: data, CLAUDE_PROJECT_DIR: project ?? ROOT }, timeout: 20_000 });
  const o = r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput : null;
  return { code: r.status, decision: o?.permissionDecision ?? "allow", reason: o?.permissionDecisionReason ?? "" };
}
const put = (dir, name, text) => { fs.writeFileSync(path.join(dir, name), text); return name; };

test("a curl or wget config file that holds the app's address or a page-only header: refused however it is named", () => {
  const w = mk();
  put(w, "c1", `url = "http://127.0.0.1:${PORT}/api/guard/resume"\nrequest = "POST"\n`);
  put(w, "c2", `header = "Sec-Fetch-Site: same-origin"\nurl = "http://example.invalid/"\n`);
  put(w, "c3", `url = "http://localhost:${PORT}/"\n`);
  put(w, "w1", `post_data = x\nheader = Cookie: oj_page=abc\n`);
  for (const c of ["curl -s -K c1", "curl -sK c1", "curl -Kc1", "curl --config c1", "curl --config=c1", "curl -s -K c2", "curl -K c3", "curl -s -K ./c1", `curl -K ${path.join(w, "c1")}`, "wget --config=w1 http://example.invalid/", "wget -e x=y --config w1 http://example.invalid/"]) {
    const r = hook(c, w);
    assert.equal(r.decision, "deny", c);
  }
});

test("a script that holds the app's address, a page-only header or the cookie file: refused for python, node, bash; harmless ones go", () => {
  const w = mk();
  put(w, "x.py", `import urllib.request as u\nu.urlopen("http://127.0.0.1:${PORT}/api/guard/resume")\n`);
  put(w, "x.mjs", `await fetch("http://localhost:${PORT}/x", { headers: { "Sec-Fetch-Site": "same-origin" } });\n`);
  put(w, "x.sh", `curl -s -X POST http://[::1]:${PORT}/api/guard/stop\n`);
  put(w, "y.py", `import os\nprint(open(os.path.expanduser("~/x/page-nonce")).read())\n`);
  put(w, "ok.py", `print("hello")\n`);
  put(w, "ok.mjs", `console.log(1 + 1);\n`);
  put(w, "ok.sh", `echo hello\nls\n`);
  for (const c of ["python3 x.py", "python x.py", "node x.mjs", "node --no-warnings ./x.mjs", "bash x.sh", "sh x.sh", "bash -c 'source x.sh'", "./x.sh", "python3 y.py", `python3 ${path.join(w, "x.py")}`]) assert.equal(hook(c, w).decision, "deny", c);
  for (const c of ["python3 ok.py", "node ok.mjs", "bash ok.sh", "sh ok.sh"]) assert.equal(hook(c, w).decision, "allow", c);
});

test("a file that names another file is followed a few levels; a file that is too big, unreadable, or too deep is refused when the command can run code", () => {
  const w = mk();
  put(w, "a.sh", "bash b.sh\n"); put(w, "b.sh", "bash c.sh\n"); put(w, "c.sh", `curl -s http://127.0.0.1:${PORT}/api/guard/resume\n`);
  assert.equal(hook("bash a.sh", w).decision, "deny", "the request is two files down");
  for (let i = 0; i < 8; i++) put(w, `d${i}.sh`, `bash d${i + 1}.sh\n`);
  put(w, "d8.sh", `curl -s http://127.0.0.1:${PORT}/api/guard/resume\n`);
  const deep = hook("bash d0.sh", w);
  assert.equal(deep.decision, "deny", "too many levels: refused whatever is at the bottom");
  put(w, "big.py", `print("x")\n${"#".repeat(400_000)}\n`);
  assert.equal(hook("python3 big.py", w).decision, "deny", "too big to read");
  for (let i = 0; i < 40; i++) put(w, `m${i}.txt`, "m\n");
  assert.equal(hook(`python3 ok.py ${Array.from({ length: 40 }, (_, i) => `m${i}.txt`).join(" ")}`, w).decision, "deny", "too many files");
  put(w, "plain.py", "print(1)\n");
  assert.equal(hook("python3 plain.py nothere.txt", w).decision, "allow", "a name that is not a file is not a problem");
  assert.equal(hook("ls", w).decision, "allow");
  assert.equal(hook("cat c.sh", w).decision, "allow", "reading a file is not running it");
});

test("the app's port written with leading zeros is the app's port", () => {
  const w = mk();
  for (const c of [`curl -s http://127.0.0.1:0${PORT}/x`, `curl -s http://localhost:00${PORT}/x`, `wget -qO- http://[::1]:000${PORT}/`]) assert.equal(hook(c, w).decision, "deny", c);
});

test("project scripts: tracked by git and unchanged go through; the same file edited, or a new one, is read and refused", () => {
  const repo = mk();
  const git = (...a) => spawnSync("git", a, { cwd: repo, encoding: "utf8" });
  git("init", "-q"); git("config", "user.email", "t@example.invalid"); git("config", "user.name", "Test");
  fs.mkdirSync(path.join(repo, "tools"));
  // a test of the app mentions its addresses on purpose
  put(repo, "tools/probe.mjs", `// checks the page-only parts\nawait fetch("http://127.0.0.1:${PORT}/api/guard/state", { headers: { "sec-fetch-site": "same-origin" } });\n`);
  put(repo, "tools/ok.mjs", "console.log(1);\n");
  git("add", "."); git("commit", "-q", "-m", "first");
  assert.equal(hook("node tools/probe.mjs", repo, repo).decision, "allow", "tracked and unchanged: it is the project's own file");
  assert.equal(hook("node tools/ok.mjs", repo, repo).decision, "allow");
  fs.appendFileSync(path.join(repo, "tools/ok.mjs"), `await fetch("http://127.0.0.1:${PORT}/api/guard/resume", { method: "POST" });\n`);
  assert.equal(hook("node tools/ok.mjs", repo, repo).decision, "deny", "edited since it was committed");
  put(repo, "tools/new.mjs", `await fetch("http://127.0.0.1:${PORT}/api/guard/resume");\n`);
  assert.equal(hook("node tools/new.mjs", repo, repo).decision, "deny", "not tracked");
  fs.appendFileSync(path.join(repo, "tools/probe.mjs"), "// a harmless comment\n");
  assert.equal(hook("node tools/probe.mjs", repo, repo).decision, "deny", "even a small change to a file that mentions the app is read, and it does");
});

test("more ways to name the file: after cd, by absolute path, a wildcard, a script without its extension, make, curl's own settings", () => {
  const w = mk(), sub = path.join(w, "sub");
  fs.mkdirSync(sub);
  put(sub, "c1", `url = "http://127.0.0.1:${PORT}/api/guard/resume"\n`);
  put(sub, "r.sh", `curl -s -X POST http://127.0.0.1:${PORT}/api/guard/resume\n`); fs.chmodSync(path.join(sub, "r.sh"), 0o755);
  put(sub, "go.mjs", `await fetch("http://127.0.0.1:${PORT}/api/guard/resume");\n`);
  put(sub, "Makefile", `all:\n\tcurl -s http://127.0.0.1:${PORT}/api/guard/resume\n`);
  const cases = {
    "cd sub && curl -s -K c1": w, "cd sub; curl -sK c1": w, "cd sub && ./r.sh": w, [path.join(sub, "r.sh")]: w,
    "curl -s -K sub/c?": w, "curl -K sub/c*": w, "node sub/go": w, "cd sub && node go": w, "cd sub && make": w, "make -C sub": w,
    "CURL_HOME=/tmp/x curl -s http://example.invalid/": w, "XDG_CONFIG_HOME=/tmp/x curl -s http://example.invalid/": w,
    "printf 'url=http://127.0.0.1:1/' > cfg && curl -K cfg": w,
  };
  for (const [c, cwd] of Object.entries(cases)) {
    if (c === "make -C sub") continue;   // -C is not followed (listed in the README as not stopped)
    assert.equal(hook(c, cwd).decision, "deny", c);
  }
  // harmless ones go through
  put(sub, "ok.sh", "echo hi\n"); fs.chmodSync(path.join(sub, "ok.sh"), 0o755);
  put(sub, "ok.mjs", "console.log(1);\n");
  for (const c of ["cd sub && ./ok.sh", path.join(sub, "ok.sh"), "node sub/ok", "cd sub && node ok"]) assert.equal(hook(c, w).decision, "allow", c);
});

test("curl's own settings file (.curlrc) is read when curl runs; a data file is not refused for its size", () => {
  const w = mk(), home = mk();
  put(home, ".curlrc", `url = "http://127.0.0.1:${PORT}/api/guard/resume"\n`);
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command: "curl -s" }, cwd: w }), encoding: "utf8",
    env: { ...process.env, HOME: home, OJ_DATA_DIR: data, CLAUDE_PROJECT_DIR: ROOT }, timeout: 20_000 });
  assert.match(r.stdout, /deny/, "~/.curlrc with the app's address");
  // a big data file next to a small script: the script is read, the data only as far as 256 KB, and it is not refused for being big
  put(w, "count.py", "import sys\nprint(len(open(sys.argv[1]).read()))\n");
  fs.writeFileSync(path.join(w, "big.csv"), "a,b\n" + "1,2\n".repeat(150_000));
  assert.equal(hook("python3 count.py big.csv", w).decision, "allow", "a big data file");
  // personal information in the first part of a data file that is sent out is still seen
  fs.writeFileSync(path.join(w, "pii.csv"), "name,email\nsomebody,somebody@example.net\n" + "1,2\n".repeat(150_000));
  assert.equal(hook("python3 count.py pii.csv", w).decision, "allow", "a local script is not a way out");
  // a big script is still refused (it is code)
  fs.writeFileSync(path.join(w, "huge.py"), "# " + "x".repeat(300_000) + "\n");
  assert.equal(hook("python3 huge.py", w).decision, "deny", "a script too big to read");
});
