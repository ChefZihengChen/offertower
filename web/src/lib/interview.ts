// The deep part of onboarding: the user's experiences, one at a time, until there is enough to write from. Pure (no database, no "server-only"):
// the user's AI in a chat (lib/agent.ts, `interview next | note | skip`), the web page's own questions (lib/setup-run.ts) and the onboarding page read
// the same plan, so a user may begin in one place and go on in the other, and nothing is asked twice. scripts/interview.test.mjs tests it.
//
// Why it is shaped like this (product owner, 2026-12-25): a resume line needs what the person did, how, and what came of it, and one answer almost never holds all
// three. But twelve questions on every experience is an interrogation. So the questions go where the resume needs them: the two experiences that
// matter most for what the user is looking for are asked about in depth, every other one gets a question or two, and "I don't remember" or "that's
// enough" always ends it. What is asked last is what no resume holds: what they can use but never listed, and why they want this kind of work (a
// letter may not make up a reason, so without one it stays flat). The plan is worked out from the saved facts and a small state kept in
// profiles.onboarding.interview. The progress the user sees is this plan, not an AI's word.

export type ItemKind = "experience" | "project" | "education";
// context, scope, people, recognition, basics, honors, thesis: points of the longer checklist before 12-25; a state saved then may still name them
export const DIMS = ["actions", "results", "tools", "more", "challenge", "coursework", "context", "scope", "people", "recognition", "basics", "honors", "thesis"] as const;
export type Dim = (typeof DIMS)[number];
export type Depth = "deep" | "light";

/** How many experiences or projects are asked about in depth; one more when something newer than the resume comes up. */
export const DEEP = 2, DEEP_MAX = 3;
/** What is asked about one item, in asking order. */
const DEEP_LIST: Dim[] = ["actions", "results", "tools", "more", "challenge"];
export const checklist = (kind: ItemKind, depth: Depth): Dim[] => (kind === "education" ? ["coursework"] : depth === "deep" ? DEEP_LIST : ["actions", "results"]);
/** The most questions one item gets, so that no experience turns into an interrogation. */
export const maxQuestions = (kind: ItemKind, depth: Depth) => (kind === "education" ? 1 : depth === "deep" ? 7 : 2);
/** What is asked besides the items. extras (anything newer than the resume, or not on it) comes before them, because it can be the one that matters
 *  most; `education` only when no education fact is on file; `languages` only when none is; motivation at the end. */
export const SECTIONS = ["extras", "education", "skills", "languages", "motivation"] as const;
export type Section = (typeof SECTIONS)[number];
export type Step = "inventory" | "item" | Section | "wrap_up";

export type ItemState = { asked?: number; covered?: Dim[]; done?: boolean; skipped?: boolean };   // skipped: closed because there was nothing more to say
/** profiles.onboarding.interview. Items are kept by key (kind and name), so the state survives a new order. */
export type InterviewState = {
  items?: Record<string, ItemState>;
  inventory?: boolean;                       // the list of experiences has been asked for (or came from a resume)
  sections?: Partial<Record<Section, boolean>>;
  deep?: string[];                           // keys of the items to ask about in depth, when somebody chose them (else the first ones)
  focus?: string | null;                     // key of the item the last question was about
  stopped?: boolean;                         // kept by an older version: the user asked to stop
  turns?: number;
};

type FactLike = { id: number; kind: string; content: { statement?: string; org?: string | null; role?: string | null; start?: string | null; end?: string | null; org_orig?: string | null; role_orig?: string | null } };

