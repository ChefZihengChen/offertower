// Tests for tools/privacy-scan.mjs. Run: node --test tools/
// Every "real looking" value below is built from pieces at run time, so this file itself stays clean.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { scanText, checkPath, loadExtraPatterns, scanRepo, identityProblems } from "./privacy-scan.mjs";

const at = "@";
const rules = (text, extra) => scanText(text, extra).map((f) => f.rule);

test("emails: real ones flagged, example/test/noreply ones allowed", () => {
  assert.deepEqual(rules(`mail jane.doe${at}gmail.com now`), ["email"]);
  assert.deepEqual(rules(`a${at}school.edu`), ["email"]);
  for (const ok of [`lin${at}example.edu`, `a${at}example.com`, `b${at}demo.local`, `x${at}users.noreply.github.com`, `noreply${at}anthropic.com`]) {
    assert.deepEqual(rules(ok), [], ok);
  }
});

test("Dependabot's sign-off address is GitHub's own, not a person's", () => {
  assert.deepEqual(rules(`Signed-off-by: dependabot[bot] <support${at}github.com>`), []);
  assert.deepEqual(rules(`jane${at}github.com`), ["email"]);
});

test("phones: real flagged, 555 allowed, other numbers ignored", () => {
  assert.deepEqual(rules("call (617) 253-" + "1000"), ["phone"]);
  assert.deepEqual(rules("+1 617 253 " + "1000"), ["phone"]);
  assert.deepEqual(rules("(555) 010-0000"), []);
  assert.deepEqual(rules("+1 617 555 0100"), []);
  assert.deepEqual(rules("date 2026-12-13, id 6172531000123, ip 10.0.0.1"), []);
});

test("home folder paths with a user name", () => {
  assert.deepEqual(rules("/Users/" + "jdoe/Desktop/x"), ["home-path"]);
  assert.deepEqual(rules("/home/" + "jdoe/code"), ["home-path"]);
  assert.deepEqual(rules("C:\\Users\\" + "jdoe\\Documents"), ["home-path"]);
  assert.deepEqual(rules("/home/user/project and /Users/<you>/x"), []);
});

test("linkedin, repo url, keys", () => {
  assert.deepEqual(rules("linkedin.com/in/" + "jane-doe-123"), ["linkedin"]);
  assert.deepEqual(rules("linkedin.com/in/sample"), []);
  assert.deepEqual(rules("https://github.com/" + "someone/open-job-hunt"), ["repo-url"]);
  assert.deepEqual(rules("https://github.com/" + "someone/offertower"), ["repo-url"]);
  assert.deepEqual(rules("key=" + "sk-ant-" + "api03-abcdefghijklmnop"), ["api-key"]);
  assert.deepEqual(rules("AKIA" + "ABCDEFGHIJKLMNOP"), ["api-key"]);
  assert.deepEqual(rules("-----BEGIN RSA " + "PRIVATE KEY-----"), ["private-key"]);
});

test("allow marker skips the generic rules, not the private patterns", () => {
  assert.deepEqual(rules(`jane${at}gmail.com // privacy-scan: allow`), []);
  assert.deepEqual(rules("by Zorblax // privacy-scan: allow", [/zorblax/i]), ["extra#1"]);
});

test("forbidden paths", () => {
  assert.ok(checkPath("web/.devdata/pg/base").length);
  assert.ok(checkPath(".env.local").length);
  assert.ok(checkPath(".env").length);
  assert.equal(checkPath(".env.local.example").length, 0);
  assert.ok(checkPath("CLAUDE.local.md").length);
  assert.ok(checkPath("resume.pdf").length);
  assert.ok(checkPath("data/x.sqlite").length);
  assert.equal(checkPath("web/src/app/page.tsx").length, 0);
});

test("extra patterns: from file and env, hits never echo the text", () => {
  const dir = mkdtempSync(join(tmpdir(), "ps-"));
  writeFileSync(join(dir, ".privacy-patterns.local"), "# my stuff\nZorblax\n\n");
  const extra = loadExtraPatterns({ root: dir, env: { OJ_PRIVACY_PATTERNS: "Quuxville\nbad(regex" } });
  assert.equal(extra.length, 3);
  const hits = scanText("written by zorblax in QUUXVILLE", extra);
  assert.deepEqual(hits.map((h) => h.rule), ["extra#1", "extra#2"]);
  assert.ok(hits.every((h) => h.sample === null));
  assert.deepEqual(scanText("a bad(regex here", extra).map((h) => h.rule), ["extra#3"]);
});

