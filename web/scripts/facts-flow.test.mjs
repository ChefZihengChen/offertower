// The facts through a real server (own port 3400-3409, data folder and build folder; invented data): the AI's `facts add` does not make a
// second fact of one degree and says which dates to ask for; on the page two that are there already are merged and put back exactly, the
// user picks where they differ, says where an accomplishment belongs, and what stands under a job goes along with it when they say so.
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
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-facts-"));
fs.mkdirSync(path.join(WEB, "..", ".oj"), { recursive: true });
const WORK = fs.mkdtempSync(path.join(WEB, "..", ".oj", "test-facts-"));
process.on("exit", () => { for (const d of [DATA, WORK]) fs.rmSync(d, { recursive: true, force: true }); });
async function freePort() {
  for (let p = 3400; p < 3410; p++) {
    const ok = await new Promise((res) => { const s = net.createServer(); s.once("error", () => res(false)); s.listen(p, "127.0.0.1", () => s.close(() => res(true))); });
    if (ok) return p;
  }
  throw new Error("no free port in 3400-3409");
}
const fetch = (url, init = {}) => globalThis.fetch(url, { ...init, headers: { connection: "close", ...(init.headers ?? {}) } });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

test("one degree is one fact; merge, undo and what belongs where", { timeout: 600_000 }, async (t) => {
  const port = await freePort(), base = `http://127.0.0.1:${port}`;
  const proc = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, detached: true, stdio: "ignore", env: { ...process.env, OJ_DATA_DIR: DATA, OJ_AUTO_REFRESH: "0", OJ_NEXT_DIST: ".next-test-facts", PORT: String(port) },
  });
  t.after(() => { try { process.kill(-proc.pid, "SIGTERM"); } catch { /* gone */ } });
  for (let i = 0; i < 180; i++) { if (await fetch(`${base}/api/guard/state`).then((x) => x.ok, () => false)) break; await sleep(1000); }
  const nav = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "none", accept: "text/html" };
  const cookie = await new Promise((ok, no) => http.get(`${base}/privacy`, { headers: { connection: "close", ...nav } }, (res) => { res.resume(); res.on("end", () => ok((res.headers["set-cookie"] ?? []).map((c) => c.split(";")[0]).join("; "))); }).on("error", no));
  const page = (p, init = {}) => fetch(`${base}${p}`, { ...init, headers: { origin: base, "sec-fetch-site": "same-origin", "content-type": "application/json", cookie, ...(init.headers ?? {}) } });
  const post = async (body) => { const r = await page("/api/facts", { method: "POST", body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };
  const facts = async () => { const r = await (await page("/api/facts")).json(); return Array.isArray(r) ? r : r.facts; };
  const one = async (id) => (await facts()).find((f) => f.id === id);
  let k = 0;
  const add = (source, list) => {
    const f = path.join(WORK, `f${++k}.json`);
    fs.writeFileSync(f, JSON.stringify({ source, facts: list }));
    const r = spawnSync(process.execPath, [OJ, "facts", "add", f, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8", timeout: 120_000 });
    return { code: r.status, out: JSON.parse(r.stdout || "null"), text: r.stdout + r.stderr };
  };

  // ---- the AI's door: the graduation date said later is a date of the degree that is there
  const resume = "M.S. in Statistics, Lakeview University. Data Analyst Intern at Northwind Foods, Jun 2024 to Aug 2024. Built a weekly sales report.";
  let r = add(resume, [
    { kind: "education", statement: "M.S. in Statistics at Lakeview University", quote: "M.S. in Statistics, Lakeview University", org: "Lakeview University", role: "M.S. in Statistics" },
    { kind: "experience", statement: "Data Analyst Intern at Northwind Foods", quote: "Data Analyst Intern at Northwind Foods, Jun 2024 to Aug 2024", org: "Northwind Foods", role: "Data Analyst Intern", start: "2024-06", end: "2024-08" },
    { kind: "accomplishment", statement: "Built a weekly sales report", quote: "Built a weekly sales report", org: "Northwind Foods" },
  ]);
  assert.equal(r.code, 0, r.text);
  assert.equal(r.out.added, 3);
  const ms = (await facts()).find((f) => f.kind === "education").id;
  assert.deepEqual(r.out.ask_dates.map((d) => [d.id, d.missing]), [[ms, ["start", "end"]]]);
  r = add("I graduate from Lakeview University in December 2026", [{ kind: "education", statement: "Graduates in December 2026", quote: "I graduate from Lakeview University in December 2026", org: "Lakeview University", role: "Graduation date", end: "2026-12" }]);
  assert.equal(r.code, 2, r.text);
  assert.equal(r.out.code, "nothing_saved");
  assert.deepEqual(r.out.dropped.map((d) => [d.code, d.existing, d.more, d.differ]), [["same_education", ms, { end: "2026-12" }, {}]]);
  assert.equal((await facts()).filter((f) => f.kind === "education").length, 1);
  // twice in one list, and a quote that is not there: each said for what it is, the rest saved
  const two = "B.S. in Mathematics, Harbor College, 2020 to 2024. BS Mathematics at Harbor College.";
  r = add(two, [
    { kind: "education", statement: "B.S. in Mathematics at Harbor College", quote: "B.S. in Mathematics, Harbor College, 2020 to 2024", org: "Harbor College", role: "B.S. in Mathematics", start: "2020-09", end: "2024-05" },
    { kind: "education", statement: "BS Mathematics", quote: "BS Mathematics at Harbor College", org: "Harbor College", role: "BS Mathematics" },
    { kind: "skill", statement: "Python", quote: "Python" },
  ]);
  assert.equal(r.out.added, 1, r.text);
  assert.deepEqual(r.out.dropped.map((d) => d.code).sort(), ["not_in_source", "same_education"]);

  // ---- the page: two that are there already (added by hand, as older data has them)
  const second = (await post({ kind: "education", org: "Lakeview University", role: "", start: "2025-09", end: "2026-12", statement: "I graduate in December 2026" })).body.id;
  const before = JSON.stringify((await facts()).filter((f) => [ms, second].includes(f.id)));
  r = await post({ action: "merge", ids: [second, ms] });
  assert.deepEqual([r.status, r.body.id], [200, ms], JSON.stringify(r.body));
  let f = await one(ms);
  assert.deepEqual([f.content.role, f.content.start, f.content.end, f.content.merged], ["M.S. in Statistics", "2025-09", "2026-12", { id: second }]);
  assert.match(f.content.statement, /M\.S\. in Statistics.*December 2026/);
  assert.equal(await one(second), undefined);
  assert.equal((await post({ action: "unmerge", id: ms })).status, 200);
  assert.equal(JSON.stringify((await facts()).filter((x) => [ms, second].includes(x.id))), before, "put back exactly");

  // they differ: nothing is chosen for the user
  await post({ id: ms, kind: "education", org: "Lakeview University", role: "M.S. in Statistics", start: "", end: "2027-05", statement: "M.S. in Statistics at Lakeview University" });
  r = await post({ action: "merge", ids: [ms, second] });
  assert.deepEqual([r.status, r.body.error, r.body.differ], [409, "merge_conflict", { end: ["2027-05", "2026-12"] }]);
  assert.ok(await one(second), "nothing changed");
  assert.equal((await post({ action: "merge", ids: [ms, second], pick: { end: second } })).status, 200);
  f = await one(ms);
  assert.deepEqual([f.content.start, f.content.end], ["2025-09", "2026-12"]);
  // changed since: no Undo any more, and it says so
  await post({ id: ms, kind: "education", org: "Lakeview University", role: "M.S. in Statistics", start: "2025-08", end: "2026-12", statement: f.content.statement });
  assert.equal((await one(ms)).content.merged, undefined);
  r = await post({ action: "unmerge", id: ms });
  assert.deepEqual([r.status, r.body.error], [409, "merge_gone"]);
  // two that are not one degree cannot be merged
  const bs = (await facts()).find((x) => x.content.org === "Harbor College").id;
  assert.equal((await post({ action: "merge", ids: [ms, bs] })).body.error, "not_same");

  // ---- where an accomplishment belongs
  const intern = (await facts()).find((x) => x.kind === "experience").id, report = (await facts()).find((x) => x.kind === "accomplishment").id;
  const job2 = (await post({ kind: "experience", org: "Quillstone Software", role: "Analyst", start: "2025-06", end: "2025-08", statement: "Analyst at Quillstone Software" })).body.id;
  const stray = (await post({ kind: "accomplishment", org: "", role: "", start: "", end: "", statement: "Cut a nightly job from 40 to 12 minutes" })).body.id;
  assert.equal((await post({ action: "place", id: stray, under: job2 })).status, 200);
  f = await one(stray);
  assert.deepEqual([f.content.under, f.content.org], [job2, "Quillstone Software"]);
  assert.equal((await post({ action: "place", id: stray, under: report })).body.error, "bad_place");
  const under = (await post({ kind: "accomplishment", under: intern, statement: "Answered 30 data requests" })).body.id;
  assert.deepEqual([(await one(under)).content.org, (await one(under)).content.under], ["Northwind Foods", intern]);

  // the company gets another name: what stands under it too, when the user says so
  const rename = { id: intern, kind: "experience", org: "Northwind Foods Inc.", role: "Data Analyst Intern", start: "2024-06", end: "2024-08", statement: "Data Analyst Intern at Northwind Foods Inc." };
  assert.equal((await post({ ...rename, also: [report, under] })).status, 200);
  assert.deepEqual([(await one(report)).content.org, (await one(under)).content.org, (await one(under)).content.under], ["Northwind Foods Inc.", "Northwind Foods Inc.", intern]);
  // deleted alone: what stood under it stays; with it: it goes too
  assert.equal((await post({ id: intern, delete: true })).status, 200);
  assert.ok(await one(report));
  assert.equal((await post({ id: job2, delete: true, also: [stray] })).status, 200);
  assert.equal(await one(stray), undefined);

  // ---- a date left out is not asked for again; an unknown action changes nothing
  const third = (await post({ kind: "education", org: "Elm Institute", role: "M.A. in History", start: "", end: "2019-05", statement: "M.A. in History at Elm Institute" })).body.id;
  assert.equal((await post({ action: "no_dates", id: third, which: ["start"] })).status, 200);
  assert.deepEqual((await one(third)).content.no_dates, ["start"]);
  assert.equal((await one(third)).content.start ?? null, null, "nothing is filled in");
  assert.equal((await post({ action: "wipe", id: third, delete: true })).status, 400);
  assert.ok(await one(third));

  // the AI has no way to these: they are the user's clicks on the page
  const bare = await fetch(`${base}/api/facts`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "merge", ids: [ms, bs] }) });
  assert.ok(bare.status >= 400, "not without the page");
});