export type PlanItem = {
  id: string;                                // e1, p1, d1: only for one request (the order can change)
  key: string;
  kind: ItemKind;
  depth: Depth;
  org: string;
  role: string | null;
  own?: { org?: string; role?: string };      // the user's own wording (a Chinese name), where org and role are the English of a US resume
  start: string | null;
  end: string | null;
  facts: number;                             // facts on file about it
  details: number;                           // of them, accomplishments
  asked: number;
  limit: number;
  covered: Dim[];
  open: Dim[];
  status: "done" | "current" | "todo";
  skipped?: boolean;                         // the user said there is nothing more on it
  quiet?: boolean;                           // done without a question: what is on file is enough for this user
};
export type Plan = {
  items: PlanItem[];
  inventory: boolean;
  sections: Record<Section, boolean>;
  next: Step;
  current: string | null;                    // id of the item to stay on
  complete: boolean;
  stopped: boolean;
  itemOf: Record<number, string>;            // fact id -> item key
};

const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
export const itemKey = (kind: ItemKind, org: string) => `${kind}:${norm(org)}`;
const HEAD: Record<string, ItemKind> = { experience: "experience", project: "project", education: "education" };
// "present" sorts last in time; a date that is missing sorts first
const when = (d?: string | null) => (!d ? "" : /present|now|至今|现在/i.test(d) ? "9999-12" : d);

const month = (d: string | null, now: string) => { const m = /^(\d{4})(?:-(\d{2}))?/.exec(!d || when(d) === "9999-12" ? now : d); return m ? Number(m[1]) * 12 + Number(m[2] ?? 1) : NaN; };
/** Out of school with two years of work or more behind them: their resume is made of jobs, so a school and a class project are not worth a question. */
const seasoned = (d: { kind: ItemKind; start: string | null; end: string | null }[], now: string) => {
  const jobs = d.filter((x) => x.kind === "experience" && x.start), schools = d.filter((x) => x.kind === "education");
  return jobs.length > 1 && schools.length > 0 && schools.every((x) => !!x.end && when(x.end) < now) && jobs.reduce((n, x) => n + Math.max(0, month(x.end, now) - month(x.start, now)), 0) >= 24;
};

/** The interview plan: the user's experiences, projects and schools as items, most recent first, each with what is
 *  still open, then the sections. */
