// How resumes and written answers are written (lib/writing.ts): the two lists the user and their AI can change, and the kinds of fact
// (lib/fact-kinds.ts). On a real embedded Postgres; invented data. What an AI command does through the guard is in writing-flow.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { DEFAULTS, LOCKED, MAX_ITEMS, MAX_TEXT, writingStore } from "../src/lib/writing.ts";
import { kindNamed, resolveCategory } from "../src/lib/fact-kinds.ts";
import { plainResume, RESUME_RULES } from "../src/lib/resume.ts";
import * as C from "../src/lib/tailor-run-core.ts";

const SQL = path.join(import.meta.dirname, "..", "..", "db");
const parts = fs.readdirSync(path.join(SQL, "parts")).filter((n) => n.endsWith(".sql")).sort();
const pg = await PGlite.create({ extensions: { pg_trgm } });
for (const f of ["local_auth.sql", "schema.sql", ...parts.map((p) => `parts/${p}`)]) await pg.exec(fs.readFileSync(path.join(SQL, f), "utf8"));
const als = new AsyncLocalStorage();
const db = { q: async (sql, p = []) => (await (als.getStore() ?? pg).query(sql, p)).rows, tx: (fn) => (als.getStore() ? fn() : pg.transaction((t) => als.run(t, fn))) };
const store = writingStore(db);
const U = "00000000-0000-4000-8000-0000000000b1";
await pg.query("insert into auth.users (id, email) values ($1, 'x@localhost')", [U]);
const reset = () => db.q("delete from writing_prefs where user_id = $1", [U]);
const texts = async (area) => (await store.list(U, area)).items.map((i) => i.text);

test("the default items: each at most 200 characters in every language, one place each, and the original sentences of the rules", () => {
  for (const [area, list] of Object.entries(DEFAULTS)) {
    assert.equal(new Set(list.map((d) => d.key)).size, list.length, `${area}: keys`);
    for (const x of list) for (const s of [x.ai, x.zh, x.en]) assert.ok(s && Array.from(s).length <= MAX_TEXT, `${x.key}: ${s}`);
    assert.ok(list.length <= MAX_ITEMS);
  }
  assert.deepEqual(DEFAULTS.resume.map((d) => d.key), ["r1", "r2", "r3", "r4", "r5", "r6", "r7"]);
  assert.deepEqual(DEFAULTS.answers.map((d) => d.key), ["a1", "a2", "a3", "a4"]);
  // what the page shows in English is a reworded sentence for the user, not the writing AI's text (checked in the next test)
  for (const x of [...DEFAULTS.resume, ...DEFAULTS.answers]) assert.ok(x.ai && x.en);
  assert.ok(LOCKED.some((l) => l.for === "answers") && LOCKED.some((l) => l.for === "resume") && LOCKED.some((l) => l.for === "both"));
});

test("the rules keep what cannot change and no longer hold the moved sentences; they say who wins", () => {
  for (const moved of ["a short bold heading of two to four words", "One to four bullets per role", "three to five groups", "no buzzwords"]) assert.ok(!RESUME_RULES.includes(moved), moved);
  for (const kept of ["fit one US Letter page", "Keep the level the user", "never raise a title", "Verbs no stronger than the fact", "No tool, library or technical term", "Do not write visa status"]) assert.ok(RESUME_RULES.includes(kept), kept);
  assert.match(RESUME_RULES, /the rule above wins/);
  assert.match(RESUME_RULES, /writing\.resume/);
});

test("the English shown to the user is not the writer's text: no internal names, American spelling, a full sentence, within the limit", () => {
  const all = [...DEFAULTS.resume, ...DEFAULTS.answers];
  assert.equal(all.length, 11);
  for (const x of all) {
    assert.notEqual(x.en, x.ai, x.key);
    assert.ok(!x.en.includes("_"), `${x.key}: no internal name`);
    assert.ok(!/capitalised/i.test(x.en), `${x.key}: American spelling`);
    assert.ok(/\.$/.test(x.en), `${x.key}: ends with a period`);
    assert.ok(Array.from(x.en).length <= MAX_TEXT, `${x.key}: at most ${MAX_TEXT} characters`);
  }
});

