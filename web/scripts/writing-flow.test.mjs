// The writing lists and the facts changes, through a real server (its own port, data folder and build folder; invented data):
// the page's API and `node oj.mjs prefs ...`, `facts edit`, `facts remove`. The AI needs the user's own words (`said`), a stale version is
// refused with the item as it is now, each AI change is one line of the AI log that can be taken back, `task get` gives the writing AI the
// list (and the old rules no longer hold the moved sentences), facts changed by the AI come out as the page's own change makes them,
// and when all AI is stopped nothing is read or written by it.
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
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-writing-"));
const MAIL = fs.mkdtempSync(path.join(os.tmpdir(), "oj-writing-mail-"));
fs.mkdirSync(path.join(WEB, "..", ".oj"), { recursive: true });
const WORK = fs.mkdtempSync(path.join(WEB, "..", ".oj", "test-writing-"));
process.on("exit", () => { for (const d of [DATA, MAIL, WORK]) fs.rmSync(d, { recursive: true, force: true }); });

async function freePort() {
  for (let p = 3720 + Math.floor(Math.random() * 10); ; p = 3720 + ((p - 3720 + 1) % 10)) {
    const ok = await new Promise((res) => { const s = net.createServer(); s.once("error", () => res(false)); s.listen(p, "127.0.0.1", () => s.close(() => res(true))); });
    if (ok) return p;
  }
}
const fetch = (url, init = {}) => globalThis.fetch(url, { ...init, headers: { connection: "close", ...(init.headers ?? {}) } });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const draft = (name, v) => { const f = path.join(WORK, name); fs.writeFileSync(f, JSON.stringify(v)); return f; };

