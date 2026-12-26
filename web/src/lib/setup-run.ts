import "server-only";
import fs from "node:fs";
import path from "node:path";
import { baseWork, factsAdd, factsEdit, interviewSkip, type Out, type Store } from "./agent";
import { askAi, callLimit, chooseTool, detectTools, type FoundTool } from "./ai-cli";
import { latestBase, makeBase } from "./base";
import { json, one, q } from "./db";
import { MOTIVATION } from "./fact-kinds";
import { getFacts, getProfile } from "./feed";
import { withoutPlans } from "./form";
import { guard } from "./guard";
import { chooseDeep, DEEP_MAX, noteTurn, plan, planView, type InterviewState, type PlanView } from "./interview";
import { oldResume, uploadDir } from "./old-resume";
import { setupMarks } from "./setup";
import { setupBusy } from "./setup-busy";
import * as S from "./setup-run-core";
import { extractJson } from "./tailor-run-core";
import type { Fact } from "./types";

// The onboarding page as a complete way in of its own (product owner, 2026-12-25: web page and AI chat are both whole, nobody is sent from one to the other). The page
// asks about the user's experience itself; what needs an AI (reading the resume, writing questions that fit this user, turning answers into facts, the
// base resume) is done in the background by the user's own Claude Code or Codex, like tailoring (lib/tailor-run.ts, lib/ai-cli.ts), with the same guard.
// Without one of them the page asks its plain questions and keeps the answers word for word.
//
// Nothing is queued: what to do next is worked out from what is on file each time (setup-run-core.ts dueJob), one thing after the other for a user. So a
// restart loses nothing, and what the user's AI did in a chat meanwhile is not done again. It starts only from the user's own page (go, say): opening the
// app elsewhere starts nothing. A step that failed is not tried again until the user presses "try again".

const g = globalThis as unknown as { __ojSetupLock?: Map<string, Promise<unknown>> };
const locks = (g.__ojSetupLock ??= new Map());

/** One change of the talk at a time for a user: the page's answers and the background's results land in the same row. */
function locked<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const turn = (locks.get(userId) ?? Promise.resolve()).catch(() => undefined).then(fn);
  locks.set(userId, turn);
  return turn;
}
async function talkOf(userId: string): Promise<S.Talk> {
  return (await one<{ data: S.Talk }>("select data from setup_talk where user_id = $1", [userId]))?.data ?? {};
}
const save = (userId: string, t: S.Talk) => q("insert into setup_talk (user_id, data) values ($1, $2::jsonb) on conflict (user_id) do update set data = excluded.data, updated_at = now()", [userId, json(t)]);
/** Change the talk (read, change, write, with nothing in between). */
const change = (userId: string, fn: (t: S.Talk) => S.Talk | Promise<S.Talk>) => locked(userId, async () => { const t = await fn(await talkOf(userId)); await save(userId, t); return t; });
const keepState = (userId: string, s: InterviewState) =>
  q("update profiles set onboarding = jsonb_set(coalesce(onboarding, '{}'::jsonb), '{interview}', $2::jsonb, true), updated_at = now() where user_id = $1", [userId, json(s)]);

const asFacts = (facts: Fact[]) => facts.map((f) => ({ id: f.id, kind: f.kind, statement: f.content.statement, org: f.content.org ?? null }));
/** Everything a decision here is made from, read at one moment. */
async function now(userId: string) {
  const [p, facts, talk, base] = await Promise.all([getProfile(userId), getFacts(userId), talkOf(userId), latestBase(userId)]);
  const state = (p?.onboarding?.interview ?? {}) as InterviewState, resume = oldResume();
  const tool = chooseTool(detectTools(), p?.onboarding?.ai_tool);
  const text = resume && (resume.text_file || resume.kind === "txt" || resume.kind === "md" || resume.kind === "pasted");
  return { p, facts, talk, state, plan: plan(facts, state), tool, resume, readable: resume && text ? resume.at : null,
    lang: (p?.locale === "en" ? "en" : "zh") as "zh" | "en", base: !!base && ["agent", "ai"].includes(String(base.content.mode)), hasBase: !!base,
    // the ways of work wanted (or the user passed that question by): the questions are written for them
    directions: !!p?.target_roles?.length || setupMarks(p?.onboarding).target_roles === "skip" };
}
type Now = Awaited<ReturnType<typeof now>>;
const due = (n: Now) => S.dueJob(n.plan, n.talk, { facts: n.facts.length, resume: n.readable, directions: n.directions, base: n.base });