export function plan(facts: FactLike[], state: InterviewState = {}, now = new Date().toISOString().slice(0, 7)): Plan {
  type Draft = { key: string; kind: ItemKind; org: string; role: string | null; ownOrg?: string; ownRole?: string; start: string | null; end: string | null; facts: number; details: number; n: number; headWhen: string };
  const byKey = new Map<string, Draft>();
  const itemOf: Record<number, string> = {};
  let n = 0;
  const named = facts.filter((f) => (f.content.org ?? "").trim() && norm(f.content.org!));
  for (const f of named) {
    const kind = HEAD[f.kind];
    if (!kind) continue;
    const org = f.content.org!.trim(), key = itemKey(kind, org);
    const c = f.content, w = when(c.end) || when(c.start);
    let d = byKey.get(key);
    if (!d) byKey.set(key, d = { key, kind, org, role: null, start: null, end: null, facts: 0, details: 0, n: n++, headWhen: "" });
    // two roles at one employer are one item: the latest title, the whole span
    if (!d.role || w >= d.headWhen) { d.role = c.role?.trim() || d.role; d.ownRole = (c.role?.trim() ? c.role_orig?.trim() : d.ownRole) || undefined; d.headWhen = w; }
    d.ownOrg ??= c.org_orig?.trim() || undefined;
    if (c.start && (!d.start || when(c.start) < when(d.start))) d.start = c.start;
    if (c.end && (!d.end || when(c.end) > when(d.end))) d.end = c.end;
    d.facts++;
    itemOf[f.id] = key;
  }
  // what was done somewhere belongs to that place; an accomplishment at a place with no line of its own makes one
  for (const f of named) {
    if (f.kind !== "accomplishment") continue;
    const org = f.content.org!.trim();
    let d = (["experience", "project", "education"] as ItemKind[]).map((k) => byKey.get(itemKey(k, org))).find(Boolean);
    if (!d) byKey.set(itemKey("experience", org), d = { key: itemKey("experience", org), kind: "experience", org, role: null, start: f.content.start ?? null, end: f.content.end ?? null, facts: 0, details: 0, n: n++, headWhen: "" });
    d.facts++;
    d.details++;
    itemOf[f.id] = d.key;
  }
  const rank: Record<ItemKind, number> = { experience: 0, project: 1, education: 2 };
  const drafts = [...byKey.values()].sort((a, b) =>
    rank[a.kind] - rank[b.kind] || (when(b.end) || when(b.start)).localeCompare(when(a.end) || when(a.start)) || when(b.start).localeCompare(when(a.start)) || a.n - b.n);
  const count: Record<ItemKind, number> = { experience: 0, project: 0, education: 0 };
  const prefix: Record<ItemKind, string> = { experience: "e", project: "p", education: "d" };
  // in depth: the ones chosen (by the user's AI, from what the user is looking for), else the first two: experiences first, the most recent first.
  // One closed early still counts as one of the two: the next does not move up into its place, or it would never end
  const diggable = drafts.filter((d) => d.kind !== "education");
  const chosen = (state.deep ?? []).filter((k) => diggable.some((d) => d.key === k)).slice(0, DEEP_MAX);
  const deep = new Set(chosen.length ? chosen : diggable.slice(0, DEEP).map((d) => d.key));
  const jobsSay = seasoned(drafts, now);
  const items: PlanItem[] = drafts.map((d) => {
    const st = state.items?.[d.key] ?? {}, depth: Depth = deep.has(d.key) ? "deep" : "light", list = checklist(d.kind, depth);
    const covered = list.filter((x) => st.covered?.includes(x));
    const open = list.filter((x) => !covered.includes(x));
    const asked = st.asked ?? 0, limit = maxQuestions(d.kind, depth);
    const quiet = jobsSay && d.kind !== "experience" && depth === "light" && !asked && !st.done;
    const done = !!st.done || asked >= limit || open.length === 0 || quiet;
    const own = d.ownOrg || d.ownRole ? { own: { ...(d.ownOrg ? { org: d.ownOrg } : {}), ...(d.ownRole ? { role: d.ownRole } : {}) } } : {};
    return { id: `${prefix[d.kind]}${++count[d.kind]}`, key: d.key, kind: d.kind, depth, org: d.org, role: d.role, ...own, start: d.start, end: d.end,
      facts: d.facts, details: d.details, asked, limit, covered, open, status: done ? "done" : "todo", ...(quiet ? { quiet } : {}), ...(st.skipped ? { skipped: true } : {}) };
  });
  // the ones that matter most first, while the user is fresh
  const todo = [...items.filter((i) => i.status !== "done" && i.depth === "deep"), ...items.filter((i) => i.status !== "done" && i.depth !== "deep")];
  // The list of experiences is behind us once somebody said so, and also for someone who already has experiences on file before the first
  // question (a resume was read, or a profile from before).
  const inventory = !!state.inventory || (!state.turns && items.some((i) => i.kind !== "education"));
  const shut = (s: Section) => !!state.sections?.[s], before = (state.sections as Record<string, boolean> | undefined)?.target_check === true;
  const sections = { extras: shut("extras"), education: shut("education") || items.some((i) => i.kind === "education"), skills: shut("skills"),
    // (an interview that was through before these were asked stays through: "target_check" was the last thing asked until 2026-12-25)
    languages: shut("languages") || shut("motivation") || before || facts.some((f) => f.kind === "language"), motivation: shut("motivation") || before };
  const cur = inventory && sections.extras ? (todo.find((i) => i.key === state.focus) ?? todo[0] ?? null) : null;
  if (cur) cur.status = "current";
  const next: Step = !inventory ? "inventory" : !sections.extras ? "extras" : cur ? "item" : (SECTIONS.find((s) => !sections[s]) ?? "wrap_up");
  return { items, inventory, sections, next, current: cur?.id ?? null, complete: next === "wrap_up", stopped: !!state.stopped, itemOf };
}

