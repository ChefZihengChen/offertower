// "Please restart the website": the version of the code the server runs and whether the code on disk changed under it
// (lib/guard/code-version.ts), what the guard then holds (core.ts begin), and what the pages and the user's AI are told.
// On folders of their own made with git, and a real embedded Postgres for the guard. Everything here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import * as V from "../src/lib/guard/code-version.ts";
import { createGuard } from "../src/lib/guard/core.ts";
import { restartText, pausedWriteStep, failReason, reasonDetail } from "../src/components/guard-text.ts";
import { whyNotMade } from "../src/components/stage-text.ts";
import { FAIL_CODES, PAUSES, STOPS_QUEUE } from "../src/lib/tailor-run-core.ts";

const zh = (a) => a, en = (_a, b) => b;
const dirs = [];
const mk = (p = "oj-code-") => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); dirs.push(d); return d; };
process.on("exit", () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });

const git = (cwd, ...a) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@localhost", "-c", "commit.gpgsign=false", ...a], { cwd, stdio: "pipe" }).toString().trim();
const put = (root, rel, text) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), text); };
/** A checkout of its own: the files the website is made of, a document, committed once. */
function repo() {
  const r = mk();
  git(r, "init", "-q", "-b", "main");
  put(r, "web/src/lib/a.ts", "export const a = 1;\n");
  put(r, "web/package.json", JSON.stringify({ version: "0.1.0" }));
  put(r, "web/package-lock.json", "{\"lock\":1}\n");
  put(r, "db/schema.sql", "select 1;\n");
  put(r, "docs/notes.md", "notes\n");
  git(r, "add", "-A"); git(r, "commit", "-q", "-m", "one");
  return r;
}
const commit = (r, msg = "next") => { git(r, "add", "-A"); git(r, "commit", "-q", "--allow-empty", "-m", msg); };
/** A server that starts now in this folder (the singleton taken afresh). */
function boot(root) { delete globalThis.__code; process.env.OJ_CODE_DIR = root; return V.started(); }

test("the version: the commit, '+' when the files the website is made of differ from it, the package's version without git", () => {
  const r = repo();
  const sha = git(r, "rev-parse", "HEAD");
  assert.equal(V.headSha(r), sha);
  assert.equal(V.versionLabel(r), sha.slice(0, 7));
  assert.equal(V.dirty(r), false);
  // a document or a test is not what the website is made of
  put(r, "docs/notes.md", "changed\n");
  assert.equal(V.versionLabel(r), sha.slice(0, 7));
  put(r, "web/src/lib/a.ts", "export const a = 2;\n");
  assert.equal(V.versionLabel(r), `${sha.slice(0, 7)}+`);
  put(r, "web/src/lib/a.ts", "export const a = 1;\n");
  put(r, "web/src/lib/new.ts", "export {};\n");
  assert.equal(V.dirty(r), true, "a new file counts");
  fs.rmSync(path.join(r, "web/src/lib/new.ts"));
  fs.rmSync(path.join(r, "db/schema.sql"));
  assert.equal(V.dirty(r), true, "a deleted file counts");
  // a branch in packed-refs only
  git(r, "checkout", "-q", "--", "db/schema.sql");
  git(r, "pack-refs", "--all");
  assert.equal(V.headSha(r), sha);
  // a detached checkout
  git(r, "checkout", "-q", "--detach");
  assert.equal(V.headSha(r), sha);
  // no git at all: the package's version
  const plain = mk();
  put(plain, "web/package.json", JSON.stringify({ version: "0.1.0" }));
  assert.deepEqual([V.headSha(plain), V.dirty(plain), V.versionLabel(plain)], [null, null, "0.1.0"]);
  put(plain, "web/package.json", JSON.stringify({ version: "bad version!" }));
  assert.equal(V.versionLabel(plain), null);
});

test("a worktree (.git is a file): its own commit, the branches of the main checkout", () => {
  const r = repo();
  const wt = path.join(mk(), "wt");
  git(r, "worktree", "add", "-q", "-b", "side", wt);
  put(wt, "web/src/lib/a.ts", "export const a = 3;\n");
  commit(wt, "side");
  assert.ok(fs.statSync(path.join(wt, ".git")).isFile());
  assert.equal(V.headSha(wt), git(wt, "rev-parse", "HEAD"));
  assert.notEqual(V.headSha(wt), V.headSha(r));
  assert.equal(V.dirty(wt), false);
});

test("restart needed: only after an update (a new commit that changes what the website is made of), with npm install when the lock changed", () => {
  const r = repo();
  const s = boot(r);
  assert.equal(s.version, git(r, "rev-parse", "--short=7", "HEAD"));
  assert.equal(V.restartNeeded(true), null);
  // the user's own edit, not committed: no update (a developer at work), never "restart"
  put(r, "web/src/lib/a.ts", "export const a = 5;\n");
  assert.equal(V.restartNeeded(true), null);
  // a commit of documents only: nothing the website is made of changed
  git(r, "checkout", "-q", "--", "web/src/lib/a.ts");
  put(r, "docs/notes.md", "more\n"); commit(r, "docs");
  assert.equal(V.restartNeeded(true), null);
  // without `fresh` it is looked at again only after 30 seconds
  put(r, "web/src/lib/a.ts", "export const a = 6;\n"); commit(r, "code");
  assert.equal(V.restartNeeded(false), null, "looked at less than 30 seconds ago");
  assert.deepEqual(V.restartNeeded(true), { deps: false });
  // once seen it stays until the restart, also when the commit is taken back
  git(r, "reset", "-q", "--hard", "HEAD~1");
  assert.deepEqual(V.restartNeeded(true), { deps: false });
  assert.deepEqual(V.restartNeeded(false), { deps: false });
  // the restart: the new server starts with the code as it is now
  boot(r);
  assert.equal(V.restartNeeded(true), null);
  put(r, "web/package-lock.json", "{\"lock\":2}\n"); commit(r, "deps");
  assert.deepEqual(V.restartNeeded(true), { deps: true });
});