// ---------------------------------------------------------------------------------------------------- what the page shows and sends

type About = { org: string; role: string | null; n: number; of: number } | null;
export type TalkView = {
  tool: { id: string; name: string } | null;
  busy: { job: string; at: number; target?: string } | null;
  /** the first thing that did not work and was not tried again: its code */
  failed: { job: string; code: string } | null;
  ask: S.Ask | null; about: About;
  /** the question that was next before an earlier answer brought up another one: whoever has it on the screen answers it first */
  before: { ask: S.Ask; about: About } | null;
  waiting: "read" | "questions" | null;
  /** an answer that is not recorded yet: how many */
  recording: number;
  plan: PlanView; facts: number; base: boolean; contact: S.Contact; unreadable: boolean;
};
const aiFor = (n: Now) => !!n.tool;

export async function talkView(userId: string): Promise<TalkView> {
  const n = await now(userId), busy = setupBusy.get(userId) ?? null, job = due(n);
  const reading = busy?.job === "read" || (!!n.tool && job?.kind === "read");
  const next = S.nextAsk(n.plan, n.talk, n.lang, aiFor(n) && n.directions);
  const ask = !reading && "ask" in next ? next.ask : null, was = ask?.more ? S.nextAsk(n.plan, n.talk, n.lang, aiFor(n) && n.directions, true) : null;
  const bad = Object.entries(n.talk.failed ?? {})[0];
  // "2 of 4": how many are behind the user, as the panel beside it counts them
  const items = n.plan.items.filter((i) => !i.quiet), past = (key: string) => items.filter((i) => i.status === "done" && i.key !== key).length;
  const about = (a: S.Ask | null): About => { const i = a && n.plan.items.find((x) => x.key === a.target); return i ? { org: (n.lang === "zh" && i.own?.org) || i.org, role: (n.lang === "zh" && i.own?.role) || i.role, n: past(i.key) + 1, of: items.length } : null; };
  return { tool: n.tool && { id: n.tool.id, name: n.tool.name }, busy: busy && { job: busy.job, at: busy.since, ...(busy.target ? { target: busy.target } : {}) }, failed: bad ? { job: bad[0], code: bad[1] } : null,
    ask, about: about(ask), before: was && "ask" in was ? { ask: was.ask, about: about(was.ask) } : null,
    waiting: reading ? "read" : "waiting" in next ? next.waiting : null,
    recording: Object.keys(n.talk.said ?? {}).filter((id) => !n.talk.recorded?.includes(id) && !n.talk.said![id].none).length,
    plan: planView(n.plan), facts: n.facts.length, base: n.hasBase, contact: n.talk.contact ?? {}, unreadable: !!n.resume && !n.readable };
}

/** The user answered the question shown (none: "I don't remember / nothing"). The words are kept at once; what they become is worked out in the background. */
export async function say(userId: string, id: string, text: string, none: boolean): Promise<{ ok: true; left_out: boolean } | { error: "gone" | "empty" }> {
  const typed = text.trim().slice(0, 6000);
  if (!none && !typed) return { error: "empty" };
  // the user's own plans about a visa or going home are not kept anywhere: no letter can then say them
  const words = withoutPlans(typed), left_out = words !== typed;
  if (!words) none = true;
  const r = await locked(userId, async () => {
    const n = await now(userId), next = [false, true].map((later) => S.nextAsk(n.plan, n.talk, n.lang, aiFor(n) && n.directions, later)).find((x) => "ask" in x && x.ask.id === id);
    // answered in the chat meanwhile, or in another window: the page shows what is next now
    if (!next || !("ask" in next)) return { error: "gone" as const };
    const a = next.ask, item = n.plan.items.find((i) => i.key === a.target) ?? null;
    let talk: S.Talk = { ...n.talk, said: { ...(n.talk.said ?? {}), [id]: { text: none ? "" : words, at: new Date().toISOString(), ...(none ? { none: true } : {}) } } };
    if (!none && !n.tool) {
      const category = MOTIVATION[n.lang];
      const r = await factsAdd(userId, { source: words, facts: S.verbatimFacts(item, a.target, words, category) });
      if (r.body.ok) talk = recorded(talk, [id]);
    }
    // "I don't remember" twice in a row about one experience: enough of it
    const before = item ? (S.itemAsks(item, n.talk, n.lang, aiFor(n)) ?? []).filter((x) => n.talk.said?.[x.id]) : [];
    const tired = none && !!before.length && !!n.talk.said?.[before[before.length - 1].id]?.none;
    if (!a.more) {
      const after = noteTurn(n.state, n.plan, { id: item ? item.key : a.target, covered: a.points, ...(item && (tired || S.lastOf(item, n.talk, a, n.lang, aiFor(n))) ? { done: true } : {}) });
      if (after) await keepState(userId, after);
    }
    await save(userId, talk);
    return { ok: true as const, left_out };
  });
  if ("ok" in r) go(userId);
  return r;
}
/** What was recorded as facts does not stay here in words: the facts keep the user's own sentence. */
const recorded = (t: S.Talk, ids: string[]): S.Talk => ({ ...t, recorded: [...new Set([...(t.recorded ?? []), ...ids])],
  said: Object.fromEntries(Object.entries(t.said ?? {}).map(([k, v]) => [k, ids.includes(k) ? { ...v, text: "" } : v])) });