const span = (i: PlanItem) => (i.start || i.end ? `${i.start ?? "?"} to ${i.end ?? "?"}` : "dates not on file");
/** What each point asks for, in words an AI can ask from (never shown to the user as they are). */
export const DIM_ASKS: Partial<Record<Dim, string>> = {
  actions: "the one thing they did there that they remember best, told as a story: what they did themselves and how",
  results: "what was different afterwards: what got faster, better, cheaper or possible, for whom. A rough estimate is welcome (\"大概估计也行\"). How big it was (5 clinics use it) is worth having but is not this: the point is covered only once they said what changed, or that they do not know",
  tools: "what they did it with (tools, languages, methods), when the answers so far do not say",
  more: "another thing they did there that is worth showing somebody",
  challenge: "the hardest part, or a decision they made themselves, and why they did it that way",
  coursework: "anything at school worth a line: courses close to what they want, a thesis or capstone, a scholarship",
};
export const SECTION_ASKS: Record<Section, string> = {
  extras: "anything newer than the resume, or that never made it onto one: a new job or project, a club or volunteering, an award, a competition, a paper; and whether something on it has changed (a job that ended, a new title)",
  education: "school, degree, major and dates: nothing about education is on file, and a resume needs it",
  skills: "tools and languages they can really use that are not on file; name two to four that their target roles usually ask for and are missing, and ask which of them they have used, and where. \"None\" is a full answer",
  languages: "which languages they speak besides English, and how well (native, fluent, conversational). It goes on the resume and forms ask it. \"Only English\" is a full answer",
  motivation: "why this kind of work: what made them want it, or what they enjoyed in what they did. One or two sentences in their own words. It goes into cover letters and \"why\" answers, which may never make up a reason",
};

/** The plan in a few lines, for an AI: where it is, what is open, what comes next. */
export function stateText(p: Plan): string {
  const lines = [`inventory: ${p.inventory ? "done" : "open"}`];
  lines.push(p.items.length ? "items:" : "items: none on file yet");
  for (const i of p.items) {
    const head = `- ${i.id} | ${i.kind} | ${i.depth === "deep" ? "in depth" : "briefly"} | ${i.org}${i.role ? ` | ${i.role}` : ""} | ${span(i)}`;
    lines.push(i.status === "done" ? `${head} | done`
      : `${head} | on file: ${i.facts} fact${i.facts === 1 ? "" : "s"}${i.details ? `, ${i.details} of them accomplishments` : ""} | questions asked: ${i.asked} of at most ${i.limit}`
        + ` | covered: ${i.covered.join(", ") || "nothing"} | open: ${i.open.join(", ")}${i.status === "current" ? " | CURRENT" : ""}`);
  }
  lines.push(`sections: ${SECTIONS.map((s) => `${s} ${p.sections[s] ? "done" : "open"}`).join(" | ")}`);
  const cur = p.items.find((i) => i.id === p.current);
  lines.push("next: " + (p.next === "inventory" ? "ask them to list what could go on a resume, one line each (where, what, roughly when): jobs, internships, research, projects, clubs, competitions. Record each as its own fact. Do not dig yet."
    : p.next === "item" && cur ? `${cur.id} (${cur.org}): ask for ${DIM_ASKS[cur.open[0]] ?? cur.open[0]}.${cur.asked >= cur.limit - 1 ? " This is the last question on it." : ""}`
    : p.next === "wrap_up" ? "nothing: everything is asked. Write the base resume."
    : `${p.next}: ask for ${SECTION_ASKS[p.next as Section]}.`));
  return lines.join("\n");
}

/** How the questions are asked, whoever asks them: the user's AI in a chat reads it in `interview next`, the web page's own run in its instructions
 *  (lib/setup-run-core.ts). */
