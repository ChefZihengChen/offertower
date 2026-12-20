// The "stop AI" fixes after the user test (2026-12-19), on the guard alone: real embedded Postgres, a folder of its own, no server.
//   - pausing what is already paused writes nothing to the log a second time
//   - "stop all AI" lists the forms that were open as cut short (kind fill, the job's card), keeps them over a resume and a restart, and
//     a new hand-over (or the user's close) takes them off; a form that was sent is not listed
//   - a run the stop cut off while it was going is listed at the moment it was cut
// Everyone and everything here is invented.
import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { createGuard } from "../src/lib/guard/core.ts";
import { writeItem } from "../src/lib/guard/stopfile.mjs";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const parts = fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort();
const pg = await PGlite.create({ extensions: { pg_trgm } });
for (const f of ["local_auth.sql", "schema.sql", ...parts.map((p) => `parts/${p}`)]) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
const als = new AsyncLocalStorage();
const db = {
  q: async (sql, p = []) => (await (als.getStore() ?? pg).query(sql, p)).rows,
  tx: (fn) => (als.getStore() ? fn() : pg.transaction((t) => als.run(t, fn))),
};
const dirs = [];
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "oj-stopfix-")); dirs.push(d); return d; };
process.on("exit", () => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

const U = "00000000-0000-4000-8000-0000000000d1";
await pg.query("insert into auth.users (id, email) values ($1, 'x@localhost')", [U]);
const card = async (name, applied = false) => (await db.q("insert into cards (user_id, custom, source, decision, applied_at) values ($1, $2::jsonb, 'custom', 'want', $3) returning id::int as id",
  [U, JSON.stringify({ company: name, title: "Analyst" }), applied ? new Date().toISOString() : null]))[0].id;

test("pausing what is already paused is one line in the log, not two; a stop the AI's command wrote itself is still recorded once", async () => {
  const dir = mk();
  const g = createGuard({ db, dir, mailDirs: [], appendOnlyFlag: false });
  const rows = async (c) => (await db.q("select event from ai_log where subject = $1 and note = 'kind=fill' and event = 'stop'", [`card:${c}`])).length;
  const first = await g.stop("user", { kind: "fill", card: 21 });
  assert.equal(first.items.find((i) => i.card === 21).stopped, true);
  const epoch = first.items.find((i) => i.card === 21).epoch;
  const again = await g.stop("user", { kind: "fill", card: 21 });
  assert.equal(again.items.find((i) => i.card === 21).epoch, epoch, "nothing new happened: the same stop");
  assert.equal(await rows(21), 1, "one line");
  // another job is a new thing
  await g.stop("user", { kind: "fill", card: 22 });
  assert.equal(await rows(22), 1);
  // after a resume, a pause is a new one again
  await g.resume({ kind: "fill", card: 21 });
  await g.stop("user", { kind: "fill", card: 21 });
  assert.equal(await rows(21), 2);
  // `node oj.mjs stop card:N --only fill` writes the marker first and then tells the app (markerAlready): that is the first the log hears of it
  writeItem(dir, { kind: "fill", card: 23 }, true, { by: "ai" });
  await g.stop("chat_ai", { kind: "fill", card: 23, markerAlready: true });
  assert.equal(await rows(23), 1);
  await g.stop("chat_ai", { kind: "fill", card: 23 });
  assert.equal(await rows(23), 1, "and a second telling adds nothing");
});

test("stop all AI lists the forms that were open as cut short, over a resume and a restart, until handed over again or closed; a form that was sent is not listed", async () => {
  const dir = mk();
  const g = createGuard({ db, dir, mailDirs: [], appendOnlyFlag: false });
  const a = await card("Maple Retail"), b = await card("Birch Foods"), sent = await card("Cedar Tools", true), never = await card("Alder Co");
  for (const c of [a, b, sent]) g.handedOver(c);
  g.handedOver(0); g.handedOver(-4); g.handedOver(Number.NaN);   // not a job: nothing
  assert.deepEqual((await g.status()).interrupted, [], "nothing is cut short before a stop");
  await g.stop("user");
  let cut = (await g.status()).interrupted;
  assert.deepEqual(cut.map((c) => [c.kind, c.card]).sort((x, y) => x[1] - y[1]), [["fill", a], ["fill", b]].sort((x, y) => x[1] - y[1]), "the two open forms, not the sent one, not the one never handed over");
  assert.ok(cut.every((c) => c.at && c.company), "with the time and the job's name (looked up now)");
  assert.ok(!cut.some((c) => c.card === never || c.card === sent));
  // a second stop does not list them twice
  await g.stop("user");
  assert.equal((await g.status()).interrupted.length, 2);
  // kept over a resume
  await g.resume();
  assert.equal((await g.status()).interrupted.length, 2, "still there after Resume AI");
  // and over a restart of the app (the same folder, a new guard on the same database)
  const g2 = createGuard({ db, dir, mailDirs: [], appendOnlyFlag: false });
  await g2.ready();
  assert.deepEqual((await g2.status()).interrupted.map((c) => c.card).sort(), [a, b].sort());
  // started again: the form is handed over once more (what the handoff route does) -> no longer cut short
  g2.handedOver(a);
  await sleep(50);
  assert.deepEqual((await g2.status()).interrupted.map((c) => c.card), [b]);
  // closed by the user
  await g2.dismissInterrupted({ kind: "fill", card: b });
  assert.deepEqual((await g2.status()).interrupted, []);
  // the forms handed over before this stop are forgotten: a second stop adds only what was handed over since
  await g2.resume();
  await g2.stop("user");
  assert.deepEqual((await g2.status()).interrupted.map((c) => c.card), [a], "only the form handed over after the last stop");
  await g2.resume();   // (the database is shared with the tests below: it must not stay stopped)
});

test("a form handed over long ago is not 'open': it is not listed", async () => {
  const dir = mk();
  const g = createGuard({ db, dir, mailDirs: [], appendOnlyFlag: false });
  const c = await card("Fir Outfitters");
  const real = Date.now;
  Date.now = () => real() - 2 * 3600_000;
  try { g.handedOver(c); } finally { Date.now = real; }
  await g.stop("user");
  assert.deepEqual((await g.status()).interrupted, []);
  await g.resume();
});

test("a run the stop cut off while it was going is listed at the moment it was cut, with its own reason; one refused at the start keeps its time", async () => {
  const dir = mk();
  const g = createGuard({ db, dir, mailDirs: [], appendOnlyFlag: false });
  const began = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:31", kind: "tailor" });
  assert.ok(began.ok);
  await sleep(30);
  await g.stop("user");
  await sleep(30);
  await g.end(began.runId, { status: "stopped", note: "cut_all" });   // (lib/tailor-run.ts runOne ends the run so when the stop reached it)
  const refused = await g.begin({ actor: "background_ai", action: "tailor", subject: "card:32", kind: "tailor" });
  assert.equal(refused.ok, false);
  const { items } = await g.listRuns({});
  const run = items.find((i) => i.id === began.runId), stop = items.find((i) => i.action === "stop"), no = items.find((i) => i.jobId === 32);
  assert.equal(run.why, "cut_all");
  const rows = await db.q("select event, at from ai_log where run_id = $1 order by seq", [began.runId]);
  const beginAt = rows.find((r) => r.event === "begin").at, endAt = rows.find((r) => r.event === "end").at;
  assert.equal(Date.parse(run.at), Date.parse(endAt), "the end's time, not the beginning's");
  assert.ok(Date.parse(run.at) > Date.parse(beginAt));
  assert.ok(Date.parse(run.at) >= Date.parse(stop.at), "not before the line that says all AI was stopped");
  // newest first: the cut-off run is above (after) the stop's line, which is above the refused one
  assert.ok(items.indexOf(run) < items.indexOf(stop), "the list reads: cut off, under it the stop's line");
  assert.equal(no.why, "stopped", "a run turned away at the start is still 'AI was stopped at the time'");
  assert.equal(no.result, "blocked");
  await g.resume();
});

// What the pages are made of (the browser checks are in hands-off-ui.test.mjs)
test("the 'Resume AI' note with a button stays until it is closed; the handoff route is quiet only for card 0; the end of a cut-off run says which stop", () => {
  const src = (f) => fs.readFileSync(path.join(import.meta.dirname, "..", "src", f), "utf8");
  assert.match(src("components/StoppedBar.tsx"), /\.\.\.\(n \? \{ keep: true \} : \{ ms: 20000 \}\)/, "with the 'Resume these N' button: no timer");
  assert.match(src("components/Toast.tsx"), /if \(!x \|\| x\.keep \|\|/);
  assert.match(src("app/api/cards/[id]/handoff/route.ts"), /quiet: id === 0 \}/);
  assert.match(src("lib/tailor-run.ts"), /note: s\.level === "job" \? "cut_job" : s\.level === "kind" \? "cut_kind" : "cut_all"/);
  assert.match(src("lib/guard/index.ts"), /guard\.handedOver\(cardId\)/, "a form handed over is remembered as open");
});