/** "Nothing more on this one" (an item's key or a section) or "that is enough" (all): nothing more is asked about it, also not what came up later. */
export async function enough(userId: string, what: string): Promise<Out> {
  const r = await locked(userId, async () => {
    const out = await interviewSkip(userId, { item: what });
    const t = await talkOf(userId), at = new Date().toISOString();
    const drop = Object.values(t.asks ?? {}).flat().filter((a) => a.more && !t.said?.[a.id] && (what === "all" || a.target === what));
    if (drop.length) await save(userId, { ...t, said: { ...(t.said ?? {}), ...Object.fromEntries(drop.map((a) => [a.id, { text: "", at, none: true as const }])) } });
    return out;
  });
  go(userId);
  return r;
}

/** Try again what failed. */
export async function again(userId: string) {
  await change(userId, (t) => ({ ...t, failed: {}, plain_base: false }));
  go(userId);
}
/** An experience typed in by hand: where, what, from when to when, and what was done there. The words are the user's, so they are the source too. */
export async function addOwn(userId: string, b: Record<string, unknown>): Promise<Out> {
  const s = (k: string, n = 200) => (typeof b[k] === "string" ? (b[k] as string).trim().slice(0, n) : "");
  const kind = b.kind === "project" || b.kind === "education" ? b.kind : "experience", org = s("org"), role = s("role"), start = s("start", 7), end = b.present === true ? "present" : s("end", 7), did = withoutPlans(s("did", 3000));
  const line = [role, org, [start, end].filter(Boolean).join(" - ")].filter(Boolean).join(", ");
  const month = (v: string) => (/^\d{4}(-\d{2})?$|^present$/.test(v) ? v : null);
  const r = await factsAdd(userId, { source: did ? `${line}\n${did}` : line, facts: [{ kind, org, role, start: month(start), end: month(end), statement: line, quote: line },
    ...did.split(/\n+/).map((x) => x.replace(/^[-•*·\s]+/, "").trim()).filter(Boolean).slice(0, 12).map((x) => ({ kind: kind === "education" ? "education" : "accomplishment", org, statement: x, quote: x, numbers: x.match(/\d[\d,.]*%?/g) ?? [] }))] });
  if (r.body.ok) go(userId);
  return r;
}

// ---------------------------------------------------------------------------------------------------- the background

/** Do what is due, one thing after the other. Returns at once. */
export function go(userId: string) {
  if (setupBusy.has(userId)) return;
  setupBusy.set(userId, { job: "read", since: Date.now() });   // (taken before the first wait: two calls at once start one)
  void (async () => {
    try {
      for (;;) {
        const n = await now(userId), job = due(n);
        if (!job) return;
        if (!n.tool) {
          // nobody here can read or write: what was told is on file word for word already; the resume is laid out as the facts say it
          if (job.kind === "base" && !n.hasBase) await makeBase(userId).catch(() => null);
          return;
        }
        setupBusy.set(userId, { job: job.kind, ...(job.kind === "digest" ? { target: job.target } : {}), since: Date.now() });
        const code = await runJob(userId, job, n, n.tool);
        if (!code) continue;
        await change(userId, (t) => ({ ...t, failed: { ...(t.failed ?? {}), [S.jobId(job)]: code } }));
        // no resume from the AI: one laid out from the facts as they are, so that nobody ends without one. It is replaced when "try again" works.
        // (the user stopped all AI: nothing is written after that)
        if (code !== "stopped" && n.plan.complete && !n.hasBase) await makeBase(userId).catch(() => null);
        if (STOPS_ALL.includes(code)) return;
      }
    } catch (e) {
      console.error("[open-jobhunt] onboarding: a step could not be done", e instanceof Error ? e.name : "error");
    } finally {
      setupBusy.delete(userId);
    }
  })();
}
/** About the tool, not about the step: the next step would hit the same wall. */
const STOPS_ALL = ["quota", "signed_out", "not_subscription", "api_cap", "no_tool", "stopped", "restart_needed", "lock"];
const WORDS = { zh: { read: "正在读你的简历", questions: "正在想要问你什么", digest: "正在记下你讲的", base: "正在写底稿简历" },
  en: { read: "Reading your resume", questions: "Working out what to ask you", digest: "Writing down what you told", base: "Writing the base resume" } };