export const HOW_TO_ASK = `You are the friend who is good at resumes, not a form. One question at a time, in the user's language, two or three sentences at most. A question asks for one thing and has one question mark: "你怎么做的？后来怎么样？难在哪？" is three.
- Before you ask, read what is on file about it. Name the thing you ask about in their own words ("你简历上写做过一个库存报表，它当时是给谁看的？你自己做了哪几步？"), never a general "tell me more". In half a sentence say what the answer is for when it is not obvious ("这样简历上能写出它有多大").
- Ask for one story first; whatever that answer already tells is not asked again. Then only the gap that a resume line still lacks. An answer in "we", or one that leaves open who built it, gets one direct question ("这个工具是你搭的，还是本来就有？") with its reason once: the resume may only say what they said, and "built it" and "moved it over" are not the same.
- Once they said what their part was ("主要就是把排班搬过去"), do not ask for the steps again: ask what was different afterwards. Never use the same sentence twice in one talk: "大概估计也行" and "还有别的吗" are said once, then put another way or left out.
- When they drop something bigger in passing (a launch, a client, a number, something they built), ask about that next.
- Every job they were paid for is asked once what was different afterwards, the newest first: that is what a reader of a resume looks for. "改完以后有什么不一样？大概估计也行" is enough. Never offer a number, a range or a percentage yourself. An estimate they give is recorded as an estimate. When they do not know, ask once who used it or how much there was, then leave it.
- "不记得", "没有", "差不多就这些" is an answer: take it, mark the point, go on. One "不记得" about how something was done: no more questions about how, only what was different afterwards, if that is not told yet. Two in a row about one experience: go to the next.
- "够了", "直接写吧", "先这样": stop there. Never push for more, never say what they have missed.
- No praise and no verdicts ("很棒", "非常具体"). At most half a sentence that shows you understood, and only when it helps.
- Do not talk about the plan: no "第 3/7 题", "这一项已覆盖", "e1", no names of fields or commands.
- Nothing they did not say goes on file. Their answer is the source, word for word.`;

export type Noted = { id: string; covered?: string[]; done?: boolean };
/** The state after one question about `about.id` was answered: what the answer covered, and one more question counted. An item by its id (e1) or key, or a
 *  section by its name (done closes it). `after` is the plan with the facts of the answer saved, where an experience just named can be found. Null: no such item. */
export function noteTurn(state: InterviewState, after: Plan, about: Noted): InterviewState | null {
  const id = about.id.trim().toLowerCase();
  const turns = (state.turns ?? 0) + 1;
  // (a list just made has nothing "newer than the resume" to ask for)
  if (id === "inventory") return { ...state, inventory: true, turns, sections: { ...(state.sections ?? {}), extras: true } };
  if ((SECTIONS as readonly string[]).includes(id)) return { ...state, turns, inventory: true, focus: null, ...(about.done === false ? {} : { sections: { ...(state.sections ?? {}), [id]: true } }) };
  const it = after.items.find((i) => i.id === id || i.key === id);
  if (!it) return null;
  const st = state.items?.[it.key] ?? {};
  const covered = DIMS.filter((d) => st.covered?.includes(d) || about.covered?.includes(d));
  return { ...state, turns, inventory: true, focus: it.key, items: { ...(state.items ?? {}), [it.key]: { ...st, asked: (st.asked ?? 0) + 1, covered, ...(st.done || about.done ? { done: true } : {}) } } };
}

/** Which experiences are asked about in depth: DEEP, and one more for something newer than the resume; ids or keys, the user's (or their AI's, from what the user is looking for). Null when one is not there. */
export function chooseDeep(state: InterviewState, p: Plan, ids: string[]): InterviewState | null {
  const keys = ids.slice(0, DEEP_MAX).map((x) => p.items.find((i) => i.kind !== "education" && (i.id === x.trim().toLowerCase() || i.key === x))?.key);
  return keys.length && keys.every(Boolean) ? { ...state, deep: [...new Set(keys as string[])] } : null;
}

