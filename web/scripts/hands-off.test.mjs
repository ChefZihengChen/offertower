// "Apply to N jobs today", end to end through `node oj.mjs`, with no real model: jobs pick, want
// (the day's goal and --force), unwant, and the voluntary answers the user's AI must never see or change.
// Its own server on a free port, data folder and build folder; everyone and everything here is invented.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import zlib from "node:zlib";
import { plainResume } from "../src/lib/resume.ts";
import { pageHeaders } from "./fixtures/page.mjs";

const WEB = path.join(import.meta.dirname, "..");
const OJ = path.join(WEB, "..", "oj.mjs");
const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "oj-hands-"));
fs.mkdirSync(path.join(WEB, "..", ".oj"), { recursive: true });
const WORK = fs.mkdtempSync(path.join(WEB, "..", ".oj", "test-hands-"));
const PRELOAD = path.join(import.meta.dirname, "fixtures", "offline-preload.cjs");
const NET_LOG = path.join(DATA, "net.log");
process.on("exit", () => { for (const d of [DATA, WORK]) fs.rmSync(d, { recursive: true, force: true }); });

const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => ok(p)); }); });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
// connection: close: spawnSync (oj) stops this process for a while, and a connection kept from before it may be closed by then
async function get(url, init = {}) {
  for (let i = 0; ; i++) {
    try { return await fetch(url, { ...init, headers: { connection: "close", ...(init.headers ?? {}) } }); } catch (e) { if (i >= 4) throw e; await sleep(1500); }
  }
}

let ENV = {};
function oj(...args) {
  const r = spawnSync(process.execPath, [OJ, ...args, "--json"], { env: { ...process.env, OJ_DATA_DIR: DATA, ...ENV }, encoding: "utf8", timeout: 160_000 });
  let out = null;
  try { out = JSON.parse(r.stdout); } catch { /* not JSON */ }
  return { code: r.status, out, text: r.stdout + r.stderr };
}
const draft = (name, v) => { const f = path.join(WORK, name); fs.writeFileSync(f, JSON.stringify(v)); return f; };

// ---- the made-up job library: 14 Greenhouse jobs whose skills fall one by one (so the scores fall), two Workday jobs
// with the best skills, one Lever, one Ashby, and four a feed must never offer.
// k skills the sample student does not have are added to three they do: the more of them, the lower the score
const UNKNOWN = ["Rust", "Go", "Kotlin", "Scala", "Elixir", "Haskell", "Erlang", "Clojure", "Swift", "Dart", "Lua", "Perl", "Julia", "Fortran", "COBOL"];
const SKILLS = { slice: (_, k) => ["Python", "SQL", "Tableau", ...UNKNOWN.slice(0, k)] };
const job = (key, company, title, ats, n, extra = {}) => ({
  job_key: key, group_key: `${company}|${title}`, company, title, url: `https://boards.example.com/${key.replaceAll(":", "/")}`, ats, status: "open",
  first_seen: new Date().toISOString().slice(0, 10), jd_text: `Fictional posting for ${title} at ${company}. `.repeat(6), function: "data_analytics",
  seniority: "entry", employment_type: "full_time", states: ["CA"], board_location: "San Francisco, CA", workplace: "onsite", sponsor_status: "jd_yes",
  skills: SKILLS.slice(0, n), majors: [], ...extra,
});
const JOBS = [
  ...Array.from({ length: 14 }, (_, i) => job(`greenhouse:co${i}:${100 + i}`, `Harbor Analytics ${String.fromCharCode(65 + i)}`, "Data Analyst, New Grad", "greenhouse", i)),
  // the Workday jobs also name the student's major, so they score above every other job
  job("workday:acme/wd5/ext:J-1", "Acme Retail Group", "Merchandising Analyst", "workday", 0, { majors: ["Business Analytics"] }),
  job("workday:acme/wd5/ext:J-2", "Beacon Foods", "Supply Analyst", "workday", 0, { majors: ["Business Analytics"] }),
  job("lever:lanternco:200", "Lantern Cooperative", "Business Analyst", "lever", 1),
  job("ashby:quillstone:300", "Quillstone Software", "Product Analyst", "ashby", 2),
  job("greenhouse:unreadable:800", "Unreadable Forms Co", "Data Analyst, New Grad", "greenhouse", 12),   // its form cannot be read (the preload answers 404)
  job("greenhouse:closedco:400", "Closed Door Inc", "Data Analyst", "greenhouse", 0, { status: "closed", closed_on: new Date().toISOString().slice(0, 10) }),
  job("greenhouse:seniorco:500", "Seniorly Co", "Senior Data Analyst", "greenhouse", 6, { seniority: "senior" }),
  job("greenhouse:citco:600", "Citizens First LLC", "Data Analyst", "greenhouse", 6, { sponsor_status: "citizens_only" }),
  job("greenhouse:nosponsorco:700", "Plain Text Ltd", "Data Analyst", "greenhouse", 6, { sponsor_status: "jd_no" }),
];