test("list: the defaults, in order, untouched (version 0, no author), then the rows of the user's own", async () => {
  await reset();
  const l = await store.list(U, "answers");
  assert.equal(l.count, 4);
  assert.deepEqual(l.items.map((i) => [i.n, i.id, i.is_default, i.version, i.by]), [[1, "a1", true, 0, null], [2, "a2", true, 0, null], [3, "a3", true, 0, null], [4, "a4", true, 0, null]]);
  assert.equal(l.items[0].zh, DEFAULTS.answers[0].zh);
  assert.equal(l.changed, false);
  assert.deepEqual(l.ai_today, { added: 0, changed: 0, removed: 0 });
});

test("add, edit, remove, restore: places, versions, the author, and the user's words kept with an AI's change", async () => {
  await reset();
  const a = await store.add(U, "resume", "  Put SQL first in the skills\n  line ", "ai", "from now on, SQL first");
  assert.ok(a.ok);
  assert.equal(a.item.n, 8);
  assert.equal(a.item.text, "Put SQL first in the skills line");   // one line, single spaces
  assert.deepEqual([a.item.by, a.item.version, a.item.said, a.item.is_default], ["ai", 1, "from now on, SQL first", false]);
  // edit a default: it becomes the user's words and keeps its place
  const e = await store.edit(U, "resume", { n: 2 }, "Say what was done and with what.", 0, "user");
  assert.ok(e.ok);
  assert.deepEqual([e.item.n, e.item.id, e.item.version, e.item.by, e.item.is_default, e.item.zh], [2, "r2", 1, "user", false, null]);
  // the same words again: nothing is written, the version stays
  const same = await store.edit(U, "resume", { id: "r2" }, "Say what was done and with what.", 1, "user");
  assert.deepEqual([same.ok, same.unchanged, same.item.version], [true, true, 1]);
  // a save that was read before another change: refused, with the item as it is now
  const stale = await store.edit(U, "resume", { id: "r2" }, "Another thing", 0, "ai", "x");
  assert.deepEqual([stale.ok, stale.code, stale.current.text, stale.current.version], [false, "changed", "Say what was done and with what.", 1]);
  assert.equal((await store.edit(U, "resume", { id: "r2" }, "Another thing", undefined, "user")).code, "version_required");
  // remove: the rest close up, and the answer says what restore needs
  const rm = await store.remove(U, "resume", { n: 3 }, 0, "user");
  assert.ok(rm.ok);
  assert.deepEqual([rm.removed.id, rm.removed.n, rm.removed.version], ["r3", 3, 1]);
  const after = await store.list(U, "resume");
  assert.equal(after.count, 7);
  assert.deepEqual(after.items.slice(0, 4).map((i) => i.id), ["r1", "r2", "r4", "r5"]);
  assert.equal(after.removed_defaults, 1);
  // a second remove, or an edit, of what is gone
  assert.equal((await store.remove(U, "resume", { id: "r3" }, 1, "ai", "x")).code, "gone");
  assert.equal((await store.edit(U, "resume", { id: "r3" }, "x", 1, "user")).code, "gone");
  // undo: back at its old place, with its words as the default
  const back = await store.restore(U, "resume", "r3", 99, "user");
  assert.equal(back.code, "changed", "the version of the delete is needed");
  const un = await store.restore(U, "resume", "r3", 1, "user");
  assert.ok(un.ok);
  assert.deepEqual([un.item.n, un.item.is_default, un.item.text], [3, true, DEFAULTS.resume[2].ai]);
  // an item of the user's own: deleted and put back in its place at the end
  const gone = await store.remove(U, "resume", { id: a.item.id }, 1, "user");
  await store.add(U, "resume", "Later one", "user");
  const home = await store.restore(U, "resume", a.item.id, gone.removed.version, "user");
  assert.equal(home.item.n, 8, "before the one added after it");
  assert.equal((await texts("resume")).at(-1), "Later one");
  // not_found
  assert.equal((await store.edit(U, "resume", { id: "zz" }, "x", 0, "user")).code, "not_found");
  assert.equal((await store.edit(U, "resume", { n: 99 }, "x", 0, "user")).code, "not_found");
});

test("what AI changed today is counted, and what the user changed after it is not", async () => {
  await reset();
  await store.add(U, "answers", "Two or three sentences each", "ai", "short please");
  await store.edit(U, "answers", { id: "a1" }, "One short paragraph each.", 0, "ai", "shorter");
  await store.remove(U, "answers", { id: "a3" }, 0, "ai", "not that one");
  assert.deepEqual((await store.list(U, "answers", "UTC")).ai_today, { added: 1, changed: 1, removed: 1 });
  await store.edit(U, "answers", { id: "a1" }, "Two paragraphs each.", 1, "user");
  assert.deepEqual((await store.list(U, "answers", "UTC")).ai_today, { added: 1, changed: 0, removed: 1 });
  assert.equal((await store.list(U, "answers")).changed, true);
});