/** What the user (or their AI, when the user says "nothing more on this one") can close without more questions: an item of the plan by its id (e1, p1, d1),
 *  or a section by its name, or "all" ("that is enough, write it"). Closing adds no fact: the item is only marked done (and skipped), what is on file stays as it is. */
export type SkipResult = { ok: true; state: InterviewState; target: string; already: boolean } | { ok: false; known: string[] };
export function skipInterview(state: InterviewState, p: Plan, what: string): SkipResult {
  const key = String(what ?? "").trim().toLowerCase();
  // "that's enough, write it": everything still open is closed, one by one, so that each can be opened again on its own
  if (key === "all") {
    if (p.complete) return { ok: true, target: "all", already: true, state };
    const items = { ...(state.items ?? {}) };
    for (const i of p.items) if (i.status !== "done") items[i.key] = { ...(items[i.key] ?? {}), done: true, skipped: true };
    return { ok: true, target: "all", already: false, state: { ...state, inventory: true, focus: null, items, sections: Object.fromEntries(SECTIONS.map((x) => [x, true])) } };
  }
  const it = p.items.find((i) => i.id === key || i.key === key);   // the web page sends the key (an id can move when facts change)
  const sec = (SECTIONS as readonly string[]).includes(key) ? (key as Section) : null;
  if (!it && !sec) return { ok: false, known: [...p.items.filter((i) => i.status !== "done").map((i) => i.id), ...SECTIONS.filter((s) => !p.sections[s])] };
  if (it) {
    const already = it.status === "done";
    const st = state.items?.[it.key] ?? {};
    return { ok: true, target: it.id, already, state: already ? state : { ...state, inventory: true, focus: null, items: { ...(state.items ?? {}), [it.key]: { ...st, done: true, skipped: true } } } };
  }
  const already = !!p.sections[sec!];
  return { ok: true, target: sec!, already, state: already ? state : { ...state, inventory: true, focus: null, sections: { ...(state.sections ?? {}), [sec!]: true } } };
}

/** The tags that mark the parts of a prompt may not come from the user: typed in a message, pasted in a resume or
 *  written into a fact by hand, they are taken out before the text goes to the model. */
export const untag = (s: string) => s.replace(/<\/?\s*(user_message|profile|known_facts|interview_state|resume|system)\b[^>]*>/gi, " ");

// ------------------------------------------------------------------------------------------------ what the page says
type Two = { zh: string; en: string };
export const DIM_LABEL: Record<Dim, Two> = {
  context: { zh: "背景", en: "Setting" }, scope: { zh: "你的职责", en: "Your part" }, actions: { zh: "具体做法", en: "What you did" },
  results: { zh: "结果", en: "Results" }, more: { zh: "还做过的事", en: "Other work" }, challenge: { zh: "难点", en: "Hard part" }, tools: { zh: "工具", en: "Tools" },
  people: { zh: "协作", en: "People" }, recognition: { zh: "其他亮点", en: "Anything else" },
  basics: { zh: "基本信息", en: "Basics" }, honors: { zh: "成绩与荣誉", en: "GPA and honors" }, coursework: { zh: "相关课程", en: "Coursework" }, thesis: { zh: "论文与交换", en: "Thesis and exchange" },
};
export const KIND_LABEL: Record<ItemKind, Two> = {
  experience: { zh: "经历", en: "Experience" }, project: { zh: "项目", en: "Project" }, education: { zh: "教育", en: "Education" },
};
export const SECTION_LABEL: Record<Section, Two> = {
  extras: { zh: "简历上没有的", en: "Not on the resume" }, education: { zh: "教育经历", en: "Education" }, skills: { zh: "技能", en: "Skills" }, languages: { zh: "会的语言", en: "Languages" }, motivation: { zh: "为什么想做这个方向", en: "Why this kind of work" },
};
/** The plan as the page gets it. */
export type PlanView = Omit<Plan, "itemOf">;
export function planView(p: Plan): PlanView {
  const { itemOf: _drop, ...rest } = p;
  void _drop;
  return rest;
}
