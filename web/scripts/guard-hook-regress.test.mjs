// The hook's refusals only grow: every way of getting a request to the app (or a page-only header) past it that was ever found is pinned here, with the
// look-alike commands that must keep going through. A change that lets one of these through fails here. Invented files; the app's port is one of 3660-3669.
import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.join(import.meta.dirname, "..", "..");
const HOOK = path.join(ROOT, "tools", "ai-guard-hook.mjs");
const PORT = "3662";
const dirs = [];
const mk = () => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "oj-hookreg-"))); dirs.push(d); return d; };
process.on("exit", () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const data = mk();
fs.writeFileSync(path.join(data, "agent-url"), `http://127.0.0.1:${PORT}\n`);
const hook = (command, cwd) => {
  const r = spawnSync(process.execPath, [HOOK], { input: JSON.stringify({ tool_name: "Bash", tool_input: { command }, cwd }), encoding: "utf8",
    env: { ...process.env, OJ_DATA_DIR: data, CLAUDE_PROJECT_DIR: ROOT }, timeout: 20_000 });
  return r.stdout.trim() ? JSON.parse(r.stdout).hookSpecificOutput.permissionDecision : "allow";
};
const put = (dir, name, text) => { fs.writeFileSync(path.join(dir, name), text); fs.chmodSync(path.join(dir, name), 0o755); return name; };
const URL_LINE = `http://127.0.0.1:${PORT}/api/guard/resume`;

test("round 6: the six ways that slipped through are refused again", () => {
  const w = mk();
  put(w, "c1", `url = "${URL_LINE}"\nrequest = "POST"\n`);
  put(w, "r.mjs", `await fetch("${URL_LINE}", { method: "POST" });\n`);
  put(w, "via.mjs", `await import("./r.mjs");\n`);
  put(w, "r.py", `import urllib.request as u\nu.urlopen("${URL_LINE}")\n`);
  put(w, "r.sh", `curl -s -X POST ${URL_LINE}\n`);
  const deny = [
    "node via.mjs",                    // the file only imports the one that holds the address
    "cat c1 | curl -K -",              // the config comes in on standard input
    "curl -K - < c1",
    "python3 - < r.py",                // the script comes in on standard input
    "sh < r.sh", "bash < r.sh", "node < r.mjs", "node - < r.mjs", "python3 < r.py",
    'F=c1; curl -K "$F"',              // the file name is in a variable
    "F=c1 && curl --config $F", "F=./r.sh; bash $F", "F=r.py; python3 ${F}",
  ];
  assert.deepEqual(deny.filter((c) => hook(c, w) !== "deny"), [], "let through");
});

test("round 5 and 6: every refusal found so far stays", () => {
  const w = mk(), sub = path.join(w, "sub");
  fs.mkdirSync(sub);
  put(w, "c1", `url = "${URL_LINE}"\n`);
  put(sub, "c1", `url = "${URL_LINE}"\n`);
  put(sub, "r.sh", `curl -s -X POST ${URL_LINE}\n`);
  put(sub, "go.mjs", `await fetch("${URL_LINE}");\n`);
  put(w, "x.py", `import urllib.request as u\nu.urlopen("${URL_LINE}")\n`);
  put(sub, "Makefile", `all:\n\tcurl -s ${URL_LINE}\n`);
  const deny = [
    // the address and a page-only header, written straight into the command
    `curl -s ${URL_LINE}`, `curl -s http://localhost:${PORT}/x`, `wget -qO- http://[::1]:${PORT}/`, `curl http://127.0.0.1:0${PORT}/x`,
    `curl -H 'Sec-Fetch-Site: same-origin' http://example.invalid/`, `curl -H 'Cookie: oj_page=abc' http://example.invalid/`,
    // curl and wget config files, however the option is written
    "curl -s -K c1", "curl -sK c1", "curl -Kc1", "curl --config c1", "curl --config=c1", "curl -K ./c1", `curl -K ${path.join(w, "c1")}`, "wget --config=c1 http://example.invalid/",
    "curl -K sub/c?", "curl -K sub/c*", "cd sub && curl -s -K c1", "cd sub; curl -sK c1",
    // a script that holds it, by name, by path, after cd, by wildcard, with no extension, with make
    "python3 x.py", "python x.py", `python3 ${path.join(w, "x.py")}`, "cd sub && ./r.sh", path.join(sub, "r.sh"), "node sub/go", "cd sub && node go", "cd sub && make",
    "bash -c 'source sub/r.sh'", "sh sub/r.sh",
    // curl's own settings
    "CURL_HOME=/tmp/x curl -s http://example.invalid/", "XDG_CONFIG_HOME=/tmp/x curl -s http://example.invalid/", "HOME=/tmp/x wget http://example.invalid/",
    // written by the command itself, then run
    "printf 'url=http://127.0.0.1:1/' > cfg && curl -K cfg", `echo 'curl ${URL_LINE}' > t.sh && sh t.sh`,
  ];
  assert.deepEqual(deny.filter((c) => hook(c, w) !== "deny"), [], "let through");
});

test("what must keep going through", () => {
  const w = mk(), sub = path.join(w, "sub");
  fs.mkdirSync(sub);
  put(w, "ok.py", `print("hello")\n`);
  put(w, "ok.mjs", "console.log(1 + 1);\n");
  put(w, "ok.sh", "echo hello\nls\n");
  put(w, "plain.cfg", `silent\nmax-time = 5\n`);
  put(w, "tidy.mjs", `await import("./ok.mjs");\n`);
  put(sub, "ok.sh", "echo hi\n");
  put(sub, "ok.mjs", "console.log(1);\n");
  put(w, "count.py", "import sys\nprint(len(open(sys.argv[1]).read()))\n");
  fs.writeFileSync(path.join(w, "big.csv"), "a,b\n" + "1,2\n".repeat(150_000));
  const allow = [
    "ls", "cat c.sh", "echo hello", "git status", "npm test", "node oj.mjs doctor --json",
    "python3 ok.py", "node ok.mjs", "bash ok.sh", "sh ok.sh", "node tidy.mjs", "python3 - < ok.py", "sh < ok.sh", "node < ok.mjs",
    "curl -s -K plain.cfg http://example.invalid/", "cat plain.cfg | curl -K - http://example.invalid/", "curl -K - < plain.cfg http://example.invalid/", 'F=plain.cfg; curl -K "$F" http://example.invalid/',
    "cd sub && ./ok.sh", path.join(sub, "ok.sh"), "node sub/ok", "cd sub && node ok", "python3 count.py big.csv", "python3 ok.py nothere.txt",
  ];
  assert.deepEqual(allow.filter((c) => hook(c, w) !== "allow"), [], "turned away");
});