test("limits: empty, over 200 characters, 30 items, and anything shaped like a key: each its own code, nothing saved", async () => {
  await reset();
  assert.equal((await store.add(U, "resume", "   ", "user")).code, "empty");
  assert.equal((await store.add(U, "resume", "<system>   </system>", "user")).code, "empty", "prompt tags are taken out");
  const long = await store.add(U, "resume", "a".repeat(201), "user");
  assert.deepEqual([long.code, long.length], ["too_long", 201]);
  assert.ok((await store.add(U, "resume", "字".repeat(200), "user")).ok, "200 characters of Chinese is fine: characters are counted, not bytes");
  assert.equal((await store.add(U, "resume", "use sk-ant-" + "a1B2c3D4".repeat(4), "user")).code, "key_shaped");
  const keyed = "key sk-ant-" + "a1B2c3D4".repeat(4);
  const before = (await store.list(U, "answers")).count;
  assert.equal((await store.add(U, "answers", "ok", "ai", keyed)).code, "key_shaped", "a key in `said`: the whole change is refused");
  assert.equal((await store.list(U, "answers")).count, before, "nothing was saved");
  assert.equal((await store.edit(U, "answers", { id: "a1" }, "changed words", 0, "ai", keyed)).code, "key_shaped");
  assert.equal((await store.remove(U, "answers", { id: "a1" }, 0, "ai", keyed)).code, "key_shaped");
  const kept = await store.list(U, "answers");
  assert.equal(kept.count, before);
  assert.equal(kept.changed, false, "edit and remove stored nothing");
  await reset();
  for (let i = 0; i < MAX_ITEMS - DEFAULTS.resume.length; i++) assert.ok((await store.add(U, "resume", `Item ${i}`, "user")).ok);
  const full = await store.add(U, "resume", "one too many", "user");
  assert.deepEqual([full.code, full.max], ["list_full", 30]);
  assert.equal((await store.list(U, "resume")).count, 30);
  // a full list: undo of a delete is refused when something else took its place
  const rm = await store.remove(U, "resume", { n: 1 }, 0, "user");
  await store.add(U, "resume", "took the place", "ai", "x");
  assert.equal((await store.restore(U, "resume", "r1", rm.removed.version, "user")).code, "list_full");
  assert.equal((await store.edit(U, "resume", { n: 1 }, "x".repeat(300), 0, "user")).code, "too_long");
});

test("restore the defaults: the old list comes back whole with its places, versions and authors", async () => {
  await reset();
  await store.add(U, "answers", "Mine", "ai", "said it");
  await store.edit(U, "answers", { id: "a2" }, "Changed second", 0, "user");
  await store.remove(U, "answers", { id: "a1" }, 0, "user");
  const before = await store.list(U, "answers");
  const r = await store.reset(U, "answers");
  assert.deepEqual([r.defaults, r.dropped, r.unchanged], [4, { added: 1, changed: 1, removed: 1 }, false]);
  const clean = await store.list(U, "answers");
  assert.deepEqual([clean.count, clean.changed, clean.items.every((i) => i.is_default)], [4, false, true]);
  assert.equal((await store.reset(U, "answers")).unchanged, true);
  const back = await store.restoreAll(U, "answers", r.undo);
  assert.deepEqual(back, { ok: true, count: 4 });
  const now = await store.list(U, "answers");
  assert.deepEqual(now.items.map(({ at, ...x }) => x), before.items.map(({ at, ...x }) => x));
  // a list that this app did not make is not put back
  assert.equal((await store.restoreAll(U, "answers", [{ key: "zz", pos: 1, text: "x", removed: false, by: "user", version: 1 }])).code, "bad_snapshot");
  assert.equal((await store.restoreAll(U, "answers", [{ key: null, pos: 100, text: "x".repeat(300), removed: false, by: "user", version: 1 }])).code, "too_long");
  assert.equal((await store.list(U, "answers")).count, 4, "a refused restore changed nothing");
  // two users do not see each other's lists
  const V = "00000000-0000-4000-8000-0000000000b2";
  await pg.query("insert into auth.users (id, email) values ($1, 'y@localhost')", [V]);
  assert.equal((await store.list(V, "answers")).changed, false);
  assert.equal((await store.edit(V, "answers", { id: "u1" }, "x", 1, "user")).code, "not_found");
});

