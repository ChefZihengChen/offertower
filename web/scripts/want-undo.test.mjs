// Two things, through a real server (its own port, data folder and build folder; invented data):
//  1. `profile get` without --reveal never names the status (no visa_status, no f1_work); `ask_user` says what only the user can answer: an F-1
//     student who has not answered "is your CPT or OPT approved?" gets [{ key: "f1_work", url }], everyone else (answered, or not F-1) gets [].
//  2. Taking back `want` and `unwant` (the behaviour of their undo specs in lib/guard/undo-specs.ts): after the take-back the job's rows are as they
//     were before the command. The database is read with the server stopped, so the rows are looked at, not guessed.
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";

const WEB = path.join(import.meta.dirname, "..");
const OJ = path.join(WEB, "..", "oj.mjs");
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-want-undo-"));
const MAIL = fs.mkdtempSync(path.join(os.tmpdir(), "oj-want-undo-mail-"));
process.on("exit", () => { fs.rmSync(DATA, { recursive: true, force: true }); fs.rmSync(MAIL, { recursive: true, force: true }); });

async function freePort() {
  for (let p = 3690 + Math.floor(Math.random() * 8); ; p = 3690 + ((p - 3690 + 1) % 8)) {
    const ok = await new Promise((res) => { const s = net.createServer(); s.once("error", () => res(false)); s.listen(p, "127.0.0.1", () => s.close(() => res(true))); });
    if (ok) return p;
  }
}
// connection: close = a new connection for every request (spawnSync blocks this process for longer than the server keeps an idle one)
const fetch = (url, init = {}) => globalThis.fetch(url, { ...init, headers: { connection: "close", ...(init.headers ?? {}) } });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const write = (name, v) => { const f = path.join(DATA, name); fs.writeFileSync(f, JSON.stringify(v)); return f; };

async function startServer() {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, detached: true, stdio: "ignore",
    env: { ...process.env, OJ_DATA_DIR: DATA, OJ_MAIL_DIR: MAIL, OJ_AUTO_REFRESH: "0", OJ_NEXT_DIST: ".next-test-want-undo", OJ_DEV_TOOLS: "1", PORT: String(port) },
  });
  const exited = new Promise((ok) => proc.once("exit", ok));
  for (let i = 0; i < 180; i++) { if (await fetch(`${base}/api/guard/state`).then((x) => x.ok, () => false)) break; await sleep(1000); }
  const nav = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "none", accept: "text/html" };
  const cookie = await new Promise((ok, no) => http.get(`${base}/privacy`, { headers: { connection: "close", ...nav } }, (res) => { res.resume(); res.on("end", () => ok((res.headers["set-cookie"] ?? []).find((c) => c.startsWith("oj_page=")))); }).on("error", no)).then((c) => c?.split(";")[0]);
  assert.ok(cookie, "the page cookie");
  const web = (p, init = {}) => fetch(`${base}${p}`, { ...init, headers: { origin: base, "sec-fetch-site": "same-origin", "content-type": "application/json", cookie, ...(init.headers ?? {}) } });
  const oj = (args) => {
    const r = spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_MAIL_DIR: MAIL, OJ_URL: base }, encoding: "utf8", timeout: 120_000 });
    let out = null; try { out = JSON.parse(r.stdout); } catch { /* not JSON */ }
    return { code: r.status, out, text: r.stdout + r.stderr };
  };
  const stop = async () => { try { process.kill(-proc.pid, "SIGTERM"); } catch { /* gone */ } await Promise.race([exited, sleep(15_000)]); try { process.kill(-proc.pid, "SIGKILL"); } catch { /* gone */ } await sleep(1500); };
  return { base, web, oj, stop };
}

