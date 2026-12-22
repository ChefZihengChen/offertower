// The guard through a real server (its own port, data folder and build folder; fake data only): stop with the app closed, a stop the
// app finds when it starts, what the AI may and may not do while stopped, who may resume, what is logged, what is taken back, the
// credential-shaped text, API billing's switch. Run with `npm test` (it starts `next dev`, so the first run takes a while).
import test from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const WEB = path.join(import.meta.dirname, "..");
const OJ = path.join(WEB, "..", "oj.mjs");
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-guard-flow-"));
const MAIL = fs.mkdtempSync(path.join(os.tmpdir(), "oj-guard-mail-"));
process.on("exit", () => {
  if (process.env.OJ_TEST_KEEP) return console.error(`kept ${DATA}`);   // to look at the database after a failure
  fs.rmSync(DATA, { recursive: true, force: true }); fs.rmSync(MAIL, { recursive: true, force: true });
});

// a port from 3400 up, free now
async function freePort() {
  for (let p = 3400 + Math.floor(Math.random() * 400); ; p++) {
    const ok = await new Promise((res) => { const s = net.createServer(); s.once("error", () => res(false)); s.listen(p, "127.0.0.1", () => s.close(() => res(true))); });
    if (ok) return p;
  }
}
function oj(args, env = {}) {
  const r = spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_MAIL_DIR: MAIL, ...env }, encoding: "utf8", timeout: 120_000 });
  let out = null;
  try { out = JSON.parse(r.stdout); } catch { /* not JSON */ }
  return { code: r.status, out, text: r.stdout + r.stderr };
}
const write = (name, v) => { const f = path.join(DATA, name); fs.writeFileSync(f, JSON.stringify(v)); return f; };
// Every request closes its connection: a reused one that the server already dropped (after a spawnSync of oj.mjs) is reset.
const fetch = (url, init = {}) => globalThis.fetch(url, { ...init, headers: { connection: "close", ...(init.headers ?? {}) } });
const KEY = "sk-" + "ant-" + "a1b2c3d4e5f6g7h8i9j0k1l2m3";