class Failed extends Error { constructor(public code: string) { super(code); } }

/** One step, from the guard's begin to its end: one line in the AI log, whatever happens. Null when it worked, else why not. */
async function runJob(userId: string, job: S.Job, n: Now, tool: FoundTool): Promise<string | null> {
  const stop = new AbortController(), asked: string[] = [];
  let detail: string | null = null, end: { status: string; note?: string } = { status: "ok" }, runId: string | null = null, code: string | null = null;
  try {
    const word = WORDS[n.lang][job.kind];
    const b = await guard.begin({ actor: "background_ai", action: "setup", subject: `setup_${job.kind}`, tool: tool.id, kind: "tailor", card: null, step: word, trigger: "button" });
    if (!b.ok) return b.code === "stopped" ? "stopped" : b.code === "restart_needed" ? "restart_needed" : "other";
    runId = b.runId;
    const run = b;
    guard.child(run.runId, { kill: () => { stop.abort(); return true; } }, { group: false });
    let calls = 0;
    const ask = async (system: string, input: string, step: string = job.kind): Promise<string> => {
      if (++calls > 10) throw new Failed("other");
      let used: { model: string | null; tokens: number | null } = { model: null, tokens: null };
      guard.progress(run.runId, word, step);
      asked.push(system, input);
      const a = await askAi({ tool, system, input, signal: stop.signal, limitMs: callLimit(),
        guard: { apiAllowed: await guard.apiAllowed(), child: (p) => guard.child(run.runId, p), billing: (seen) => guard.billingSeen(run.runId, seen), used: (u) => { used = u; } } });
      if (!(await guard.step(run.runId, { step, ...(calls > 1 ? { round: calls } : {}), status: a.ok ? "ok" : a.code, tokens: used.tokens, model: used.model }))) throw new Failed("other");
      if (a.ok) { asked.push(a.text); return a.text; }
      detail = a.said ?? null;
      throw new Failed(a.code);
    };
    /** A write of this run: refused when AI was stopped since it began, logged, and it can be taken back on the AI activity page. */
    const store = async <T>(write: () => Promise<T>, what: "facts" | "base_resume" | null): Promise<T> => {
      const max = async (t: string) => Number((await one<{ m: number }>(`select coalesce(max(id), 0)::int as m from ${t} where user_id = $1`, [userId]))?.m ?? 0);
      const mine = (table: "facts" | "tasks" | "base_resumes") => ({ table, where: "user_id = $1", params: [userId] });
      const watch = what === "facts" ? [mine("facts"), { table: "onboarding_turns" as const, where: "user_id = $1 and id > $2", params: [userId, await max("onboarding_turns")] }]
        : what === "base_resume" ? [mine("base_resumes"), mine("tasks"), mine("facts")] : [];
      const r = await guard.commit(run.runId, run.epoch, write, { watch, ...(what ? { user: userId, label: what } : {}) });
      if (r.ok) return r.value;
      throw new Failed(r.code === "stopped" ? "stopped" : "other");
    };
    if (job.kind === "read") await readResume(userId, n, ask, store);
    else if (job.kind === "questions") await writeQuestions(userId, n, ask, store);
    else if (job.kind === "digest") await record(userId, job.target, n, ask, store);
    else await baseWork(userId, ask, (write) => store(write, "base_resume"));
    console.log(`[open-jobhunt] onboarding: ${job.kind} done, ${calls} calls`);
  } catch (e) {
    code = e instanceof Failed ? e.code : stop.signal.aborted ? "stopped" : e instanceof Error && "code" in e && typeof e.code === "string" && /^[a-z_]{3,20}$/.test(e.code) ? e.code : "other";
    if (!(e instanceof Failed) && e instanceof Error) detail ??= `${e.name}: ${e.message}`;
    end = { status: code === "stopped" ? "stopped" : ["check_failed", "not_subscription", "api_cap"].includes(code) ? "refused" : "error", note: code === "stopped" ? "ended_here" : code };
    console.log(`[open-jobhunt] onboarding: ${job.kind} did not work (${code})`);
  } finally {
    if (runId && !guard.runEnded(runId)) await guard.end(runId, { ...end, ...(end.status === "ok" ? {} : { detail, asked }) });
  }
  return code;
}
type AskFn = (system: string, input: string, step?: string) => Promise<string>;
type StoreFn = <T>(write: () => Promise<T>, what: "facts" | "base_resume" | null) => Promise<T>;

