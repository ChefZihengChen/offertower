// The deep interview of onboarding. Pure (no database, no "server-only"): lib/onboard.ts uses it on the server, the
// onboarding page shows its plan, scripts/interview.test.mjs tests it.
//
// Why: an earlier interviewer was not detailed enough about each experience. It asked two to four
// things per role and moved on "when a stage had enough"; after a resume import it asked about one missing thing. A
// resume line needs the setting, what the person did themselves, how, and what came of it, and one answer almost
// never holds all four. So the interview goes through the user's experiences one at a time and stays on each until a
// checklist is covered. The plan (which experiences, in what order, what is still open) is worked out here from the
// saved facts and a small state kept in profiles.onboarding.interview; the model asks the questions and reports
// what an answer covered. The progress the user sees is this plan, not the model's word.

export type ItemKind = "experience" | "project" | "education";
export const DIMS = ["context", "scope", "actions", "results", "more", "challenge", "tools", "people", "recognition", "basics", "honors", "coursework", "thesis"] as const;
export type Dim = (typeof DIMS)[number];

/** What is asked about one item, in asking order. */
export const CHECKLIST: Record<ItemKind, Dim[]> = {
  experience: ["context", "scope", "actions", "results", "more", "challenge", "tools", "people", "recognition"],
  project: ["context", "scope", "actions", "results", "more", "challenge", "tools"],
  education: ["basics", "honors", "coursework", "thesis"],
};
/** The most questions one item gets, so that no experience turns into an interrogation. */
export const MAX_QUESTIONS: Record<ItemKind, number> = { experience: 12, project: 7, education: 4 };
/** What comes after the items. `education` is asked only when no education fact is on file. */
export const SECTIONS = ["education", "skills", "extras", "target_check"] as const;
export type Section = (typeof SECTIONS)[number];
export type Step = "inventory" | "item" | Section | "wrap_up";

export type ItemState = { asked?: number; covered?: Dim[]; done?: boolean; skipped?: boolean };   // skipped: closed because there was nothing more to say
/** profiles.onboarding.interview. Items are kept by key (kind and name), so the state survives a new order. */
export type InterviewState = {
  items?: Record<string, ItemState>;
  inventory?: boolean;                       // the list of experiences has been asked for (or came from a resume)
  sections?: Partial<Record<Section, boolean>>;
  focus?: string | null;                     // key of the item the last question was about
  stopped?: boolean;                         // the user asked to stop; the next message picks it up again
  turns?: number;
};

type FactLike = { id: number; kind: string; content: { statement?: string; org?: string | null; role?: string | null; start?: string | null; end?: string | null; org_orig?: string | null; role_orig?: string | null } };