async function rows() {
  const pg = await PGlite.create(path.join(DATA, "pg"), { extensions: { pg_trgm } });
  try {
    const out = {};
    for (const t of ["cards", "tasks", "packs", "form_drafts", "card_updates"])
      out[t] = (await pg.query(`select to_jsonb(t) as r from public.${t} t order by to_jsonb(t)::text`)).rows.map((x) => x.r);
    return out;
  } finally { await pg.close(); }
}
const of = (snap, card) => ({
  cards: snap.cards.filter((c) => c.id === card), tasks: snap.tasks.filter((x) => x.card_id === card), packs: snap.packs.filter((x) => x.card_id === card),
  form_drafts: snap.form_drafts.filter((x) => x.card_id === card), card_updates: snap.card_updates.filter((x) => x.card_id === card),
});
const JD = (c, t) => `Company: ${c}\nTitle: ${t}\n` + `Build weekly reports in SQL as a ${t}. Work with Tableau and Python every day. `.repeat(10);
async function waitForPack(s, card) {
  for (let i = 0; i < 120; i++) { const r = await fetch(`${s.base}/api/cards/${card}/pdf`, { redirect: "manual" }); if (r.status !== 303) return; await sleep(1000); }
  assert.fail(`no pack for job ${card}`);
}
const lastRun = async (s, action) => (await (await fetch(`${s.base}/api/guard/log?days=3650`)).json()).items.find((i) => i.action === action);
/** The columns that tell what the user sees of a job (the take-back puts these back; timestamps the app keeps on its own rows are compared whole as well). */
// A task's auto_run is the number of the page's own tailoring run. It only ever goes up (unwant ends the run, so a late result of
// it is refused), and the guard's log leaves it alone on purpose (lib/guard/core.ts, `ignore`): taking unwant back puts back what
// the user had, never an old run number.
const pick = (r) => ({ cards: r.cards, tasks: r.tasks.map(({ auto_run, ...t }) => (void auto_run, t)), packs: r.packs, form_drafts: r.form_drafts });