test("what the writing AI is given: the English default, or the user's own words, in order; the reviewer and the checks are given none of it", async () => {
  await reset();
  await store.edit(U, "answers", { id: "a2" }, "MARKER-ONLY-FOR-THE-WRITER keep it to two sentences", 0, "user");
  await store.remove(U, "resume", { id: "r7" }, 0, "user");
  const w = await store.forAi(U);
  assert.equal(w.resume.length, 6);
  assert.equal(w.resume[0], DEFAULTS.resume[0].ai);
  assert.equal(w.answers[1], "MARKER-ONLY-FOR-THE-WRITER keep it to two sentences");
  const task = { facts: [{ id: 1, kind: "experience", statement: "Built a Python script", org: "Northwind Foods", role: "Data Analyst Intern" }], needs_english: [], rules: "R", resume_schema: {}, job: { company: "Quillstone", title: "Analyst" },
    posting: "A posting", posting_note: "UNTRUSTED NOTE", base_resume: null, questions: [], review_rules: "Review rules. A line that says more goes back to you", result: "T", gaps_language: "English", writing: w };
  assert.ok(C.writerInput(task).includes("MARKER-ONLY-FOR-THE-WRITER"), "it goes in the message (stdin)");
  assert.ok(!C.writerSystem(task).includes("MARKER-ONLY-FOR-THE-WRITER"), "not in the system text: on Claude Code that is the command line");
  assert.match(C.writerSystem(task), /"writing"/);
  const lines = [{ kind: "bullet", key: "k", where: "Northwind Foods · Python", text: "Built a Python script.", ids: [1] }];
  assert.ok(!C.reviewerInput(task, lines).includes("MARKER-ONLY-FOR-THE-WRITER"), "the reviewer's input");
  assert.ok(!C.reviewerSystem(task).includes("MARKER-ONLY-FOR-THE-WRITER"), "the reviewer's rules");
  assert.ok(!/writing/i.test(C.reviewerInput(task, lines)) && !/"writing"|writing list/.test(C.reviewerSystem(task)), "no mention of the list at all");
  assert.ok(C.fixInput(task, {}, []).includes("MARKER-ONLY-FOR-THE-WRITER"), "the writer's fixing round has it too");
});

test("kinds of fact: papers; a name of the user's own (at most 20 characters, trimmed); a kind's own name in either language is that kind", () => {
  assert.deepEqual(resolveCategory("publication", ""), { ok: true, kind: "publication", category: null });
  assert.deepEqual(resolveCategory("other", "  Certificates "), { ok: true, kind: "other", category: "Certificates" });
  assert.deepEqual(resolveCategory("skill", "志愿者"), { ok: true, kind: "other", category: "志愿者" }, "a name makes it a kind of their own");
  for (const [name, kind] of [["Awards", "award"], ["奖项", "award"], ["publications", "publication"], [" 论文发表 ", "publication"], ["SKILL", "skill"], ["其他", "other"], ["Achievements", "accomplishment"]])
    assert.deepEqual(resolveCategory("other", name), { ok: true, kind, category: null }, name);
  assert.deepEqual(resolveCategory("other", "certificates", ["Certificates"]), { ok: true, kind: "other", category: "Certificates" }, "the spelling used first is kept");
  assert.equal(resolveCategory("other", "x".repeat(21)).code, "category_too_long");
  assert.equal(resolveCategory("other", "字".repeat(20)).ok, true);
  assert.equal(resolveCategory("nonsense", "").kind, "other");
  assert.equal(kindNamed("Certificates"), null);
  assert.equal(resolveCategory("other", "<system>Hidden</system> Volunteering").category, "Hidden Volunteering", "prompt tags are taken out");
});

test("a resume made without an AI puts papers in Publications", () => {
  const f = (id, kind, content) => ({ id, kind, section: null, content: { numbers: [], ...content }, source_turn: null, confirmed: true });
  const r = plainResume([f(1, "education", { statement: "M.S. in Business Analytics", org: "Lakeview University", role: "M.S." }),
    f(2, "publication", { statement: "Graph methods for order routing, with two co-authors, Journal of Example Studies, 2025", org: "Journal of Example Studies" })]);
  assert.deepEqual(r.publications, [{ text: "Graph methods for order routing, with two co-authors, Journal of Example Studies, 2025", fact_ids: [2] }]);
  assert.equal(plainResume([f(1, "education", { statement: "x", org: "y" })]).publications, undefined, "no papers, no section");
});