/** Facts from the AI, through the same door and the same checks as `facts add`. One that is refused as a whole goes; the rest stay. there: how many were
 *  not added because they are on file already (a degree). */
async function addFacts(userId: string, source: string, raw: unknown, store: StoreFn): Promise<{ added: number; there: number }> {
  let facts = Array.isArray(raw) ? raw.filter((x) => x && typeof x === "object").slice(0, 200) as Record<string, unknown>[] : [];
  for (let i = 0; i < 3 && facts.length; i++) {
    const r = await store(() => factsAdd(userId, { source, facts }), "facts");
    const there = Array.isArray(r.body.dropped) ? r.body.dropped.filter((x: { code?: string }) => x.code === "same_education").length : 0;
    if (r.body.ok) return { added: Number(r.body.added) || 0, there };
    if (r.body.code !== "bad_facts") return { added: 0, there };
    const bad = new Map((r.body.problems as { index: number; problem: string }[]).map((x) => [x.index, x.problem]));
    // an English rendering that says more than the user did is left out (it is written again when a resume needs it); any other mistake takes the fact out
    facts = facts.flatMap((f, n) => { const why = bad.get(n); if (!why) return [f]; if (!why.startsWith("en says")) return []; const { en: _en, ...rest } = f; void _en; return [rest]; });
  }
  return { added: 0, there: 0 };
}
/** Facts on file put right with what the user just said. How many were refused (a number nobody said, an English that says more): the fact is as it was. */
async function correct(userId: string, source: string, list: ReturnType<typeof S.readCorrects>, store: StoreFn): Promise<number> {
  let no = 0;
  for (const c of list) if (!(await store(() => factsEdit(userId, { source, ...c }), "facts")).body.ok) no++;
  return no;
}

async function readResume(userId: string, n: Now, ask: AskFn, store: StoreFn) {
  const kept = n.resume!, dir = uploadDir();
  const file = [kept.text_file, kept.file].filter((f): f is string => !!f).map((f) => path.join(dir, path.basename(f))).find((f) => /\.(txt|md)$/.test(f) && fs.existsSync(f));
  const text = file ? fs.readFileSync(file, "utf8").slice(0, 60_000).trim() : "";
  if (!text) throw new Failed("unreadable");
  const input = S.readInput(text, asFacts(n.facts));
  let got = extractJson(await ask(S.READ_SYSTEM, input));
  if (!Array.isArray(got?.facts) || !got.facts.length) got = extractJson(await ask(S.READ_SYSTEM, input));
  if (!got) throw new Failed("other");
  // a resume handed in again: what is on file already is not written twice, what it says otherwise now is put right
  const { added } = await addFacts(userId, text, S.notOnFile(got.facts, n.facts.map((f) => ({ kind: f.kind, ...f.content }))), store);
  if (!added && !n.facts.length) throw new Failed("nothing_read");
  await correct(userId, text, S.readCorrects(got, n.facts.map((f) => f.id)), store);
  // (what was read is on file: that is noted whatever happens now)
  await change(userId, (t) => ({ ...t, read_at: kept.at }));
  await store(() => change(userId, (t) => ({ ...t, contact: S.readContact(got.contact, text) })), null);
}