export type PlanItem = {
  id: string;                                // e1, p1, d1: only for one request (the order can change)
  key: string;
  kind: ItemKind;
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

/** The interview plan: the user's experiences, projects and schools as items, most recent first, each with what is
 *  still open, then the sections. */
export function plan(facts: FactLike[], state: InterviewState = {}): Plan {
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
  const items: PlanItem[] = drafts.map((d) => {
    const st = state.items?.[d.key] ?? {};
    const covered = CHECKLIST[d.kind].filter((x) => st.covered?.includes(x));
    const open = CHECKLIST[d.kind].filter((x) => !covered.includes(x));
    const asked = st.asked ?? 0, limit = MAX_QUESTIONS[d.kind];
    const done = !!st.done || asked >= limit || open.length === 0;
    const own = d.ownOrg || d.ownRole ? { own: { ...(d.ownOrg ? { org: d.ownOrg } : {}), ...(d.ownRole ? { role: d.ownRole } : {}) } } : {};
    return { id: `${prefix[d.kind]}${++count[d.kind]}`, key: d.key, kind: d.kind, org: d.org, role: d.role, ...own, start: d.start, end: d.end,
      facts: d.facts, details: d.details, asked, limit, covered, open, status: done ? "done" : "todo" };
  });
  const todo = items.filter((i) => i.status !== "done");
  // The list of experiences is behind us once the interview said so, and also for someone who already has
  // experiences on file before the first turn (a resume import, or a profile from before the interview existed).
  const inventory = !!state.inventory || (!state.turns && items.some((i) => i.kind !== "education"));
  const cur = inventory ? (todo.find((i) => i.key === state.focus) ?? todo[0] ?? null) : null;
  if (cur) cur.status = "current";
  const sections = {
    education: !!state.sections?.education || items.some((i) => i.kind === "education"),
    skills: !!state.sections?.skills, extras: !!state.sections?.extras, target_check: !!state.sections?.target_check,
  };
  const next: Step = !inventory ? "inventory" : cur ? "item" : (SECTIONS.find((s) => !sections[s]) ?? "wrap_up");
  return { items, inventory, sections, next, current: cur?.id ?? null, complete: next === "wrap_up", stopped: !!state.stopped, itemOf };
}

const span = (i: PlanItem) => (i.start || i.end ? `${i.start ?? "?"} to ${i.end ?? "?"}` : "dates not on file");

/** The plan as the model reads it, in <interview_state>. */
export function stateText(p: Plan): string {
  const lines = [`inventory: ${p.inventory ? "done" : "open"}`];
  lines.push(p.items.length ? "items, in interview order:" : "items: none on file yet");
  for (const i of p.items) {
    const head = `- ${i.id} | ${i.kind} | ${i.org}${i.role ? ` | ${i.role}` : ""} | ${span(i)}`;
    lines.push(i.status === "done" ? `${head} | done`
      : `${head} | on file: ${i.facts} fact${i.facts === 1 ? "" : "s"}${i.details ? `, ${i.details} of them accomplishments` : ""} | questions asked: ${i.asked} of ${i.limit}`
        + ` | covered: ${i.covered.join(", ") || "nothing"} | open: ${i.open.join(", ")}${i.status === "current" ? " | CURRENT" : ""}`);
  }
  lines.push(`sections: ${SECTIONS.map((s) => `${s} ${p.sections[s] ? "done" : "open"}`).join(" | ")}`);
  const cur = p.items.find((i) => i.id === p.current);
  const after = p.items.filter((i) => i.status === "todo")[0];
  const then = after ? `${after.id} (${after.org})` : (SECTIONS.find((s) => !p.sections[s]) ?? "the wrap-up");
  lines.push("next: " + (
    p.next === "inventory" ? "the inventory. If the user's message already lists their experiences, record them and ask the first question about the most recent one (about \"new\")."
    : p.next === "item" && cur ? (cur.asked >= cur.limit - 1
        ? `one last question on ${cur.id} (${cur.org}), on the most important open point; after that, ${then}.`
        : `stay on ${cur.id} (${cur.org}) until its open points are covered; after that, ${then}.`)
    : p.next === "education" ? "nothing about education is on file. Ask for school, degree, major and dates in one question (the resume needs them as a fact even when <profile> has them)."
    : p.next === "skills" ? "the skills section."
    : p.next === "extras" ? "the extras section."
    : p.next === "target_check" ? "the target-role check."
    : "the wrap-up: everything is done. Ask nothing more unless the user brings up something new."));
  if (p.stopped) lines.push("The user stopped the interview earlier. A new message from them picks it up again where it was.");
  return lines.join("\n");
}

export type TurnOut = { about: string; about_org?: string | null; progress?: { id: string; covered?: string[]; done?: boolean }[]; stop?: boolean };

/** The state after one turn. `before` is the plan the model was shown; `after` is the plan with the facts saved in
 *  this turn (same state), where an experience the user has just named can be found. */
export function applyTurn(state: InterviewState, before: Plan, out: TurnOut, after: Plan): InterviewState {
  const items: Record<string, ItemState> = { ...(state.items ?? {}) };
  const sections = { ...(state.sections ?? {}) };
  let inventory = !!state.inventory;
  const byId = new Map(before.items.map((i) => [i.id, i]));
  for (const pr of out.progress ?? []) {
    if (pr.id === "inventory") { inventory = inventory || !!pr.done; continue; }
    if ((SECTIONS as readonly string[]).includes(pr.id)) { if (pr.done) sections[pr.id as Section] = true; continue; }
    const it = byId.get(pr.id);
    if (!it) continue;
    const st = items[it.key] ?? {};
    const covered = CHECKLIST[it.kind].filter((d) => st.covered?.includes(d) || pr.covered?.includes(d));
    items[it.key] = { ...st, covered, done: !!st.done || !!pr.done };
  }
  let focus: string | null = state.focus ?? null;
  const target = byId.get(out.about)
    ?? (out.about === "new" || /^[epd]\d+$/.test(out.about)
      ? (after.items.find((i) => out.about_org && norm(i.org) === norm(out.about_org))
        ?? after.items.find((i) => !before.items.some((b) => b.key === i.key)))
      : undefined);
  if (target) {
    const st = items[target.key] ?? {};
    // a question to an item that is closed does not reopen it or count
    if (!out.stop && !st.done) items[target.key] = { ...st, asked: (st.asked ?? 0) + 1 };
    focus = target.key;
    inventory = true;
  } else if (out.about !== "inventory") {
    focus = null;
    // a question from a section means the list of experiences is behind us
    if ((SECTIONS as readonly string[]).includes(out.about) || out.about === "wrap_up") inventory = true;
  }
  return { items, sections, inventory, focus, stopped: !!out.stop, turns: (state.turns ?? 0) + 1 };
}

/** What the user (or their AI, when the user says "nothing more on this one") can close without more questions: an item of the plan by its id (e1, p1, d1),
 *  or a section by its name. Closing adds no fact: the item is only marked done (and skipped), what is on file stays as it is. */
export type SkipResult = { ok: true; state: InterviewState; target: string; already: boolean } | { ok: false; known: string[] };
export function skipInterview(state: InterviewState, p: Plan, what: string): SkipResult {
  const key = String(what ?? "").trim().toLowerCase();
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

/** The stage kept with each turn (onboarding_turns.stage), from what the question was about. */
export function stageOf(about: string, p: Plan): string {
  const kind = p.items.find((i) => i.id === about)?.kind;
  return kind === "education" || about === "education" ? "education" : kind === "project" ? "projects"
    : kind === "experience" || about === "inventory" || about === "new" ? "experience" : about === "wrap_up" ? "done" : "skills";
}

/** The saved facts as the model reads them: whole for the item in focus and for what belongs to no item, shortened
 *  for the other items (they are there so that nothing is recorded twice, and a turn must not cost more with every
 *  experience already covered). */
/** The tags that mark the parts of a prompt may not come from the user: typed in a message, pasted in a resume or
 *  written into a fact by hand, they are taken out before the text goes to the model. */
export const untag = (s: string) => s.replace(/<\/?\s*(user_message|profile|known_facts|interview_state|resume|system)\b[^>]*>/gi, " ");

export function knownText(facts: FactLike[], p: Plan, focusKey?: string | null): string {
  const focus = focusKey ?? p.items.find((i) => i.id === p.current)?.key ?? null;
  const cut = (s: string) => (s.length > 110 ? `${s.slice(0, 110)}…` : s);
  // A fact can be typed by hand on the profile page: its words are data like any message, on one line, without our tags.
  const flat = (s: string) => untag(s).replace(/\s*\n\s*/g, " ").trim();
  return facts.map((f) => {
    const key = p.itemOf[f.id], s = flat(f.content.statement ?? "");
    return `- [${f.kind}]${f.content.org ? ` (org: ${flat(f.content.org)})` : ""} ${!key || key === focus ? s : cut(s)}`;
  }).join("\n") || "(none yet)";
}

// ---------------------------------------------------------------------------------------------------------- prompt
/** Replaces the "what to cover" part of the interviewer's instructions. */
export const INTERVIEW_GUIDE = `How the interview runs
You do what a good resume coach does in a first session. Students undersell their experience because nobody asks the \
follow-up questions: a resume line needs the setting, what the person did themselves, how they did it, and what came \
of it, and one answer almost never holds all four. So you go through the user's experiences one at a time and stay on \
each until its checklist is covered, then move to the next. <interview_state> lists the experiences ("items") in \
interview order, the one you are on (CURRENT), which checklist points are covered and open for it, how many questions \
it has had, and what comes next. Follow it.

Order
1. Inventory, while <interview_state> says it is open: the user lists everything they could put on a resume, one line \
each (internships, jobs, research, course or personal projects, student organizations, competitions, volunteering). \
Record each one as its own fact (kind experience or project, with org, role and the dates given). Do not dig yet. \
When the list is in, go to the most recent experience. A user with no work experience is fine: say so in a few words \
and go on with their projects, course work and activities.
2. The items, in the order given: experiences, then projects, then education.
3. Sections, each when <interview_state> reaches it:
   - education (only when nothing is on file): school, degree, major and dates, in one question.
   - skills: one question for the tools, programming languages, methods and certifications they can really use and the \
languages they speak; then at most one follow-up on how well they know the ones their target roles ask for.
   - extras: one question for awards, scholarships, competitions, publications, leadership, volunteering or any other \
experience that has not come up yet. An experience named here becomes an item and gets its own questions.
   - target_check: at most three questions, one at a time, about things the user's target roles (target_roles in \
<profile>) usually ask for that have not come up at all (for product roles: talking to users, writing requirements, \
working with engineers, reading data; for data roles: SQL, modeling, dashboards, experiments; for design: research, \
prototypes, shipped screens; and so on). Ask openly whether they have done it and where. "No" is a complete answer: \
never coax, never suggest they count something that is not it.
4. Wrap-up, when everything is done: say in two sentences what is on file and that they can look at the job library now \
and come back at any time to add more. Ask nothing.

The checklist of an item (the points named in <interview_state>)
An experience (internship, job, research, teaching, a role in a student organization):
- context: what the organization or team does, how big it is, who the user worked for.
- scope: what the user was responsible for; which part was theirs and which the team's.
- actions: the most substantial thing they did, as a concrete account: the goal or problem, then what they did and \
how (steps, methods, data, tools). When the first answer is a summary, ask for the how ("which data, which steps, \
what did you find?") before anything else.
- results: what came of that thing: a number (before and after, volume, time, money, users, \
accuracy), or the scale (how many records, users, customers, interviews, pages, people), or who used the output and \
what they decided or changed because of it. Ask about the result of a thing right after the thing itself. Without a \
number, ask once for the scale or for who used it. "Nothing came of it" and "I don't know" are answers.
- more: a resume gives an experience two to four lines, so one thing is not enough. Once the first thing is told with \
its result, ask what else they did there ("除了这件事，你在这段经历里还做过哪些事？"), and take the second thing \
through the same three steps, as briefly as its size deserves: what it was for, what they did, what came of it; then \
ask once whether there was a third. Covered when a second thing has been told with what came of it, or when the user \
says there was nothing else. Never report it covered before you have asked.
- challenge: the hardest part, or one decision they made themselves and why.
- tools: the tools, languages and methods they used in this role, when the answers so far do not already say.
- people: who they worked with and who they presented to. Ask only when the role plainly involved other teams, \
customers or a manager's manager; otherwise close it without asking.
- recognition: one closing question: anything else from this experience worth a line, such as a return offer, an \
award, or their work being adopted, shipped or published.
A project: context (for whom or which course, why, alone or in a team), scope (their own part), actions (what they \
built or analyzed and how), results (does it work, who used it, a grade or ranking, what it showed, a link), more \
(one question: anything else of theirs in this project worth a line), challenge, tools.
A school: basics (degree, major, dates: skip what the facts already say), honors (GPA only if they want it on the \
resume; scholarships, dean's list, ranking), coursework (the courses closest to their target roles), thesis (a thesis, \
capstone, exchange or other notable academic work).

How to ask
- One question per reply, about one thing. It may ask for one story and name what a good answer holds ("what was \
the goal, what did you do, and what came of it?" is one question about one piece of work). It never joins two \
checklist points or two pieces of work with "and" ("which tools did you use, and whom did you work with?" is two \
questions: ask one now, the other in a later turn if it is still open). Never a list of separate questions.
- Begin with at most one short clause that shows what you took from the answer, then the question. No praise and \
no verdict on the answer ("很清楚", "很具体", "great", "that is a strong result"): name the thing, not its quality. \
Do not repeat the answer back at length. When you move to another item, say so in a few words ("That covers the \
internship. Next, your research assistant role: …").
- Talk like a person, not like this prompt. The checklist, its point names and the words "closed", "covered", \
"item", "point", "on file" and "stage" are yours: they never appear in a reply. Never tell the user what you will \
not ask again ("这一点不再问了", "that point is closed"): just ask the next thing.
- Ask for instances, not generalities. When an answer is general ("I did data analysis", "负责运营", "helped the \
team"), ask for the one they remember best: what the question or task was, what they did, what they found or made.
- Follow the thread. When an answer mentions something substantial in passing (a launch, a client, a tool, a number, \
something they built), ask about that next, then return to the checklist.
- Find the user's own part. An answer in "we" gets one "which part of that was yours?".
- Numbers: ask what could be counted. Never propose a figure, a range or a percentage, and never ask "would you say \
about X?". An estimate the user gives is recorded as their estimate, in their words.
- Do not ask what <known_facts> already answers. Do ask about what a resume line in <known_facts> leaves out: resume \
lines usually give a result without the how, or the how without the result.
- A question the user cannot or does not want to answer ("不记得", "没有", "skip", "no idea") is settled: report the \
point as covered, move on, never ask it again and never comment on it. Two such answers in a row on one item mean \
the user has little more to tell about it: ask at most one more question on it, about a different point, then go to \
the next item.
- When the user says they have nothing more on this item or wants the next one, the item is done. When they want to \
stop or pause, stop: say in one sentence that everything so far is saved and they can pick it up here at any time, \
ask nothing, and set stop.
- When the user asks you something, answer in one sentence, then go on.
- Depth, not padding: a point an earlier answer already covers is not asked again; an item whose checklist is covered \
is done, even after three questions; a job of a few weeks with little to tell gets fewer questions. At an item's \
question limit, move on.
- Use the same org spelling as <known_facts> for every new fact about the same employer, school or project, so that \
it is filed with the right item.`;

/** Replaces the "what to return" lines about stage and done. */
export const INTERVIEW_RETURN = `- about: what the question in your reply is about: the id of an item in <interview_state> ("e2"), or "new" for an \
experience the user has just named that has no id yet (then about_org is its org, written exactly as in the fact you \
record; otherwise about_org is null), or "inventory", "education", "skills", "extras", "target_check", or "wrap_up" \
when you ask nothing.
- progress: one entry for every item or section the user's latest message was about. For an item: its id, covered \
(every checklist point of that item that is answered or closed now, including the ones covered before), and done \
(true when its checklist is covered, the user has nothing more on it, or it reached its limit). For "inventory" or a \
section: covered empty, done true when it is finished. Empty when the message was about nothing in the plan.
- stop: true when the user asked to stop or pause the interview, else false.`;

/** In the instructions for reading a resume: what the first reply says. A resume is the start of the interview,
 *  not its end. */
export const IMPORT_REPLY_RULE = `- reply: written in interface_language of <profile>, whatever language the resume is in. First one sentence saying \
how many facts you read from the resume. Then one or two sentences saying that a resume leaves out most of what \
happened (how things were done, what came of them), so you will now go through their experiences one at a time, a few \
questions each, starting with the most recent; that it takes about 20 minutes; and that they can stop at any time and \
look at the job library. Then exactly one question about the most recent experience on the resume: what that team or \
organization does and what they were responsible for there, or, when the resume already says both, how they did the \
most substantial thing listed under it. Name the experience in the question.
- stage: experience (education when the resume has no experience and no project).`;

export const INTERVIEW_PROPS = {
  about: { type: "string" },
  about_org: { type: ["string", "null"] },
  progress: {
    type: "array",
    items: {
      type: "object", additionalProperties: false, required: ["id", "covered", "done"],
      properties: { id: { type: "string" }, covered: { type: "array", items: { type: "string", enum: [...DIMS] } }, done: { type: "boolean" } },
    },
  },
  stop: { type: "boolean" },
};
export const INTERVIEW_REQUIRED = ["about", "about_org", "progress", "stop"];

// ------------------------------------------------------------------------------------------------ what the page says
export const INTERVIEW_OPENER = {
  zh: "你好！接下来我会像简历顾问做第一次访谈那样，把你的经历一段一段问清楚：每段问 6 到 10 个问题（背景、你自己具体做了什么、怎么做的、结果怎样），全程大约 20 到 30 分钟。可以随时停下，之后回来接着聊；只记你亲口说的，不编造。\n\n先盘点一下：把能写进简历的经历都列出来，每段一行就行（在哪里、做什么、大概什么时间），比如实习、工作、科研、课程或个人项目、社团、比赛。细节后面一段一段问。",
  en: "Hi! I will interview you the way a resume coach does in a first session: one experience at a time, six to ten questions each (the setting, what you did yourself, how you did it, and what came of it). It takes about 20 to 30 minutes. You can stop at any time and pick it up later, and only what you say yourself is recorded.\n\nFirst, the inventory: list everything you could put on a resume, one line each (where, what, roughly when), such as internships, jobs, research, course or personal projects, student organizations and competitions. The details come later, one experience at a time.",
};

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
  education: { zh: "教育经历", en: "Education" }, skills: { zh: "技能", en: "Skills" }, extras: { zh: "奖项与其他", en: "Awards and more" }, target_check: { zh: "对照你想找的岗位查漏", en: "Gaps against the jobs you look for" },
};
/** Answers the user can give with one press. Plain messages: nothing in them can become a fact. */
export const QUICK: { key: string; zh: string; en: string; when: "item" | "always" }[] = [
  { key: "nonum", zh: "没有具体数字。", en: "I don't have an exact number.", when: "item" },
  { key: "skip", zh: "这个问题跳过。", en: "Skip this question.", when: "always" },
  { key: "next", zh: "这段没有更多可讲的了，下一段吧。", en: "Nothing more on this one. Next, please.", when: "item" },
];

/** The plan as the page gets it. */
export type PlanView = Omit<Plan, "itemOf">;
export function planView(p: Plan): PlanView {
  const { itemOf: _drop, ...rest } = p;
  void _drop;
  return rest;
}