test("the guard through a real server", { timeout: 400_000 }, async (t) => {
  // 1. `stop` with the app closed: the marker is written (also copied to the mail folder), every other command refuses, doctor says so
  let r = oj(["stop"], { OJ_URL: "http://127.0.0.1:9" });
  assert.equal(r.code, 0, r.text);
  assert.equal(r.out.stopped, true);
  assert.equal(r.out.app_told, false);
  const marker = JSON.parse(fs.readFileSync(path.join(DATA, "ai-stop.json"), "utf8"));
  assert.deepEqual([marker.stopped, marker.by], [true, "ai"]);
  assert.equal(JSON.parse(fs.readFileSync(path.join(MAIL, "ai-stop.json"), "utf8")).epoch, marker.epoch);
  for (const args of [["profile", "get"], ["facts", "get"], ["tasks"], ["task", "get", "card:1"], ["profile", "set", write("p.json", { school: "X" })]]) {
    r = oj(args, { OJ_URL: "http://127.0.0.1:9" });
    assert.equal(r.code, 2, args.join(" "));
    assert.equal(r.out.code, "ai_stopped");
  }
  r = oj(["doctor"], { OJ_URL: "http://127.0.0.1:9" });
  assert.equal(r.out.code, "web_not_running");
  assert.equal(r.out.ai_stopped, true);

  // 2. the app starts and finds the stop
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, env: { ...process.env, OJ_DATA_DIR: DATA, OJ_MAIL_DIR: MAIL, OJ_AUTO_REFRESH: "0", OJ_SAMPLE_TASKS: "1", OJ_NEXT_DIST: ".next-test-guard", OJ_DEV_TOOLS: "1", PORT: String(port) },
    stdio: process.env.OJ_TEST_LOG ? ["ignore", fs.openSync(process.env.OJ_TEST_LOG, "w"), fs.openSync(process.env.OJ_TEST_LOG, "a")] : "ignore",
  });
  t.after(() => server.kill("SIGTERM"));
  for (let i = 0; i < 150; i++) { if (await fetch(`${base}/api/guard/state`).then((x) => x.ok, () => false)) break; await new Promise((ok) => setTimeout(ok, 1000)); }
  const env = { OJ_URL: base };
  // The page cookie: handed out with a page the browser opens (a navigation), not with an API call, and not to a request that only
  // writes a header. The user's page requests carry it; this test's `web` does the same after "opening" a page once.
  const forged = (p, init = {}) => fetch(`${base}${p}`, { ...init, headers: { origin: base, "sec-fetch-site": "same-origin", "content-type": "application/json", ...(init.headers ?? {}) } });
  // (raw requests: fetch itself drops the Sec- headers a browser sets)
  const rawCookies = (p, headers) => new Promise((ok, no) => http.get(`${base}${p}`, { headers: { connection: "close", ...headers } }, (res) => { res.resume(); res.on("end", () => ok(res.headers["set-cookie"] ?? [])); }).on("error", no));
  const NAV = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "none", accept: "text/html" };
  assert.deepEqual(await rawCookies("/api/guard/state", NAV), [], "an API address never hands out the cookie");
  assert.deepEqual(await rawCookies("/privacy", { "sec-fetch-dest": "empty", "sec-fetch-mode": "cors", "sec-fetch-site": "same-origin" }), [], "nor does a script's request for a page");
  assert.deepEqual(await rawCookies("/privacy", {}), [], "nor does a request with no browser headers");
  const setCookie = (await rawCookies("/privacy", NAV)).find((c) => c.startsWith("oj_page="));
  assert.ok(setCookie, "a page the user opens hands out the cookie");
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Strict/i);
  const cookie = setCookie.split(";")[0];
  const web = (p, init = {}) => forged(p, { ...init, headers: { cookie, ...(init.headers ?? {}) } });
  // what a program can do with only headers: nothing the user alone may do (token, resume, API on, take-back, restart the backup)
  for (const [p, m, b] of [["/api/guard/token", "GET"], ["/api/guard/resume", "POST", { token: "x" }], ["/api/guard/api", "POST", { on: true }], ["/api/guard/undo/today", "POST", {}], ["/api/guard/undo/today/cancel", "POST", {}], ["/api/guard/backup", "POST", {}]])
    assert.equal((await forged(p, { method: m, body: b ? JSON.stringify(b) : undefined })).status, 403, `${p} with only headers`);
  assert.equal((await forged("/api/guard/token", { headers: { cookie: "oj_page=not-the-one" } })).status, 403, "a made-up cookie");
  assert.equal((await web("/api/guard/token")).status, 200, "with the page's cookie");
  const token = fs.readFileSync(path.join(DATA, "agent-token"), "utf8").trim();
  const state = async () => (await (await fetch(`${base}/api/guard/state`)).json());

  let s = await state();
  assert.deepEqual([s.stopped, s.stoppedBy], [true, "ai"]);
  // the log has the stop the app found (the stop was made while it was closed)
  let list = await (await fetch(`${base}/api/guard/log`)).json();
  assert.ok(list.items.some((i) => i.action === "stop"), JSON.stringify(list.items.map((i) => i.action)));

  // 3. while stopped: the extension's handoff is 403 (not 5xx, not a redirect), every AI command refuses, doctor answers
  const h = await fetch(`${base}/api/cards/1/handoff`, { redirect: "manual" });
  assert.equal(h.status, 403);
  assert.equal((await h.json()).error, "ai_stopped");
  assert.equal(oj(["tasks"], env).out.code, "ai_stopped");
  // refused on this computer by oj.mjs (the marker), with the app running: the app still gets a log row, with the job when there is one
  await fetch(`${base}/api/agent/refused`, { method: "POST", headers: { "x-oj-token": token, "content-type": "application/json" }, body: JSON.stringify({ method: "GET", route: "doctor" }) });   // (the dev server builds the route on its first call)
  assert.equal(oj(["profile", "set", write("blocked.json", { school: "Nowhere College" })], env).code, 2);
  assert.equal(oj(["task", "get", "card:5"], env).code, 2);
  const localRows = (await (await fetch(`${base}/api/guard/log?days=3650`)).json()).items.filter((i) => i.result === "blocked");
  assert.equal(localRows.filter((i) => i.action === "profile_set").length, 1, "profile set, turned away by oj.mjs, is in the log");
  assert.deepEqual(localRows.filter((i) => i.action === "task_get").map((i) => i.jobId), [5], "task get, with the job");
  assert.deepEqual(localRows.filter((i) => i.action === "task_get").map((i) => i.why), ["stopped"], "and why");
  // everything stopped: the whole action is logged (jobs_add, not jobs), asked of the app directly too
  assert.equal(oj(["jobs", "add", write("j.json", { company: "Quillstone Software", title: "Analyst", jd_text: "x" })], env).code, 2);
  const viaApp = await fetch(`${base}/api/agent/jobs/import`, { method: "POST", headers: { "x-oj-token": token, "content-type": "application/json" }, body: "{}" });
  assert.equal(viaApp.status, 422);
  const stoppedRows = (await (await fetch(`${base}/api/guard/log?days=3650`)).json()).items.filter((i) => i.result === "blocked");
  assert.ok(stoppedRows.some((i) => i.action === "jobs_add" && i.why === "stopped"), "jobs_add with its reason");
  assert.ok(stoppedRows.some((i) => i.action === "jobs_import"), "jobs_import");
  assert.ok(!stoppedRows.some((i) => i.action === "jobs"), "no bare 'jobs'");
  // (the marker is checked by the app too: go round oj.mjs and ask the app directly with the right token)
  const direct = await fetch(`${base}/api/agent/tasks`, { headers: { "x-oj-token": token } });
  assert.equal(direct.status, 422);
  assert.equal((await direct.json()).code, "ai_stopped");
  // the refused call is in the log, once however often it is asked within a minute (10)
  for (let i = 0; i < 3; i++) await fetch(`${base}/api/agent/tasks`, { headers: { "x-oj-token": token } });
  await fetch(`${base}/api/agent/facts`, { headers: { "x-oj-token": token } });
  const refusedRows = (await (await fetch(`${base}/api/guard/log?days=3650`)).json()).items.filter((i) => i.result === "blocked" && ["tasks_list", "facts_get"].includes(i.action));
  assert.deepEqual(refusedRows.map((i) => i.action).sort(), ["facts_get", "tasks_list"]);
  r = oj(["doctor"], env);
  assert.equal(r.code, 0, r.text);
  assert.equal(r.out.ai.stopped, true);
  assert.equal(r.out.ai_stopped, true);
  assert.equal(typeof r.out.billing_vars_in_environment, "boolean");
  // the check for the extension is cheap: a 403 within a few milliseconds
  const times = [];
  for (let i = 0; i < 20; i++) { const t0 = performance.now(); await fetch(`${base}/api/cards/1/handoff`); times.push(performance.now() - t0); }
  times.sort((a, b) => a - b);
  assert.ok(times[10] < 100, `median ${times[10]} ms`);

  // 4. only the web page, with a one-time token, can resume: not oj.mjs's token, not a request without the page's headers
  assert.equal((await fetch(`${base}/api/guard/token`, { headers: { "x-oj-token": token } })).status, 403);
  assert.equal((await fetch(`${base}/api/guard/token`)).status, 403);
  assert.equal((await fetch(`${base}/api/guard/resume`, { method: "POST", headers: { "x-oj-token": token, "content-type": "application/json" }, body: JSON.stringify({ token: "x" }) })).status, 403);
  assert.equal((await web("/api/guard/resume", { method: "POST", body: JSON.stringify({}) })).status, 403, "no token");
  assert.equal((await web("/api/guard/resume", { method: "POST", body: JSON.stringify({ token: "made-up" }) })).status, 403);
  assert.equal((await web("/api/guard/resume", { method: "POST", headers: { "x-oj-token": token }, body: JSON.stringify({ token: (await (await web("/api/guard/token")).json()).token }) })).status, 403, "the agent's token is not the user's");
  assert.equal((await state()).stopped, true);
  const one = (await (await web("/api/guard/token")).json()).token;
  assert.equal((await web("/api/guard/resume", { method: "POST", body: JSON.stringify({ token: one }) })).status, 200);
  assert.equal((await web("/api/guard/resume", { method: "POST", body: JSON.stringify({ token: one }) })).status, 403, "a token is good once");
  assert.equal((await state()).stopped, false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(MAIL, "ai-stop.json"), "utf8")).stopped, false, "the mail folder's copy too");

  // 4b. stopping one part: one job, one kind; the plug-in's two fixed 403 shapes; resume of one needs the page and a token too
  const handoff = (id) => fetch(`${base}/api/cards/${id}/handoff`, { redirect: "manual" });
  const fresh = async () => (await (await web("/api/guard/token")).json()).token;
  const items = async () => (await state()).stoppedItems.map((i) => `${i.kind}:${i.card}`).sort();
  let hs = await handoff(77);
  assert.notEqual(hs.status, 403, "nothing stopped: the card is looked at (and found to have no form)");
  assert.equal((await web("/api/guard/stop", { method: "POST", body: JSON.stringify({ card: 77 }) })).status, 200);
  assert.equal((await state()).stopped, false);
  assert.deepEqual(await items(), ["null:77"]);
  // pausing what is paused is not written to the log a second time (another tab, a second press)
  const logOf = async () => (await (await web("/api/guard/log?days=1")).json()).items;
  const stopRows = async (card) => (await logOf()).filter((i) => i.action === "stop" && i.scope?.card === card).length;
  assert.equal(await stopRows(77), 1);
  assert.equal((await web("/api/guard/stop", { method: "POST", body: JSON.stringify({ card: 77 }) })).status, 200);
  assert.equal(await stopRows(77), 1, "a second pause of the same job: no second line");
  // the first refused question about a real job is written down, with ?warm as without (only card 0 is quiet), and says the job is paused
  assert.equal((await fetch(`${base}/api/cards/77/handoff?warm=1`)).status, 403);
  for (let i = 0; i < 40 && !(await logOf()).some((x) => x.action === "fill" && x.jobId === 77); i++) await new Promise((ok) => setTimeout(ok, 250));
  const denied = (await logOf()).filter((x) => x.action === "fill" && x.jobId === 77);
  assert.equal(denied.length, 1);
  assert.equal(denied[0].why, "card_stopped", "this job was paused, not 'AI was stopped'");
  hs = await handoff(77);
  assert.equal(hs.status, 403);
  assert.equal(hs.headers.get("cache-control"), "no-store");
  assert.deepEqual(await hs.json(), { error: "card_stopped", code: "card_stopped", card_id: 77 });
  assert.notEqual((await handoff(78)).status, 403, "other jobs go on");
  assert.equal((await web("/api/guard/stop", { method: "POST", body: JSON.stringify({ kind: "nonsense" }) })).status, 400);
  assert.equal((await web("/api/guard/stop", { method: "POST", body: JSON.stringify({ card: -3 }) })).status, 400);
  // the AI's own command for that job is refused with its own code; the others still work
  r = oj(["task", "get", "card:77"], env);
  assert.equal(r.code, 2, r.text);
  assert.equal(r.out.code, "card_stopped");
  assert.notEqual(oj(["task", "get", "card:78"], env).out?.code, "card_stopped");
  assert.equal(oj(["tasks"], env).code, 0);
  // `oj stop card:N --only kind` with the app running; fill-wide stop is the plug-in's ai_stopped, and wins when both hold
  r = oj(["stop", "card:79", "--only", "fill"], env);
  assert.equal(r.code, 0, r.text);
  assert.equal(r.out.app_told, true);
  assert.deepEqual(await items(), ["fill:79", "null:77"]);
  assert.deepEqual(await (await handoff(79)).json(), { error: "card_stopped", code: "card_stopped", card_id: 79 });
  assert.equal(oj(["stop", "--only", "nonsense"], env).code, 2);
  assert.equal(oj(["stop", "card:x"], env).code, 2);
  assert.equal((await web("/api/guard/stop", { method: "POST", body: JSON.stringify({ kind: "fill" }) })).status, 200);
  for (const id of [77, 79, 80]) { const x = await handoff(id); assert.equal(x.status, 403); assert.deepEqual(await x.json(), { error: "ai_stopped", code: "ai_stopped" }, `job ${id}`); }
  // the page's warm-up (card 0) is answered 204 even while the fills are stopped: no 403 in the browser's console
  assert.equal((await fetch(`${base}/api/cards/0/handoff?warm=1`)).status, 204);
  assert.equal(oj(["tasks"], env).code, 0, "a fill stop does not stop the chat AI");
  // resume: not without the page's headers and a one-time token; lifting the whole stop leaves the single ones
  assert.equal((await fetch(`${base}/api/guard/resume`, { method: "POST", headers: { "x-oj-token": token, "content-type": "application/json" }, body: JSON.stringify({ card: 77, token: await fresh() }) })).status, 403);
  assert.equal((await web("/api/guard/resume", { method: "POST", body: JSON.stringify({ card: 77 }) })).status, 403, "no token");
  assert.equal((await web("/api/guard/resume", { method: "POST", body: JSON.stringify({ card: 77, token: await fresh() }) })).status, 200);
  assert.deepEqual(await items(), ["fill:79", "fill:null"]);
  assert.equal((await web("/api/guard/resume", { method: "POST", body: JSON.stringify({ token: await fresh() }) })).status, 200, "resume of the whole stop");
  assert.deepEqual(await items(), ["fill:79", "fill:null"], "single stops stay");
  assert.equal((await handoff(77)).status === 403 && (await (await handoff(77)).json()).code, "ai_stopped", "the fill stop still holds for job 77");
  for (const x of [{ kind: "fill" }, { kind: "fill", card: 79 }]) assert.equal((await web("/api/guard/resume", { method: "POST", body: JSON.stringify({ ...x, token: await fresh() }) })).status, 200);
  assert.deepEqual(await items(), []);
  assert.notEqual((await handoff(77)).status, 403, "right after the resume the handoff is usable again");
  assert.notEqual((await handoff(79)).status, 403);

  // 5. work: the sample profile, then what the AI may see
  assert.equal((await web("/api/dev/tools", { method: "POST", body: JSON.stringify({ action: "sample_profile" }) })).status, 200);
  r = oj(["profile", "get"], env);
  assert.equal(r.code, 0, r.text);
  for (const v of ["Lin Zhou", "lin.zhou", "555", "linkedin.com"]) assert.ok(!r.text.includes(v), `profile get shows ${v}`);
  for (const k of ["display_name", "visa_status", "needs_sponsor", "resume_header"]) assert.ok(!(k in r.out.profile), `profile get has ${k}`);   // ("allowed" lists the choices, not the user's)
  assert.equal(r.out.profile.private_filled.display_name, true);
  r = oj(["profile", "get", "--reveal"], env);
  assert.match(r.text, /Lin Zhou/);
  r = oj(["tasks"], env);
  const base1 = r.out.tasks.find((x) => x.kind === "base");
  assert.ok(base1, r.text);
  r = oj(["task", "get", String(base1.id)], env);
  assert.equal(r.code, 0, r.text);
  for (const v of ["Lin Zhou", "lin.zhou", "555 0100"]) assert.ok(!r.text.includes(v), `task get shows ${v}`);

  // 5b. changing one line of the header does not need the old ones (the AI cannot read them): what is not sent stays (15)
  r = oj(["profile", "set", write("hdr0.json", { resume_header: { phone: "617555" } })], env);
  assert.deepEqual([r.code, r.out.code], [2, "phone_invalid"], "a number that does not fit is refused, and nothing is saved");
  assert.ok(!r.text.includes("617555"), "the answer does not repeat the number");
  r = oj(["profile", "set", write("hdr.json", { resume_header: { phone: "(617) 555-0999" } })], env);
  assert.equal(r.code, 0, r.text);
  const hdr = oj(["profile", "get", "--reveal"], env).out.profile.resume_header;
  assert.deepEqual([hdr.phone, hdr.name, hdr.email], ["+1 617 555 0999", "Lin Zhou", "lin.zhou@demo.local"]);
  r = oj(["profile", "set", write("hdr2.json", { resume_header: { location: "" } })], env);
  assert.equal(oj(["profile", "get", "--reveal"], env).out.profile.resume_header.location, "", "an empty string empties one");

  // 5c. a job's own stop reaches `track submit`: that job's entries are turned away, the others go through (12)
  const JD = (c, t) => `Company: ${c}\nTitle: ${t}\n` + `Build weekly reports in SQL as a ${t}. `.repeat(12);
  const cardOf = (c, t) => oj(["jobs", "add", write(`${t.replace(/\W/g, "")}.json`, { company: c, title: t, jd_text: JD(c, t) })], env).out.card;
  const ca = cardOf("Quillstone Software", "Product Analyst"), cb = cardOf("Quillstone Software", "Associate Product Manager");
  assert.ok(ca && cb);
  for (const c of [ca, cb]) assert.equal((await web(`/api/cards/${c}`, { method: "POST", body: JSON.stringify({ action: "applied" }) })).status, 200);
  // the email is from the day the jobs were marked applied (an earlier email would wait for a confirmation, DEC-021): the profile's time
  // zone was not set here, so the app counts days in the default of db/schema.sql (New York), whatever zone this computer is in
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
  const sug = (card) => ({ card, to_stage: "interview", source: "ai_email", summary: "They invite you to a phone interview.", email_subject: "Interview invitation", email_date: today });
  assert.equal((await web("/api/guard/stop", { method: "POST", body: JSON.stringify({ card: ca }) })).status, 200);
  r = oj(["track", "submit", write("t1.json", [sug(ca), sug(cb)])], env);
  assert.equal(r.code, 0, r.text);
  // a single job's email change takes effect by itself (DEC-012): "went through" is one change made, and that job really moved
  assert.equal(r.out.proposed, 0, "the other job's entry did not wait for a confirmation: it took effect (checked on the job below)");
  // what the AI is told: the job was changed (not "nothing was changed"), which one, and that the user can undo it
  assert.deepEqual([r.out.auto, r.out.auto_cards], [1, [cb]]);
  assert.match(r.out.note.en, /1 change was made to the job right away \(#\d+\); the user can undo it on the tracking page/);
  assert.match(r.out.note.zh, /1 条已直接改好岗位的状态/);
  assert.doesNotMatch(r.out.note.en + r.out.note.zh, /nothing was changed|没有改动/);
  assert.equal(r.text.includes('"auto_cards"'), true, "`oj.mjs --json` passes the new fields through as they are");
  const ov = await (await web("/api/track")).json();
  assert.deepEqual([ov.items.find((i) => i.id === cb)?.stage, ov.items.find((i) => i.id === ca)?.stage], ["interview", "applied"], "the other job moved, the stopped job did not");
  assert.deepEqual(r.out.refused, [{ card: ca, code: "card_stopped" }]);
  r = oj(["track", "submit", write("t2.json", [sug(ca)])], env);
  assert.equal(r.code, 2, r.text);
  assert.equal(r.out.code, "card_stopped");
  // the log has the job and the reason for it (the run's line says refused; the reason is a code)
  const trackRows = async () => (await (await web("/api/guard/log?days=3650")).json()).items.filter((i) => i.action === "track_submit");
  assert.ok((await trackRows()).some((i) => i.jobId === ca && i.why === "card_stopped" && ["refused", "blocked"].includes(i.result)), "the stopped job's track submit: job and why");
  assert.equal((await web("/api/guard/resume", { method: "POST", body: JSON.stringify({ card: ca, token: await fresh() }) })).status, 200);
  r = oj(["track", "submit", write("t3.json", [{ card: cb, to_stage: "nonsense", source: "ai_chat" }])], env);
  assert.equal(r.code, 2, r.text);
  assert.ok((await trackRows()).some((i) => i.jobId === cb && i.why === "check_failed" && i.result === "refused"), "a refused list: job and check_failed");
  // a call that says "I was stopped" when nothing stops the chat AI is not written down (the app looks at the stop itself, and the level sent is not trusted)
  const claim = async (route, level) => (await (await fetch(`${base}/api/agent/refused`, { method: "POST", headers: { "x-oj-token": token, "content-type": "application/json" }, body: JSON.stringify({ method: "GET", route, level }) })).json());
  const taskGetRows = async () => (await (await fetch(`${base}/api/guard/log?days=3650`)).json()).items.filter((i) => i.action === "task_get" && i.jobId === cb).length;
  const rowsBefore = await taskGetRows();
  for (const level of ["all", "job", "kind"]) assert.deepEqual(await claim(`task/card/${cb}`, level), { ok: true, logged: false }, level);
  assert.equal(await taskGetRows(), rowsBefore, "no row for a stop that is not there");

  // 6. a write is logged, can be taken back, and a user's later change is kept
  const source = "I was a Data Analyst Intern at Brightline Retail in Shanghai, Jun to Sep 2024. I built a weekly sales dashboard in Tableau that 6 regional managers used.";
  const countFacts = async () => oj(["facts", "get"], env).out.count;
  const n0 = await countFacts();
  r = oj(["facts", "add", write("facts.json", { source, facts: [{ kind: "experience", org: "Brightline Retail", role: "Data Analyst Intern", statement: "Built a weekly sales dashboard in Tableau that 6 regional managers used.", quote: "I built a weekly sales dashboard in Tableau that 6 regional managers used" }] })], env);
  assert.equal(r.code, 0, r.text);
  assert.equal(await countFacts(), n0 + 1);
  list = await (await fetch(`${base}/api/guard/log?undoable=1`)).json();
  const run = list.items.find((i) => i.action === "facts_add");
  assert.ok(run && run.undo === "can" && run.who === "chat_ai", JSON.stringify(list.items[0]));
  // the log holds no personal information and no content
  const everything = JSON.stringify(await (await fetch(`${base}/api/guard/log?days=3650`)).json());
  for (const v of ["Brightline", "Tableau", "Lin Zhou", "lin.zhou", "regional"]) assert.ok(!everything.includes(v), `the log shows ${v}`);
  // not the AI, and not a request without the page's headers, can take back
  assert.equal((await fetch(`${base}/api/guard/undo/${run.id}`, { method: "POST", headers: { "x-oj-token": token } })).status, 403);
  let u = await (await web(`/api/guard/undo/${run.id}?preview=1`, { method: "POST" })).json();
  assert.equal(u.preview, true);
  assert.equal(await countFacts(), n0 + 1, "a preview changes nothing");
  u = await (await web(`/api/guard/undo/${run.id}`, { method: "POST" })).json();
  assert.equal(u.done >= 1, true, JSON.stringify(u));
  assert.equal(await countFacts(), n0, JSON.stringify(u));
  const back = await (await web(`/api/guard/undo/${run.id}/cancel`, { method: "POST" })).json();
  assert.ok(back.restored >= 1, JSON.stringify(back));
  assert.equal(await countFacts(), n0 + 1, "changed their mind within twelve seconds");
  const verify = await (await fetch(`${base}/api/guard/verify`)).json();
  assert.equal(verify.ok, true, JSON.stringify(verify));
  assert.ok(verify.checked > 5);

  // 7. text shaped like a credential is refused everywhere text is saved, without repeating it
  for (const [p, body] of [["/api/facts", { kind: "skill", statement: `uses ${KEY}` }], ["/api/profile", { school: KEY }], ["/api/add", { text: `${KEY} `.repeat(30) }]]) {
    const x = await web(p, { method: "POST", body: JSON.stringify(body) });
    assert.equal(x.status, 422, p);
    const text = await x.text();
    assert.match(text, /looks_like_key/);
    assert.ok(!text.includes(KEY));
  }
  r = oj(["profile", "set", write("k.json", { school: KEY })], env);
  assert.equal(r.code, 2);
  assert.equal(r.out.code, "looks_like_key");
  assert.ok(!r.text.includes(KEY));
  assert.ok(!JSON.stringify(await (await fetch(`${base}/api/guard/log?days=3650`)).json()).includes(KEY.slice(0, 12)));

  // 8. API billing: off by default; oj.mjs cannot turn it on; the page needs the token and both ticks
  s = await state();
  assert.equal(s.api.allowed, false);
  const apiOn = (extra = {}, tok = true) => web("/api/guard/api", { method: "POST", body: JSON.stringify({ on: true, ackBudget: true, ackBilling: true, dailyCap: 5, docVersion: s.api.docVersion, token: tok ? undefined : "x", ...extra }) });
  const withToken = async (extra = {}) => web("/api/guard/api", { method: "POST", body: JSON.stringify({ on: true, ackBudget: true, ackBilling: true, dailyCap: 5, docVersion: s.api.docVersion, token: (await (await web("/api/guard/token")).json()).token, ...extra }) });
  assert.equal((await fetch(`${base}/api/guard/api`, { method: "POST", headers: { "x-oj-token": token, "content-type": "application/json" }, body: JSON.stringify({ on: true }) })).status, 403);
  assert.equal((await apiOn({}, false)).status, 403, "no one-time token");
  assert.equal((await withToken({ ackBilling: false })).status, 422);
  assert.equal((await withToken({ dailyCap: 0 })).status, 422);
  assert.equal((await withToken({ docVersion: "1999-01-01" })).status, 422);
  assert.equal((await state()).api.allowed, false);
  assert.equal((await withToken()).status, 200);
  s = await state();
  assert.deepEqual([s.api.allowed, s.api.cap], [true, 5]);
  assert.equal((await web("/api/guard/api", { method: "POST", body: JSON.stringify({ on: false }) })).status, 200);
  assert.equal((await state()).api.allowed, false);
  const doc = await (await fetch(`${base}/api/guard/doc?lang=en`)).json();
  assert.match(doc.version, /^\d{4}-\d{2}-\d{2}$/);
  assert.ok(doc.markdown.length > 200 && !doc.markdown.includes("<!--"));

  // 9. an unknown command is refused; stop from the page, within three seconds; oj says everything is stopped
  assert.equal((await fetch(`${base}/api/agent/nothing`, { headers: { "x-oj-token": token } })).status, 404);
  const t0 = Date.now();
  const stopped = await web("/api/guard/stop", { method: "POST", body: "{}" });
  assert.equal(stopped.status, 200);
  assert.ok(Date.now() - t0 < 3000);
  assert.equal(JSON.parse(fs.readFileSync(path.join(DATA, "ai-stop.json"), "utf8")).stopped, true);
  s = await state();
  assert.deepEqual([s.stopped, s.stoppedBy], [true, "web"]);
  assert.equal(oj(["facts", "get"], env).out.code, "ai_stopped");
  // a marker that cannot be read counts as stopped, and resume writes it again
  fs.writeFileSync(path.join(DATA, "ai-stop.json"), "{{{");
  assert.equal((await state()).stoppedBy, "unreadable");
  assert.equal((await web("/api/guard/resume", { method: "POST", body: JSON.stringify({ token: (await (await web("/api/guard/token")).json()).token }) })).status, 200);
  assert.equal((await state()).stopped, false);
  assert.equal(oj(["facts", "get"], env).code, 0);
});