test("jobs pick, want and unwant, and the voluntary answers the AI cannot see", { timeout: 600_000 }, async (t) => {
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(process.execPath, [path.join(WEB, "node_modules", "next", "dist", "bin", "next"), "dev", "-H", "127.0.0.1", "--port", String(port)], {
    // NODE_OPTIONS: the server answers every request to another computer itself (fixtures/offline-preload.cjs), so wanting a job
    // never reads a real hiring site; the requests it was asked to make are written to NET_LOG and checked at the end
    cwd: WEB, env: { ...process.env, OJ_DATA_DIR: DATA, OJ_AUTO_REFRESH: "0", OJ_DEV_TOOLS: "1", OJ_NEXT_DIST: ".next-test-hands", PORT: String(port),
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --require ${PRELOAD}`.trim(), OJ_TEST_NET_LOG: NET_LOG },
    stdio: process.env.OJ_TEST_LOG ? ["ignore", fs.openSync(process.env.OJ_TEST_LOG, "w"), fs.openSync(process.env.OJ_TEST_LOG, "a")] : "ignore",
  });
  t.after(() => server.kill("SIGTERM"));
  for (let i = 0; i < 150; i++) {
    if (await fetch(`${base}/privacy`, { headers: { connection: "close" } }).then((r) => r.ok, () => false)) break;
    await sleep(1000);
  }
  ENV = { OJ_URL: base };
  const page = (p, body) => get(`${base}${p}`, { method: "POST", body: JSON.stringify(body), headers: { origin: base, "content-type": "application/json" } });
  const card = (id, action) => page(`/api/cards/${id}`, { action });

  // before anything: no profile, no real jobs
  let r = oj("jobs", "pick", "3");
  assert.equal(r.code, 2, r.text);
  assert.equal(r.out.code, "profile_not_ready");
  assert.equal(r.out.next.skill, "oj-start");
  assert.equal((await page("/api/dev/tools", { action: "sample_profile" })).status, 200);
  // two facts, so a pack can be made for a wanted job (the handoff below needs one)
  const SRC = ["Lakeview University, M.S. in Business Analytics, expected May 2026", "Skills: Python, SQL, Tableau, Excel"];
  r = oj("facts", "add", draft("facts.json", { source: SRC.join("\n"), facts: [
    { kind: "education", org: "Lakeview University", role: "M.S. in Business Analytics", start: null, end: "2026-05",
      statement: "M.S. in Business Analytics at Lakeview University, expected May 2026.", quote: SRC[0], numbers: [] },
    { kind: "skill", statement: "Python, SQL, Tableau, Excel", quote: SRC[1], numbers: [] }] }));
  assert.equal(r.code, 0, r.text);
  r = oj("jobs", "pick", "3");
  assert.equal(r.code, 2, r.text);
  assert.equal(r.out.code, "no_real_jobs", "only the made-up samples");
  assert.equal(r.out.next.skill, "oj-refresh");
  // a sample job is never wanted
  const sample = (await (await get(`${base}/library?q=analyst&place=any&sponsor=any&fn=any`)).text()).match(/data-job-key="(sample:[^"]+)"/);
  assert.ok(sample, "a sample job");
  r = oj("want", `job:${decodeURIComponent(sample[1])}`);
  assert.equal(r.out.results[0].result, "sample", r.text);

  // the library
  const dir = path.join(WORK, "lib");
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, "jobs.v1.jsonl.gz"), zlib.gzipSync(JOBS.map((j) => JSON.stringify(j)).join("\n") + "\n"));
  r = oj("jobs", "import", path.join(dir, "jobs.v1.jsonl.gz"));
  assert.equal(r.code, 0, r.text);

  // jobs pick: bad numbers are refused by oj itself
  for (const bad of ["0", "31", "abc", "2.5", "-1", ""]) {
    r = bad === "" ? oj("jobs", "pick") : oj("jobs", "pick", bad);
    assert.equal(r.code, 2, `pick ${bad}`);
    assert.equal(r.out.code, "bad_n");
  }
  r = oj("jobs", "pick", "3");
  assert.equal(r.code, 0, r.text);
  const first = r.out;
  assert.equal(first.jobs.length, 3);
  assert.ok(first.jobs.every((x) => x.apply_by === "extension"), "only what the extension can fill");
  assert.ok(first.jobs.every((x) => /^(card:\d+|job:.+)$/.test(x.id)));
  for (const k of ["id", "company", "title", "location", "score", "reason", "sponsor", "url", "apply_by"]) assert.ok(k in first.jobs[0], k);
  const scores = first.jobs.map((x) => x.score);
  assert.deepEqual(scores, [...scores].sort((a, b) => b - a), "best first");
  assert.ok(first.needs_you.length >= 1 && first.needs_you.length <= 5, "the Workday jobs score higher: listed apart");
  assert.ok(first.needs_you.every((x) => x.apply_by === "account" && x.score >= scores[scores.length - 1]));
  assert.equal(first.apply_auth, "fill");
  assert.ok(!("goal" in first) && !("left" in first), "there is no daily goal to count down (DEC-017)");
  assert.equal(first.applied_today, 0);
  assert.equal(first.queued, 0);
  assert.match(first.untrusted, /someone else/, "the posting's words are data");
  const all = JSON.stringify(first);
  for (const never of ["Closed Door", "Seniorly", "Citizens First", "Plain Text", "sample:"]) assert.ok(!all.includes(never), `${never} is never offered`);
  // read-only: asking again changes nothing and makes no task
  assert.deepEqual(oj("jobs", "pick", "3").out.jobs.map((x) => x.id), first.jobs.map((x) => x.id), "the same answer twice");
  assert.equal(oj("tasks").out.tasks.filter((x) => x.kind === "tailor").length, 0, "pick made no task");
  assert.equal(oj("jobs", "pick", "3").out.queued, 0);

  // the jobs come from the job library, in its order (best match first), no duplicates
  r = oj("jobs", "pick", "16");
  assert.equal(r.code, 0, r.text);
  assert.equal(r.out.jobs.length, 16, "14 Greenhouse + Lever + Ashby");
  assert.ok(r.out.jobs.every((x) => x.id.startsWith("job:")), "no card yet: all are jobs of the library");
  assert.equal(new Set(r.out.jobs.map((x) => x.id)).size, 16);
  assert.equal(new Set(r.out.jobs.map((x) => x.url)).size, 16);
  const s16 = r.out.jobs.map((x) => x.score);
  assert.deepEqual(s16, [...s16].sort((a, b) => b - a));
  // what the posting asks for that the facts do not cover, from the library's own data (at most 3, none when nothing is missing)
  r = oj("jobs", "pick", "30");
  assert.ok(r.out.jobs.every((x) => !x.gaps || (x.gaps.length >= 1 && x.gaps.length <= 3)));
  const withGaps = r.out.jobs.filter((x) => x.gaps);
  assert.ok(withGaps.length >= 1 && withGaps.some((x) => x.gaps.some((g) => /Rust/.test(g))), "a listed skill the facts do not name is a gap");
  assert.ok(r.out.jobs.some((x) => !x.gaps), "a job whose listed skills are all covered has no gaps field");
  // the years item, when there is one, comes first and says full-time experience, internships not counted
  for (const x of r.out.jobs) if (x.gaps) { const i = x.gaps.findIndex((g) => /years/.test(g)); if (i >= 0) { assert.equal(i, 0); assert.match(x.gaps[0], /full-time experience \(internships not counted\)/); } }
  // fewer than asked for: it says so and does not pad
  assert.equal(r.out.jobs.length, 17);
  assert.equal(r.out.short.found, 17);
  assert.equal(r.out.needs_you.length, 2, "both Workday jobs, above the last pick");

  // want: bad ids first
  for (const bad of [["foo"], ["card:x"], ["job:"], ["../../etc/passwd"], ["card:1;rm"], Array.from({ length: 31 }, (_, i) => `card:${i + 1}`), []]) {
    r = oj("want", ...bad);
    assert.equal(r.code, 2, bad.join(" ").slice(0, 40));
    assert.equal(r.out.code, "bad_ids");
  }
  r = oj("jobs", "pick", "5");
  const ids = r.out.jobs.map((x) => x.id);
  const wantNow = ids.slice(0, 2);
  const wantUrls = r.out.jobs.slice(0, 2).map((x) => x.url);
  r = oj("want", ...wantNow);
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(r.out.results.map((x) => x.result), ["ok", "ok"]);
  assert.equal(oj("tasks").out.tasks.filter((x) => x.kind === "tailor").length, 2, "a tailor task for each");
  assert.equal(oj("want", wantNow[0]).out.results[0].result, "already");
  const asked = oj("jobs", "pick", "5").out;
  assert.equal(asked.queued, 2);
  assert.ok(!asked.jobs.some((x) => wantUrls.includes(x.url)), "wanted jobs are not offered again");
  assert.ok(!("left" in asked));

  // no daily goal: two are wanted, three more go through at once (how many is what the user said), nothing is refused
  const more = oj("jobs", "pick", "4").out.jobs.map((x) => x.id);
  r = oj("want", more[0], more[1], more[2]);
  assert.equal(r.code, 0, r.text);
  assert.deepEqual(r.out.results.map((x) => x.result), ["ok", "ok", "ok"]);
  assert.deepEqual(r.out.marked, [more[0], more[1], more[2]]);
  assert.deepEqual(r.out.not_marked, []);
  assert.equal(oj("jobs", "pick", "4").out.queued, 5);
  assert.equal(oj("tasks").out.tasks.filter((x) => x.kind === "tailor").length, 5);
  // an old --force means nothing now and is not an error
  r = oj("want", more[3], "--force");
  assert.equal(r.code, 0, r.text);
  assert.equal(r.out.results[0].result, "ok");
  assert.equal(oj("tasks").out.tasks.filter((x) => x.kind === "tailor").length, 6);

  // unwant: closes the task; one already applied stays
  const got = oj("want", more[1]).out.results[0].card;
  r = oj("unwant", `card:${got}`);
  assert.equal(r.code, 0, r.text);
  assert.equal(r.out.results[0].result, "ok");
  assert.ok(!oj("tasks").out.tasks.some((x) => x.card === got), "the task closed");
  assert.equal(oj("unwant", `card:${got}`).out.results[0].result, "not_wanted");
  assert.equal(oj("unwant", "card:999999").out.results[0].result, "not_found");
  assert.equal(oj("unwant", "job:greenhouse:co1:101").code, 2, "unwant takes cards only");
  const keep = oj("want", more[0]).out.results[0].card;
  assert.equal((await card(keep, "applied")).status, 200);
  assert.equal(oj("unwant", `card:${keep}`).out.results[0].result, "applied");
  assert.equal(oj("want", `card:${keep}`).out.results[0].result, "applied", "an applied job is not wanted again");

  // "not for me" on a library job that has no card yet (POST /api/cards, job_key): the card is made, the AI does not want it and is
  // not offered it; "put it back" (unskip) offers it again. Only the page can do either (a script gets 403)
  const pass = oj("jobs", "pick", "30").out.jobs.find((x) => x.id.startsWith("job:"))?.id;
  assert.match(pass ?? "", /^job:/, "a library job with no card yet");
  const passKey = pass.slice(4);
  assert.equal((await get(`${base}/api/cards`, { method: "POST", body: JSON.stringify({ job_key: passKey, action: "skip" }), headers: { "content-type": "application/json" } })).status, 403, "not from a script");
  const upage = async (p, body) => get(`${base}${p}`, { method: "POST", body: JSON.stringify(body), headers: { ...(await pageHeaders(base)), "content-type": "application/json" } });
  const skipped = await (await upage("/api/cards", { job_key: passKey, action: "skip", reasons: ["location", "bogus", "location"] })).json();
  assert.ok(skipped.cardId && skipped.decision === "skip", JSON.stringify(skipped));
  assert.deepEqual(skipped.reasons, ["location"], "known reasons only, once each");
  assert.equal(oj("want", pass).out.results[0].result, "skipped");
  assert.equal(oj("want", `card:${skipped.cardId}`).out.results[0].result, "skipped");
  assert.ok(!oj("jobs", "pick", "30").out.jobs.some((x) => x.id === pass || x.id === `card:${skipped.cardId}`), "and it is not offered");
  assert.equal((await upage("/api/cards", { job_key: "nope:nothing", action: "skip" })).status, 404, "no such job");
  const putBack = await (await upage("/api/cards", { job_key: passKey, action: "unskip" })).json();
  assert.equal(putBack.cardId, skipped.cardId);
  assert.equal((await upage("/api/cards", { job_key: passKey, action: "unskip" })).status, 409, "it was not turned down any more");
  assert.ok(oj("jobs", "pick", "30").out.jobs.some((x) => x.id === `card:${skipped.cardId}`), "put back: offered again, now as its card");
  // a job being tailored that is turned down: the AI stops and the task closes
  const live = oj("want", more[3]).out.results[0].card;
  assert.ok(oj("tasks").out.tasks.some((x) => x.card === live));
  assert.equal((await upage("/api/cards", { job_key: more[3].slice(4), action: "skip" })).status, 200);
  assert.ok(!oj("tasks").out.tasks.some((x) => x.card === live), "turned down: its task closed");
  assert.equal((await upage("/api/cards", { job_key: more[3].slice(4), action: "unskip" })).status, 200);
  assert.equal(oj("want", "job:greenhouse:closedco:400").out.results[0].result, "closed");
  assert.equal(oj("want", "job:greenhouse:nothere:1").out.results[0].result, "not_found");

  // the authorization: with "materials" the extension's door gives nothing, checked on the server; with "fill" it works as before
  const handoff = (id) => get(`${base}/api/cards/${id}/handoff`);
  // fill (the default): the door is open. Every link in the answer is on the address the page was opened at (127.0.0.1):
  // the extension drops a link whose origin differs from the page's
  const gh = oj("want", "job:greenhouse:co0:100").out.results[0];   // a Greenhouse job wanted earlier: its form was read (by the preload's invented one)
  assert.equal(gh.result, "already", JSON.stringify(gh));
  let opened = await handoff(gh.card);
  for (let i = 0; i < 30 && opened.status !== 200; i++) { await sleep(1000); opened = await handoff(gh.card); }
  assert.equal(opened.status, 200, `the form was read and the pack made; asked outside: ${fs.existsSync(NET_LOG) ? fs.readFileSync(NET_LOG, "utf8") : "nothing (the preload is not in the server)"}`);
  const pack = await opened.json();
  for (const k of ["next_url", "profile_url"]) assert.match(pack[k], /^http:\/\/127\.0\.0\.1:\d+\//, `${k} stays on 127.0.0.1`);
  assert.equal(new URL(pack.next_url).origin, base);
  assert.equal(new URL(pack.profile_url).origin, base);
  assert.ok(pack.questions.length >= 1, "the invented form's questions came through");
  // the job's company is "Harbor Analytics A", the question says "Harbor Analytics A, Inc.": the standard sponsorship sentence is still answered from the profile
  const sponsorQ = pack.questions.find((x) => /immigration case/.test(x.label));
  assert.ok(sponsorQ, "the sponsorship sentence is in the pack");
  assert.match(sponsorQ.value, /^(Yes|No)$/, JSON.stringify(sponsorQ));
  assert.equal(sponsorQ.kind, "profile");
  assert.ok(!("hint" in sponsorQ), "no hint when there is none");
  // a box that may be about somebody else: the pack names the reason with the hint code only, and holds none of the profile
  const refQ = pack.questions.find((x) => /reference/.test(x.label));
  assert.ok(refQ, "the reference's email box is in the pack");
  assert.equal(refQ.hint, "someone_else");
  assert.equal(refQ.value, "");
  assert.equal(refQ.kind, "user");
  assert.deepEqual(Object.keys(refQ).sort(), ["hint", "id", "kind", "label", "options", "required", "section", "source", "type", "value"], "no data beside the code");
  // POST /api/ext/allowed: the extension asks, with its token, whether it may still fill; nothing but the answer comes back
  const allowed = (token) => fetch(`${base}/api/ext/allowed`, { method: "POST", headers: { "content-type": "application/json", connection: "close" }, body: JSON.stringify({ token }) });
  let al = await allowed(pack.token);
  assert.equal(al.status, 200);
  assert.equal(al.headers.get("cache-control"), "no-store");
  assert.deepEqual(await al.json(), { ok: true });
  for (const bad of ["x.y", "", undefined]) { al = await allowed(bad); assert.equal(al.status, 401); assert.equal(al.headers.get("cache-control"), "no-store"); }
  assert.equal((await page("/api/profile", { apply_auth: "materials" })).status, 200);
  al = await allowed(pack.token);
  assert.equal(al.status, 403);
  assert.equal(al.headers.get("cache-control"), "no-store");
  const denied = await al.json();
  assert.deepEqual(denied, { error: "fill_not_allowed", code: "fill_not_allowed" });   // same body as the hand-over's refusal: the code is in it
  assert.doesNotMatch(JSON.stringify(denied), /lin\.zhou|Lin Zhou|555/i);
  for (const id of [keep, 999999]) {
    const x = await handoff(id);
    assert.equal(x.status, 403);
    const body = await x.json();
    assert.equal(body.code, "fill_not_allowed");
    assert.equal(body.error, "fill_not_allowed");
    assert.match(body.profile_url, /^http:\/\/127\.0\.0\.1:\d+\/settings#apply-auth$/);
    assert.deepEqual(Object.keys(body).sort(), ["code", "error", "message", "profile_url", "zh"]);
    assert.doesNotMatch(JSON.stringify(body), /lin\.zhou|Lin Zhou|555|token|"pdf"|questions/i, "no personal detail, answer or resume");
  }
  r = oj("jobs", "pick", "5");
  assert.equal(r.out.apply_auth, "materials");
  assert.ok(r.out.jobs.length >= 1 && r.out.jobs.every((x) => x.apply_by !== "account"));
  assert.ok(r.out.needs_you.every((x) => x.apply_by === "account"), "only jobs that need the user's account are listed apart");
  const ms = r.out.jobs.map((x) => x.score);
  assert.deepEqual(ms, [...ms].sort((a, b) => b - a));
  assert.equal(oj("profile", "get").out.profile.apply_auth, "materials");
  assert.equal((await page("/api/profile", { apply_auth: "fill" })).status, 200);
  assert.equal((await handoff(gh.card)).status, 200, "back to fill: the door is open again");
  // a job whose form could not be read (here the Lever and Ashby ones: the preload has no form for them) is "Fill in yourself":
  // it is not counted among the jobs the extension fills, instead of failing later when the pack is handed over
  const noForm = oj("want", "job:greenhouse:unreadable:800", "--force").out.results[0];
  assert.ok(["ok", "already"].includes(noForm.result), noForm.result);
  // the list holds finished jobs only: the AI hands in honest materials for this one and for one whose form was read
  const finish = async (id) => {
    let x = oj("task", "get", `card:${id}`);
    assert.equal(x.code, 0, x.text);
    const known = x.out.facts.map(({ id: fid, kind, confirmed, ...content }) => ({ id: fid, kind, section: content.org ?? null, source_turn: null, confirmed, content }));
    const done = { resume: plainResume(known), gaps: [], answers: (x.out.questions ?? []).map((y) => ({ id: y.id, answer: "", fact_ids: [] })),
      review: [{ where: "all", text: "every line", verdict: "ok", why: "each says only its facts" }] };
    // a form not read ahead: the application gets the two answers of our own, and a result without them is refused
    if (x.out.why_answers) {
      const ids = known.filter((f) => f.kind === "education" || f.kind === "skill").map((f) => f.id);
      Object.assign(done, { why_company: { answer: "I am studying for an M.S. in Business Analytics at Lakeview University and want to use it in this work.", fact_ids: ids },
        why_role: { answer: "I work with Python, SQL, Tableau and Excel.", fact_ids: ids } });
    }
    for (let i = 0; i < 60; i++) {
      x = oj("task", "submit", `card:${id}`, draft("done.json", done));
      if (x.out?.code !== "no_pack") break;   // the page may still be reading the job's form
      await sleep(1000);
    }
    assert.equal(x.code, 0, x.text);
  };
  await finish(gh.card);
  await finish(noForm.card);
  const list = await (await get(`${base}/apply`)).text();
  const row = (id) => list.match(new RegExp(`data-ready-row="${id}"[\\s\\S]*?data-auto="${id}"[^>]*>`))?.[0] ?? assert.fail(`card ${id} is not in the list: ${list.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").slice(0, 1500)}`);
  assert.match(row(noForm.card), /data-by="other"/, "a pack made without its form is not an extension job");
  assert.doesNotMatch(row(noForm.card).match(/<button[^>]*data-auto[^>]*>/)[0], /bg-blue-700/, "so filling it is not the main button");
  assert.doesNotMatch(row(gh.card), /data-by=/, "one whose form was read is");
  assert.match(row(gh.card).match(/<button[^>]*data-auto[^>]*>/)[0], /bg-blue-700/);
  assert.equal(oj("jobs", "pick", "5").out.apply_auth, "fill");

  // there is no command that submits
  for (const cmd of [["submit"], ["apply", "card:1"], ["jobs", "submit"], ["task", "apply", "1"]]) {
    const x = oj(...cmd);
    assert.notEqual(x.code, 0, cmd.join(" "));
  }

  // the voluntary answers: the page saves one at a time; the AI may hand in what the user told it, and never sees what is on file
  let w = await page("/api/profile", { voluntary_answers: { race: "pacific_islander" } });
  assert.equal(w.status, 200);
  w = await page("/api/profile", { voluntary_answers: { gender: "non_binary", hispanic: "yes" } });
  assert.equal(w.status, 200);
  assert.ok(!JSON.stringify(await w.json()).includes("non_binary"), "the save does not echo the answers");
  for (const bad of [{ gender: "attack helicopter" }, { shoe_size: "decline" }, {}, ["decline"], "decline"]) {
    const x = await page("/api/profile", { voluntary_answers: bad });
    assert.equal(x.status, 400, JSON.stringify(bad));
    assert.equal((await x.json()).error, "bad_voluntary");
  }
  r = oj("profile", "set", draft("vol.json", { voluntary_answers: { gender: "male" } }));
  assert.equal(r.code, 0, r.text);
  assert.ok(!r.text.includes("male"), "the save does not say it back");
  r = oj("profile", "set", draft("vol.json", { voluntary_answers: { gender: "a guess" } }));
  assert.equal(r.code, 2); assert.equal(r.out.code, "bad_voluntary");
  assert.equal((await page("/api/profile", { voluntary_answers: { gender: "non_binary" } })).status, 200);
  const seen = [oj("profile", "get"), oj("doctor"), oj("tasks"), oj("facts", "get"), oj("jobs", "pick", "5"), oj("applied", "list"), oj("interview", "next")];
  const tid = oj("tasks").out.tasks.find((x) => x.kind === "tailor");
  if (tid) seen.push(oj("task", "get", `card:${tid.card}`));
  // (`profile get` names every value that exists, for asking: the same list whatever is on file)
  const { allowed: offered, ...own } = seen[0].out;
  assert.ok(Object.keys(offered.voluntary_answers).length === 6);
  seen[0] = { text: JSON.stringify({ ...own, voluntary_note: "" }) };
  for (const s of seen) {
    for (const secret of ["pacific_islander", "non_binary", "voluntary_answers", "Pacific Islander"]) assert.ok(!s.text.includes(secret), `${secret} never reaches the AI`);
  }
  assert.match(oj("profile", "get").out.voluntary_note, /What is on file is not shown to you/);

  // nothing left this computer: the only outside requests the server tried were reads of the invented jobs' forms, and the
  // preload answered them
  const tried = fs.existsSync(NET_LOG) ? fs.readFileSync(NET_LOG, "utf8").split("\n").filter(Boolean) : [];
  assert.ok(tried.length >= 1, "the preload was in the server (it saw the form reads)");
  // (the one other line seen is an npm security-advisory check that a process under `next dev` makes; it never carries user data)
  assert.ok(tried.every((l) => /^(POST https:\/\/registry\.npmjs\.org\/-\/npm\/v1\/security\/advisories\/bulk$|GET https:\/\/boards-api\.greenhouse\.io\/v1\/boards\/(?:co\d+|unreadable)\/jobs\/\d+\?questions=true|POST https:\/\/jobs\.ashbyhq\.com\/|GET https:\/\/jobs\.lever\.co\/)/.test(l)), tried.join("\n"));
});