test("scanRepo: tracked files, gz contents and commit authors", () => {
  const dir = mkdtempSync(join(tmpdir(), "ps-repo-"));
  // ignore any GIT_AUTHOR_* / GIT_COMMITTER_* in the caller's environment (tools/merge-prs.sh sets them)
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(AUTHOR|COMMITTER)_/.test(k)));
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe", env });
  git("init", "-q");
  git("config", "user.name", "Zorblax Q");
  git("config", "user.email", `zq${at}corp.io`);
  mkdirSync(join(dir, ".devdata"));
  writeFileSync(join(dir, ".devdata", "x"), "secret");
  writeFileSync(join(dir, "a.txt"), "clean\n");
  writeFileSync(join(dir, "b.jsonl.gz"), gzipSync(`{"contact":"hr${at}realco.com"}\n`));
  git("add", "-A");
  git("commit", "-qm", "x");
  const res = scanRepo(dir, { OJ_PRIVACY_PATTERNS: "zorblax" });
  const got = res.findings.map((f) => `${f.file.split(" ")[0]}:${f.rule}`).sort();
  assert.deepEqual(got, [".devdata/x:path", "b.jsonl.gz:email", "commit:email", "commit:extra#1"]);
});

test("commit identity: only the project identity or a known bot", () => {
  const me = `open-jobhunt <open-jobhunt${at}users.noreply.github.com>`;
  const dep = `dependabot[bot] <49699333+dependabot[bot]${at}users.noreply.github.com>`;
  const gh = `GitHub <noreply${at}github.com>`;
  const person = `Jane Doe <12345+janedoe${at}users.noreply.github.com>`;
  assert.deepEqual(identityProblems(me, me, me), []);
  assert.deepEqual(identityProblems(dep, gh, me), []);
  assert.deepEqual(identityProblems(person, gh, me), ["author is not the project identity", "committer is not the project identity"]);
  assert.deepEqual(identityProblems(me, person, me), ["committer is not the project identity"]);
  assert.deepEqual(identityProblems(person, person, ""), []);
});

test("scanRepo with OJ_REQUIRED_IDENTITY flags a commit by someone else", () => {
  const dir = mkdtempSync(join(tmpdir(), "ps-id-"));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(AUTHOR|COMMITTER)_/.test(k)));
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe", env });
  git("init", "-q");
  git("config", "user.name", "open-jobhunt");
  git("config", "user.email", `open-jobhunt${at}users.noreply.github.com`);
  writeFileSync(join(dir, "a.txt"), "1\n");
  git("add", "-A");
  git("commit", "-qm", "ok");
  const required = { OJ_REQUIRED_IDENTITY: `open-jobhunt <open-jobhunt${at}users.noreply.github.com>` };
  assert.deepEqual(scanRepo(dir, required).findings, []);
  git("config", "user.name", "Jane Doe");
  git("config", "user.email", `12345+janedoe${at}users.noreply.github.com`);
  writeFileSync(join(dir, "a.txt"), "2\n");
  git("commit", "-qam", "web merge");
  assert.deepEqual(scanRepo(dir, required).findings.map((f) => f.rule), ["identity", "identity"]);
});

test("scanRepo: commit messages and lines only the history still holds", () => {
  const dir = mkdtempSync(join(tmpdir(), "ps-hist-"));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(AUTHOR|COMMITTER)_/.test(k)));
  const git = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe", env });
  git("init", "-q");
  git("config", "user.name", "open-jobhunt");
  git("config", "user.email", `open-jobhunt${at}users.noreply.github.com`);
  writeFileSync(join(dir, "a.txt"), "made by Zorblax\n");
  git("add", "-A");
  git("commit", "-qm", "first");
  writeFileSync(join(dir, "a.txt"), "clean\n");
  git("commit", "-qam", `second\n\nCo-authored-by: Jane <jane${at}realco.com>`);
  const res = scanRepo(dir, { OJ_PRIVACY_PATTERNS: "zorblax" });
  const got = res.findings.map((f) => `${f.file.split(" ")[2]}:${f.rule}`).sort();
  assert.deepEqual(got, ["(history):extra#1", "(message):email"]);
});
