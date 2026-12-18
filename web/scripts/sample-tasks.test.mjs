// A made-up sample job is never handed to the user's AI (no OJ_SAMPLE_TASKS here, unlike the other end-to-end tests):
// wanting a sample card makes no task, the task list and the waiting count do not hold it, and /api/tasks says why.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { waitingCount } from "../src/lib/queue.ts";

const WEB = path.join(import.meta.dirname, "..");
const OJ = path.join(WEB, "..", "oj.mjs");
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-sample-"));
process.on("exit", () => fs.rmSync(DATA, { recursive: true, force: true }));
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
// connection: close = a new connection for every request: spawnSync (node oj.mjs) blocks this process for longer than the server keeps an idle one (ECONNRESET)
const get = async (url, init = {}) => { for (let i = 0; ; i++) { try { return await fetch(url, { ...init, headers: { connection: "close", ...(init.headers ?? {}) } }); } catch (e) { if (i >= 4) throw e; await new Promise((ok) => setTimeout(ok, 1500)); } } };

test("a sample card in the waiting count: never", () => {
  const card = (id, ats) => ({ id, prep: "ready", ai: "waiting", job: { status: "open", ats } });
  assert.equal(waitingCount([card(1, "sample"), card(2, "greenhouse"), { id: 3, prep: "ready", ai: "waiting", job: null }]), 2);
  assert.equal(waitingCount([card(1, "sample")]), 0);
});

test("wanting a sample job makes no tailor task; /api/tasks answers sample_job", { timeout: 300_000 }, async (t) => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    cwd: WEB, env: { ...process.env, OJ_DATA_DIR: DATA, OJ_AUTO_REFRESH: "0", OJ_NEXT_DIST: ".next-test-sample", OJ_DEV_TOOLS: "1", PORT: String(port) }, stdio: "ignore",
  });
  t.after(() => server.kill("SIGTERM"));
  for (let i = 0; i < 120; i++) {
    if (await fetch(`${base}/privacy`).then((r) => r.ok, () => false)) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  const page = (p, init = {}) => get(`${base}${p}`, { ...init, headers: { origin: base, "content-type": "application/json" } });
  const oj = (args) => {
    const r = spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, OJ_URL: base }, encoding: "utf8", timeout: 160_000 });
    let out = null; try { out = JSON.parse(r.stdout); } catch { /* not JSON */ }
    return { code: r.status, out };
  };
  assert.equal((await page("/api/dev/tools", { method: "POST", body: JSON.stringify({ action: "sample_profile" }) })).status, 200);
  const job = (await (await get(`${base}/library?q=analyst&place=any&sponsor=any&fn=any`)).text()).match(/data-job-key="(sample:[^"]+)"/);
  assert.ok(job, "a sample job to want");
  const want = await page("/api/cards", { method: "POST", body: JSON.stringify({ job_key: decodeURIComponent(job[1]) }) });
  assert.equal(want.status, 200);
  const { cardId } = await want.json();
  const made = await page("/api/tasks", { method: "POST", body: JSON.stringify({ kind: "tailor", card_id: cardId }) });
  assert.equal(made.status, 409);
  assert.equal((await made.json()).error, "sample_job");
  const list = oj(["tasks"]);
  assert.ok(!list.out.tasks.some((x) => x.card === cardId), "no task for the sample card");
  const doc = oj(["doctor"]);
  assert.ok(!doc.out.tasks.some((x) => x.kind === "tailor"), "doctor counts none either");
});