test("anything that cannot be read is 'cannot tell', never 'restart'", () => {
  const plain = mk();
  put(plain, "web/src/lib/a.ts", "x");
  boot(plain);
  assert.equal(V.restartNeeded(true), null, "no git");
  const r = repo();
  boot(r);
  fs.writeFileSync(path.join(r, ".git", "HEAD"), "ref: refs/heads/../../escape\n");
  assert.equal(V.headSha(r), null);
  assert.equal(V.restartNeeded(true), null);
  fs.writeFileSync(path.join(r, ".git", "HEAD"), "ref: refs/heads/main\n");
  fs.writeFileSync(path.join(r, ".git", "index"), "not an index");
  assert.equal(V.dirty(r), null);
});

test("the guard holds the app's tailoring and the user's AI while a restart is needed, and says so once; the rest goes on", async () => {
  const pg = await PGlite.create({ extensions: { pg_trgm } });
  const SQL = path.join(import.meta.dirname, "..", "..", "db");
  for (const f of ["local_auth.sql", "schema.sql", ...fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort().map((n) => `parts/${n}`)])
    await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
  const als = new AsyncLocalStorage();
  const db = { q: async (sql, p = []) => (await (als.getStore() ?? pg).query(sql, p)).rows, tx: (fn) => (als.getStore() ? fn() : pg.transaction((t) => als.run(t, fn))) };
  let need = null;
  const asked = [];
  const g = createGuard({ db, dir: mk(), mailDirs: [], appendOnlyFlag: false, restartNeeded: (fresh) => { asked.push(fresh); return need; } });
  const ok = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:7", kind: "tailor", card: 7 });
  assert.ok(ok.ok);
  await g.end(ok.runId);
  assert.equal((await g.status()).restart, null);
  need = { deps: true };
  assert.deepEqual((await g.status()).restart, { deps: true });
  for (const actor of ["background_ai", "chat_ai"]) {
    for (let i = 0; i < 2; i++) assert.deepEqual(await g.begin({ actor, action: "tailor", subject: "card:7" }), { ok: false, code: "restart_needed" });
  }
  assert.ok(asked.includes(true), "looked at afresh at each start");
  const denied = await db.q("select actor, note from ai_log where event = 'denied' order by seq");
  assert.deepEqual(denied, [{ actor: "background_ai", note: "restart_needed" }, { actor: "chat_ai", note: "restart_needed" }], "one line each, not one per try");
  // the email check (a program of its own) and the big-company update (no AI) are not held
  for (const p of [{ actor: "mail", action: "mail_check", kind: "mail" }, { actor: "system", action: "extra_update", kind: null }]) {
    const b = await g.begin(p);
    assert.ok(b.ok, p.actor);
    await g.end(b.runId);
  }
  // a stop is still said as a stop first
  await g.stop("user");
  assert.equal((await g.begin({ actor: "background_ai", action: "tailor", subject: "card:7" })).code, "stopped");
});

test("what the pages and the user's AI are told", () => {
  for (const [t, deps] of [[zh, false], [zh, true], [en, false], [en, true]]) {
    const r = restartText(t, deps);
    assert.deepEqual(r.steps.filter((s) => s.cmd).map((s) => s.cmd), deps ? ["npm install", "npm run dev"] : ["npm run dev"]);
    assert.match(r.steps[0].text, /Ctrl\+C/);
    assert.match(r.why, t === zh ? /AI 先不动.*资料不受影响/ : /AI waits.*data is not affected/);
  }
  assert.match(restartText(zh, false).title, /请重启网站/);
  assert.match(V.RESTART_MESSAGE, /Ctrl\+C.*npm run dev/);
  assert.match(V.RESTART_MESSAGE_ZH, /Ctrl\+C.*npm run dev/);
  // a tailoring held for it: paused (not failed), the jobs waiting with it too, said in words with the way on
  assert.ok(FAIL_CODES.includes("restart_needed") && PAUSES.includes("restart_needed") && STOPS_QUEUE.includes("restart_needed"));
  assert.match(whyNotMade(zh, "restart_needed").text, /要先重启网站.*点「继续」/);
  assert.match(whyNotMade(en, "restart_needed").text, /restart.*press Resume/i);
  assert.match(pausedWriteStep(zh, { error: "restart_needed", step: null }, "", (x) => x), /要先重启网站/);
  // the AI activity page's line for the turned-away start
  assert.equal(failReason({ action: "tailor", result: "refused", blockedKind: null, why: "restart_needed" }), "restart");
  assert.match(reasonDetail(zh, { action: "tailor", result: "refused", blockedKind: null, why: "restart_needed", who: "background_ai" }) ?? "", /重启网站/);
});