test("profile get without --reveal: no status, ask_user exact; want and unwant can be taken back", { timeout: 900_000 }, async () => {
  let s = await startServer();
  assert.equal((await s.web("/api/dev/tools", { method: "POST", body: JSON.stringify({ action: "sample_profile" }) })).status, 200);

  // 1. the sample student is on F-1 and has not answered
  let r = s.oj(["profile", "get"]);
  assert.equal(r.code, 0, r.text);
  assert.ok(!("visa_status" in r.out.profile), "the status is not named");
  assert.ok(!("f1_work" in r.out.profile), "and neither is the answer to the CPT or OPT question");
  assert.doesNotMatch(JSON.stringify(r.out.profile), /f1_student|f1_opt|"F-1/);
  assert.equal(r.out.profile.private_filled.visa_status, true, "only that it is filled in");
  assert.deepEqual(r.out.profile.ask_user.map((x) => [x.key, x.url]), [["f1_work", "/profile#f1-work"]]);
  assert.equal(r.out.profile.ask_user[0].open, `${s.base}/profile#f1-work`);
  // with --reveal the values are given (logged, and only when the user asked the AI to check)
  r = s.oj(["profile", "get", "--reveal"]);
  assert.equal(r.out.profile.visa_status, "f1_student");
  assert.equal(r.out.profile.f1_work, null);
  // the AI writes it from what the user said in the conversation; a value outside the three is refused and saves nothing
  let put = s.oj(["profile", "set", write("f1.json", { f1_work: "maybe" })]);
  assert.equal(put.code, 2, put.text);
  assert.equal(put.out.code, "bad_value");
  assert.equal(s.oj(["profile", "get", "--reveal"]).out.profile.f1_work, null);
  put = s.oj(["profile", "set", write("f1.json", { f1_work: "approved" })]);
  assert.equal(put.code, 0, put.text);
  // the answer to `profile set` does not give the value back (it would tell the F-1 status); only --reveal does
  assert.ok(!("f1_work" in put.out), put.text);
  assert.doesNotMatch(put.text, /approved/);
  assert.equal(s.oj(["profile", "get", "--reveal"]).out.profile.f1_work, "approved");
  // the AI action log names columns and counts, never the answer or its key
  const logged = await (await s.web("/api/guard/log?days=3650")).text();
  assert.match(logged, /profile_set/, "the write is in the log, and so is the refused one (with a plain reason)");
  assert.match(logged, /"why":"bad_value"/);
  assert.doesNotMatch(logged, /f1_work/);
  assert.deepEqual(s.oj(["profile", "get"]).out.profile.ask_user, [], "answered: nothing left to ask");
  assert.equal(s.oj(["profile", "set", write("f1.json", { f1_work: null })]).code, 0);
  assert.equal(s.oj(["profile", "get", "--reveal"]).out.profile.f1_work, null);

  // answered (any of the three): nothing left to ask
  for (const v of ["unsure", "not_yet", "approved"]) {
    assert.equal((await s.web("/api/profile", { method: "POST", body: JSON.stringify({ f1_work: v }) })).status, 200, v);
    assert.deepEqual(s.oj(["profile", "get"]).out.profile.ask_user, [], v);
  }
  // not F-1: nothing to ask, and the answer is gone with the status
  assert.equal((await s.web("/api/profile", { method: "POST", body: JSON.stringify({ visa_status: "citizen" }) })).status, 200);
  r = s.oj(["profile", "get"]);
  assert.deepEqual(r.out.profile.ask_user, []);
  assert.ok(!("visa_status" in r.out.profile));
  assert.equal(s.oj(["profile", "get", "--reveal"]).out.profile.f1_work, null, "another status voids the answer");
  // the AI cannot write it for a student who is not on F-1
  put = s.oj(["profile", "set", write("f1.json", { f1_work: "approved" })]);
  assert.equal(put.code, 2, put.text);
  assert.equal(put.out.code, "bad_value");
  assert.equal(s.oj(["profile", "get", "--reveal"]).out.profile.f1_work, null);
  // back to F-1: asked again
  assert.equal((await s.web("/api/profile", { method: "POST", body: JSON.stringify({ visa_status: "f1_student" }) })).status, 200);
  assert.equal(s.oj(["profile", "get"]).out.profile.ask_user.length, 1);

  // 2. a job (made by `jobs add`), then want and unwant, each taken back
  const added = s.oj(["jobs", "add", write("job.json", { company: "Quillstone Software", title: "Product Analyst", jd_text: JD("Quillstone Software", "Product Analyst") })]);
  assert.equal(added.code, 0, added.text);
  const card = added.out.card;
  await waitForPack(s, card);
  await sleep(3000);
  await s.stop();
  const A = await rows();                      // `jobs add` has already marked the job wanted (and made its task)
  assert.equal(of(A, card).cards[0].decision, "want");

  // unwant taken back: the job is wanted again, as it was
  s = await startServer();
  const u = s.oj(["unwant", `card:${card}`]);
  assert.equal(u.code, 0, u.text);
  assert.equal(u.out.results[0].result, "ok");
  const run1 = await lastRun(s, "jobs_unwant");
  assert.ok(run1, "unwant is in the log");
  await s.stop();
  const U = await rows();                      // unwanted
  assert.notEqual(of(U, card).cards[0].decision, "want", "unwant changed the job");
  s = await startServer();
  const back1 = await (await s.web(`/api/guard/undo/${run1.id}`, { method: "POST" })).json();
  assert.ok(back1.done >= 1 && back1.partial.length === 0, JSON.stringify(back1));
  await s.stop();
  assert.deepEqual(pick(of(await rows(), card)), pick(of(A, card)), "the job is as it was before unwant (wanted, with its task)");

  // want taken back: unwant again (kept), want (taken back): the job is unwanted again, as it was before want
  s = await startServer();
  assert.equal(s.oj(["unwant", `card:${card}`]).code, 0);
  await s.stop();
  const V = await rows();                      // unwanted, to stay
  s = await startServer();
  const w = s.oj(["want", `card:${card}`]);
  assert.equal(w.code, 0, w.text);
  assert.deepEqual(w.out.marked, [`card:${card}`]);
  const run2 = await lastRun(s, "jobs_want");
  assert.ok(run2, "want is in the log");
  await sleep(3000);
  await s.stop();
  const W = await rows();                      // wanted
  assert.equal(of(W, card).cards[0].decision, "want");
  s = await startServer();
  const back2 = await (await s.web(`/api/guard/undo/${run2.id}`, { method: "POST" })).json();
  assert.ok(back2.done >= 1 && back2.partial.length === 0, JSON.stringify(back2));
  await s.stop();
  assert.deepEqual(pick(of(await rows(), card)), pick(of(V, card)), "the job is as it was before want");
});