async function writeQuestions(userId: string, n: Now, ask: AskFn, store: StoreFn) {
  const roles = n.p?.target_roles ?? [], asked = n.plan.items.some((i) => i.asked);
  // the first time the two that matter most are chosen; a job that turns up later (told as "newer than the resume") can still join them
  const later = asked || !!n.state.deep?.length, chosen = n.plan.items.filter((i) => i.depth === "deep").map((i) => i.key);
  const newer = later ? n.plan.items.filter((i) => i.depth !== "deep" && i.kind !== "education" && S.needQuestions(n.plan, n.talk).includes(i.key)).map((i) => i.key) : [];
  const input = S.questionsInput(n.plan, n.talk, asFacts(n.facts), { lang: n.lang, roles, seeking: n.p?.seeking, ...(later ? { chosen, newer } : {}) });
  let got = S.readQuestions(extractJson(await ask(S.QUESTIONS_SYSTEM, input)), n.plan, n.talk, later);
  got ??= S.readQuestions(extractJson(await ask(S.QUESTIONS_SYSTEM, input)), n.plan, n.talk, later);
  if (!got) throw new Failed("other");
  await store(() => locked(userId, async () => {
    const m = await now(userId);
    let state = m.state;
    // which two are asked about in depth: only as long as nobody chose and nothing was asked yet
    if (got.deep.length && !state.deep?.length && !m.plan.items.some((i) => i.asked)) state = chooseDeep(state, m.plan, got.deep) ?? state;
    const joins = later && chosen.length < DEEP_MAX ? got.deep.filter((k) => newer.includes(k)).slice(0, DEEP_MAX - chosen.length) : [];
    if (joins.length) state = chooseDeep(state, m.plan, [...chosen, ...joins]) ?? state;
    for (const [key, points] of Object.entries(got.known)) state = { ...state, items: { ...(state.items ?? {}), [key]: { ...(state.items?.[key] ?? {}), covered: [...new Set([...(state.items?.[key]?.covered ?? []), ...points])] } } };
    if (state !== m.state) await keepState(userId, state);
    // an experience it wrote nothing for gets the plain questions, instead of being asked for again and again
    const rest = Object.fromEntries(S.needQuestions(m.plan, { ...m.talk, asks: { ...(m.talk.asks ?? {}), ...got.asks } }).flatMap((k) => {
      const i = plan(m.facts, state).items.find((x) => x.key === k);
      return i ? [[k, S.plainAsks(i, m.lang)]] : [];
    }));
    const more = Object.values(m.talk.asks ?? {}).flat().filter((a) => a.more);   // a further question already there stays
    const asks: Record<string, S.Ask[]> = { ...(m.talk.asks ?? {}), ...rest, ...got.asks };
    for (const a of more) if (!asks[a.target]?.some((x) => x.id === a.id)) asks[a.target] = [...(asks[a.target] ?? []), a];
    await save(userId, { ...m.talk, asks });
  }), null);
}

async function record(userId: string, target: string, n: Now, ask: AskFn, store: StoreFn) {
  const o = S.digestInput(n.plan, n.talk, target, asFacts(n.facts), { lang: n.lang, category: MOTIVATION[n.lang] });
  let got = extractJson(await ask(S.DIGEST_SYSTEM, o.input));
  if (!got) got = extractJson(await ask(S.DIGEST_SYSTEM, o.input));
  // twice something that cannot be read: the user's words are kept as they are, and the setting-up goes on
  if (!got) { await keepWords(userId, target, o.source, n, store); await change(userId, (t) => recorded(t, o.ids)); return; }
  const { added, there } = await addFacts(userId, o.source, got.facts, store);
  const refused = await correct(userId, o.source, S.readCorrects(got, o.shown), store);
  // none of what it wrote could be kept (words that are not the user's, say): the answer goes on file as it was said, it is not lost
  if (refused || (!added && !there && Array.isArray(got.facts) && got.facts.length)) await keepWords(userId, target, o.source, n, store);
  const more = o.mayAsk ? S.readMore(got, target) : null;
  await change(userId, (t) => recorded(t, o.ids));   // (its facts are on file: that is noted whatever happens now)
  if (more) await store(() => change(userId, (t) => ({ ...t, asks: { ...(t.asks ?? {}), [target]: [...(t.asks?.[target] ?? []), more] } })), null);
}
/** An answer as facts word for word. */
const keepWords = (userId: string, target: string, words: string, n: Now, store: StoreFn) => {
  const category = MOTIVATION[n.lang];
  return addFacts(userId, words, S.verbatimFacts(n.plan.items.find((i) => i.key === target) ?? null, target, words, category), store);
};
export type { Store };