test("the writing lists and fact changes: page and AI, the guard around the AI", { timeout: 600_000 }, async (t) => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, detached: true, stdio: "ignore",
    env: { ...process.env, OJ_DATA_DIR: DATA, OJ_MAIL_DIR: MAIL, OJ_AUTO_REFRESH: "0", OJ_NEXT_DIST: ".next-test-writing", PORT: String(port) },
  });
  t.after(() => { try { process.kill(-proc.pid, "SIGTERM"); } catch { /* gone */ } });
  for (let i = 0; i < 180; i++) { if (await fetch(`${base}/api/guard/state`).then((x) => x.ok, () => false)) break; await sleep(1000); }
  const nav = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "none", accept: "text/html" };
  const cookie = await new Promise((ok, no) => http.get(`${base}/privacy`, { headers: { connection: "close", ...nav } }, (res) => { res.resume(); res.on("end", () => ok((res.headers["set-cookie"] ?? []).find((c) => c.startsWith("oj_page="))?.split(";")[0])); }).on("error", no));
  assert.ok(cookie, "the page cookie");
  // what the user does on the page
  const page = (p, init = {}) => fetch(`${base}${p}`, { ...init, headers: { origin: base, "sec-fetch-site": "same-origin", "content-type": "application/json", cookie, ...(init.headers ?? {}) } });
  const post = (p, body) => page(p, { method: "POST", body: JSON.stringify(body) });
  const oj = (args) => {
    const r = spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_MAIL_DIR: MAIL, OJ_URL: base }, encoding: "utf8", timeout: 120_000 });
    let out = null; try { out = JSON.parse(r.stdout); } catch { /* not JSON */ }
    return { code: r.status, out, text: r.stdout + r.stderr };
  };
  const list = async (area) => (await (await page(`/api/writing?area=${area}`)).json()).lists[0];

  // ---- facts: a paper, a kind of the user's own, and two experiences to be changed in the two ways
  const SOURCE = "I published Graph methods for order routing in Journal of Example Studies in May 2025. I volunteered at the Riverside Food Bank. "
    + "Data Analyst Intern at Northwind Foods, Jun 2025 to Aug 2025. Data Analyst Intern at Quillstone Software, Jun 2025 to Aug 2025.";
  const added = oj(["facts", "add", draft("facts.json", { source: SOURCE, facts: [
    { kind: "publication", statement: "Published Graph methods for order routing in Journal of Example Studies", quote: "I published Graph methods for order routing in Journal of Example Studies in May 2025", org: "Journal of Example Studies", start: "2025-05" },
    { kind: "other", category: "  Volunteering ", statement: "Volunteered at the Riverside Food Bank", quote: "I volunteered at the Riverside Food Bank" },
    { kind: "other", category: "awards", statement: "Won the Example Prize", quote: "I volunteered at the Riverside Food Bank" },
    { kind: "experience", statement: "Data Analyst Intern at Northwind Foods", quote: "Data Analyst Intern at Northwind Foods, Jun 2025 to Aug 2025", org: "Northwind Foods", role: "Data Analyst Intern", start: "2025-06", end: "2025-08" },
    { kind: "experience", statement: "Data Analyst Intern at Quillstone Software", quote: "Data Analyst Intern at Quillstone Software, Jun 2025 to Aug 2025", org: "Quillstone Software", role: "Data Analyst Intern", start: "2025-06", end: "2025-08" },
  ] })]);
  assert.equal(added.code, 0, added.text);
  assert.equal(added.out.added, 5);
  const got = oj(["facts", "get"]).out;
  assert.ok(got.kinds.includes("publication"));
  assert.deepEqual(got.categories, ["Volunteering"], "the user's own names; \"awards\" is the kind award");
  const by = (s) => got.facts.find((f) => f.statement.startsWith(s));
  assert.equal(by("Published").kind, "publication");
  assert.deepEqual([by("Volunteered").kind, by("Volunteered").category], ["other", "Volunteering"]);
  assert.deepEqual([by("Won").kind, by("Won").category ?? null], ["award", null]);
  assert.deepEqual((await (await page("/api/facts/categories")).json()).categories, ["Volunteering"]);
  assert.equal(oj(["facts", "add", draft("long.json", { source: "x y z", facts: [{ kind: "other", category: "x".repeat(21), statement: "x", quote: "x" }] })]).out.code, "bad_facts");

  // the page: a paper and a kind of its own, in the same ways
  assert.equal((await post("/api/facts", { kind: "other", category: " Certificates ", statement: "Example Cert" })).status, 200);
  assert.equal((await post("/api/facts", { kind: "publication", statement: "A poster", org: "Example Conference", start: "2024-03" })).status, 200);
  assert.equal((await post("/api/facts", { kind: "other", category: "论文发表", statement: "Another paper" })).status, 200);
  const onPage = await (await page("/api/facts")).json();
  assert.deepEqual(onPage.find((f) => f.content.statement === "Example Cert").content.category, "Certificates");
  assert.equal(onPage.find((f) => f.content.statement === "Another paper").kind, "publication", "a kind's own name, in Chinese, is that kind");
  assert.deepEqual((await (await page("/api/facts/categories")).json()).categories, ["Volunteering", "Certificates"]);
  assert.equal((await post("/api/facts", { kind: "other", category: "y".repeat(21), statement: "z" })).status, 400);

  // facts edit / remove by the AI = the page's own change
  const [a, b] = [by("Data Analyst Intern at Northwind"), by("Data Analyst Intern at Quillstone")];
  assert.equal((await post("/api/facts", { id: a.id, kind: "experience", statement: a.statement, org: a.org, role: a.role, start: "2025-07", end: "2025-08" })).status, 200);
  const e = oj(["facts", "edit", draft("edit.json", { source: "The internship at Quillstone started in July", id: b.id, start: "2025-07" })]);
  assert.equal(e.code, 0, e.text);
  const again = await (await page("/api/facts")).json();
  const shape = (f) => ({ kind: f.kind, start: f.content.start, end: f.content.end, role: f.content.role, confirmed: f.confirmed, gone: f.content.gone_dates ?? null, en: f.content.en ?? null });
  assert.deepEqual(shape(again.find((f) => f.id === b.id)), shape(again.find((f) => f.id === a.id)), "the same change, the same result");
  assert.equal(shape(again.find((f) => f.id === a.id)).confirmed, true, "a fact the user put right counts as confirmed");
  assert.equal(oj(["facts", "edit", draft("e2.json", { id: b.id, start: "2025-08" })]).out.code, "no_source");
  assert.equal(oj(["facts", "edit", draft("e3.json", { source: "x", id: b.id, statement: "Data Analyst Intern at Quillstone Software, 5 reports" })]).out.code, "not_said", "a number the user never said");
  assert.equal(oj(["facts", "edit", draft("e4.json", { source: "x", id: b.id, start: "July" })]).out.code, "bad_date");
  const nofact = oj(["facts", "edit", draft("e5.json", { source: "x", id: 99999, start: "2025-08" })]);
  assert.deepEqual([nofact.out.code, nofact.code], ["no_fact", 2], "a fact that is not there: exit 2 (the AI can fix it), not an error");
  const cert = again.find((f) => f.content.statement === "Example Cert");
  const moved = oj(["facts", "edit", draft("e6.json", { source: "that certificate is a publication", id: cert.id, kind: "publication" })]);
  assert.equal(moved.code, 0, moved.text);
  assert.equal(((await (await page("/api/facts")).json()).find((f) => f.id === cert.id)).content.category, undefined, "the name goes with the kind");
  const rm = oj(["facts", "remove", draft("rm.json", { source: "delete the volunteering one", ids: [by("Volunteered").id, 424242] })]);
  assert.deepEqual([rm.code, rm.out.removed, rm.out.not_found], [0, [by("Volunteered").id], [424242]]);
  assert.deepEqual(oj(["facts", "get"]).out.categories, [], "a name goes with the last fact that has it");

  // ---- the lists: the AI
  let l = oj(["prefs", "list"]);
  assert.equal(l.code, 0, l.text);
  assert.deepEqual([l.out.resume.count, l.out.answers.count, l.out.ready], [7, 4, 0]);
  assert.ok(l.out.locked.resume.length >= 5 && l.out.locked.answers.length >= 5);
  assert.deepEqual(l.out.answers.items.map((i) => [i.n, i.id, i.version]), [[1, "a1", 0], [2, "a2", 0], [3, "a3", 0], [4, "a4", 0]]);
  for (const it of [...l.out.resume.items, ...l.out.answers.items]) {
    assert.ok(it.is_default && typeof it.zh === "string" && typeof it.en === "string" && it.en !== it.text, `${it.id}: a default carries zh and en`);
  }
  // no words of the user, no change
  let r = oj(["prefs", "add", draft("p1.json", { area: "answers", text: "Two or three sentences each" })]);
  assert.deepEqual([r.code, r.out.code], [2, "said_required"]);
  r = oj(["prefs", "add", draft("p2.json", { area: "answers", text: "why company and why role: two or three sentences each", said: "from now on two or three sentences are enough" })]);
  assert.equal(r.code, 0, r.text);
  assert.deepEqual([r.out.added.n, r.out.added.by, r.out.added.said], [5, "ai", "from now on two or three sentences are enough"]);
  assert.equal(oj(["prefs", "add", draft("p3.json", { area: "nothing", text: "x", said: "x" })]).out.code, "bad_area");
  assert.equal(oj(["prefs", "add", draft("p4.json", { area: "resume", text: "x".repeat(201), said: "x" })]).out.code, "too_long");
  assert.equal(oj(["prefs", "add", draft("p5.json", { area: "resume", text: "my key is sk-ant-" + "a1B2c3D4".repeat(4), said: "x" })]).out.code, "looks_like_key");
  // the page sees it at once, with who and what was said
  let ans = await list("answers");
  assert.deepEqual([ans.count, ans.items[4].by, ans.ai_today], [5, "ai", { added: 1, changed: 0, removed: 0 }]);
  // the user changes item 5 on the page; the AI, who read it before, is refused and told what it says now
  const ver = ans.items[4].version;
  assert.equal((await post("/api/writing", { action: "edit", area: "answers", id: ans.items[4].id, version: ver, text: "Two sentences each" })).status, 200);
  r = oj(["prefs", "edit", draft("p6.json", { area: "answers", n: 5, text: "Three sentences each", version: ver, said: "three please" })]);
  assert.deepEqual([r.code, r.out.code, r.out.current.text, r.out.current.version], [2, "changed", "Two sentences each", ver + 1]);
  r = oj(["prefs", "edit", draft("p7.json", { area: "answers", n: 5, text: "Three sentences each", version: ver + 1, said: "three please" })]);
  assert.equal(r.code, 0, r.text);
  // a page that saves the old version: it is told, nothing is written over
  let stale = await post("/api/writing", { action: "edit", area: "answers", id: ans.items[4].id, version: ver + 1, text: "Stale words" });
  assert.deepEqual([stale.status, (await stale.json()).current.text], [409, "Three sentences each"]);
  // delete by the AI, and the page says "gone" to a save of that item
  r = oj(["prefs", "remove", draft("p8.json", { area: "answers", n: 1, version: 0, said: "the first one is not needed" })]);
  assert.deepEqual([r.code, r.out.removed.id], [0, "a1"]);
  stale = await post("/api/writing", { action: "edit", area: "answers", id: "a1", version: 0, text: "x" });
  assert.deepEqual([stale.status, (await stale.json()).code], [409, "gone"]);
  assert.equal(oj(["prefs", "remove", draft("p9.json", { area: "answers", n: 1, said: "x" })]).out.code, "version_required");
  assert.deepEqual((await list("answers")).items.map((i) => i.id).slice(0, 2), ["a2", "a3"], "the numbers close up: n is the place now");

  // only the user's own page changes the page's lists
  assert.equal((await fetch(`${base}/api/writing`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "add", area: "resume", text: "x" }) })).status, 403);
  const tokenOnly = await fetch(`${base}/api/writing`, { method: "POST", headers: { origin: base, "sec-fetch-site": "same-origin", "content-type": "application/json", "x-oj-token": fs.readFileSync(path.join(DATA, "agent-token"), "utf8").trim() }, body: JSON.stringify({ action: "add", area: "resume", text: "x" }) });
  assert.equal(tokenOnly.status, 403, "the AI's token on the page's address");
  assert.equal((await post("/api/writing", { action: "add", area: "resume", text: "key sk-ant-" + "a1B2c3D4".repeat(4) })).status, 422, "the page refuses keys too");
  const tooLong = await post("/api/writing", { action: "add", area: "resume", text: "x".repeat(201) });
  assert.deepEqual([tooLong.status, (await tooLong.json()).code], [422, "too_long"]);
  // delete and undo on the page; reset and undo
  const res = await list("resume");
  const del = await (await post("/api/writing", { action: "remove", area: "resume", id: "r2", version: 0 })).json();
  assert.equal((await list("resume")).count, res.count - 1);
  const un = await (await post("/api/writing", { action: "restore", area: "resume", id: "r2", version: del.removed.version })).json();
  assert.deepEqual([un.ok, un.item.n], [true, 2], "back in its place");
  await post("/api/writing", { action: "add", area: "resume", text: "Put SQL first in skills" });
  const rs = await (await post("/api/writing", { action: "reset", area: "resume" })).json();
  assert.deepEqual([rs.ok, rs.dropped.added, (await list("resume")).count], [true, 1, 7]);
  assert.equal((await (await post("/api/writing", { action: "restore_all", area: "resume", undo: rs.undo })).json()).count, 8);
  assert.equal((await list("resume")).items.at(-1).text, "Put SQL first in skills");

  // ---- what the writing AI is given: the lists, and the rules say who wins
  const tasks = oj(["tasks"]);
  const base_task = tasks.out.tasks.find((x) => x.kind === "base");
  assert.ok(base_task, JSON.stringify(tasks.out));
  const task = oj(["task", "get", String(base_task.id)]);
  assert.equal(task.code, 0, task.text);
  assert.equal(task.out.writing.resume.length, 8);
  assert.equal(task.out.writing.resume.at(-1), "Put SQL first in skills");
  assert.equal(task.out.writing.answers[3], "Three sentences each");
  assert.equal(task.out.writing.answers.length, 4);
  assert.ok(task.out.writing.resume[0].startsWith("Bullets: a short bold heading"), "an untouched default is the English sentence");
  assert.match(task.out.rules, /the rule above wins/);
  assert.ok(!task.out.rules.includes("One to four bullets per role"));
  assert.ok(!JSON.stringify(task.out.review_rules).includes("Put SQL first"), "the reviewer's rules do not carry the list");
  assert.equal(task.out.user_prefs, undefined);

  // ---- the AI log: each change is one line, with no words in it, and can be taken back
  const log = async () => (await (await fetch(`${base}/api/guard/log?days=3650`)).json()).items;
  const lines = (await log()).filter((i) => /^prefs_/.test(i.action));
  assert.ok(["prefs_add", "prefs_edit", "prefs_remove", "prefs_list"].every((a) => lines.some((i) => i.action === a)), lines.map((i) => i.action).join());
  assert.ok(!JSON.stringify(await log()).includes("Three sentences each"), "no content in the log");
  // an item the user changed after the AI added it is not taken back (their words stay); one nobody touched goes
  const oldAdd = lines.find((i) => i.action === "prefs_add" && i.result === "ok");
  const kept = await (await page(`/api/guard/undo/${oldAdd.id}`, { method: "POST" })).json();
  assert.deepEqual([kept.done, kept.partial[0]?.why], [0, "changed_since"], JSON.stringify(kept));
  assert.equal((await list("answers")).items.at(-1).text, "Three sentences each");
  const fresh = oj(["prefs", "add", draft("p10.json", { area: "resume", text: "Keep the skills to one line", said: "skills on one line" })]);
  assert.equal(fresh.code, 0, fresh.text);
  const before = await list("resume");
  const freshRun = (await log()).find((i) => i.action === "prefs_add" && i.result === "ok");
  const undone = await (await page(`/api/guard/undo/${freshRun.id}`, { method: "POST" })).json();
  assert.ok(undone.done >= 1, JSON.stringify(undone));
  const after = await list("resume");
  assert.deepEqual([after.count, after.items.some((i) => i.text === "Keep the skills to one line")], [before.count - 1, false], "the item the AI added is gone");
  const fact = (await log()).filter((i) => i.action === "facts_edit" && i.result === "ok").at(-1);   // the first one: the date of the Quillstone internship
  assert.ok(fact, "facts edit is in the log");
  const runFact = await (await page(`/api/guard/undo/${fact.id}`, { method: "POST" })).json();
  assert.ok(runFact.done >= 1, JSON.stringify(runFact));
  assert.equal((await (await page("/api/facts")).json()).find((f) => f.id === b.id).content.start, "2025-06", "the AI's change of the date is taken back");

  // ---- all AI stopped: it can neither read nor write the lists or the facts; the user still can
  const before2 = await list("resume");
  assert.equal(oj(["stop"]).code, 0);
  for (const args of [["prefs", "list"], ["prefs", "add", draft("s1.json", { area: "resume", text: "x", said: "x" })], ["facts", "edit", draft("s2.json", { source: "x", id: b.id, start: "2025-09" })], ["facts", "remove", draft("s3.json", { source: "x", ids: [b.id] })]]) {
    const s = oj(args);
    assert.deepEqual([s.code, s.out.code], [2, "ai_stopped"], args.join(" "));
  }
  assert.deepEqual(await list("resume"), before2, "nothing changed");
  assert.equal((await post("/api/writing", { action: "add", area: "resume", text: "The user can still" })).status, 200);
  assert.equal((await (await page("/api/facts")).json()).find((f) => f.id === b.id).content.start, "2025-06");
});
