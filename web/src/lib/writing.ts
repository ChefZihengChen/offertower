// How the user wants resumes and written answers written (docs/specs/写法要求.md). Two lists, "resume" and "answers": a default
// list moved out of the rules (lib/resume.ts RESUME_RULES, lib/agent.ts RESULT_TAILOR, the oj-tailor skill) word for word, which
// the user (on the page) or their AI (node oj.mjs prefs ...) can change, delete from, add to and restore.
//
// Only the AI that WRITES a draft is given the list (task get: `writing`). The reviewer and the web page's check never see it and
// judge by the rules that cannot be changed (LOCKED below is what the user is told about them). No imports but two plain files,
// so a plain Node test can load it; the database is handed in (writingStore).
import { looksLikeKey } from "./guard/key-shape.ts";
import { untag } from "./interview.ts";

export type Area = "resume" | "answers";
export const AREAS: readonly Area[] = ["resume", "answers"];
export const MAX_TEXT = 200;
export const MAX_ITEMS = 30;
export const MAX_SAID = 600;

/** ai: the English the writing AI gets (the original sentence of the rules). zh, en: what the page shows (en is a user-facing rewording, second person, US spelling). */
export type Def = { key: string; ai: string; zh: string; en: string };
const d = (key: string, ai: string, zh: string, en: string): Def => ({ key, ai, zh, en });

// Each `ai` is a sentence of the old rules, moved here without rewording (a sentence that was longer than MAX_TEXT is cut where it
// had a comma or "and", and only the join words changed). Where it came from:
//   r1 r2 r3  RESUME_RULES "Bullets: ..."        r4  RESUME_RULES "One to four bullets per role ..." (its one-page half stays there)
//   r5        oj-tailor skill step 5 (relevant experience first, like together)    r6  RESUME_RULES "Skills: ..." (its half about levels stays) + the skill's "relevant first";
//             since 2026-12-22 the product owner's "at most four lines, languages included, nothing the job does not need but general skills" (held by the
//             app while it is the default: lib/agent.ts SKILL_LINES)
//   r7        oj-tailor skill "写法要点" (美式拼写)
//   a1 a2     oj-tailor skill step 5 (why_company, why_role)     a3  RESULT_TAILOR "answered from the closest facts" + the skill's "别把能答的题留给用户写"
export const DEFAULTS: Record<Area, Def[]> = {
  resume: [
    d("r1", "Bullets: a short bold heading of two to four words, then one sentence that starts with a plain past-tense verb (present tense for a current role)",
      "每条经历先写两到四个词的小标题，再写一句话，句子用简单的过去式动词开头（现在还在做的经历用现在时）。",
      "Start each bullet with a bold heading of two to four words, then one sentence that opens with a plain past-tense verb (present tense for a current role)."),
    d("r2", "The sentence says what was done, with what, and the result when the fact gives one.",
      "这句话说做了什么、用什么做的、结果怎样（事实里有结果才写结果）。",
      "In that sentence, say what you did, what you used, and the result (only when your facts give one)."),
    d("r3", "No first person, no buzzwords, and no filler: a bullet that only restates the title, or that would stand without any fact behind it (\"Collaborated with cross-functional teams\"), is left out.",
      "不用第一人称，不用时髦空词，不写空话：只是把职位名重说一遍、或者放在谁身上都成立的句子（比如 \"Collaborated with cross-functional teams\"）不写。",
      "Don't use first person, buzzwords or filler. Leave out a bullet that just restates the job title or could be true of anyone (\"Collaborated with cross-functional teams\")."),
    d("r4", "One to four bullets per role, strongest first, only as many as the facts support: one good bullet beats three thin ones.",
      "每段经历写一到四条，最强的放最前，事实撑得住几条写几条；一条扎实的胜过三条单薄的。",
      "Write one to four bullets per role, strongest first, as many as your facts support. One solid bullet beats three thin ones."),
    d("r5", "Write more about the experience closest to the job and less about the rest; within one role, keep bullets of the same kind together, the most relevant first.",
      "和岗位最相关的经历多写，其余少写；同一段经历里，同类的事放在一起，最相关的在前。",
      "Write more about the experience closest to the job and less about the rest. Within one role, group bullets of the same kind, most relevant first."),
    d("r6", "Skills: at most four lines in all, the languages line included, items capitalised. The skills this job uses come first; general ones like Excel may stay; leave out the rest, never fill a line.",
      "技能最多写 4 行，语言那一行也算在内，每项首字母大写。岗位用得上的放前面；Excel 这类通用技能可以留；和岗位无关的不写，不为了凑行硬塞。",
      "Write at most 4 lines of skills, the languages line included, and capitalize each item. Skills the job uses go first. General ones like Excel can stay; leave out the rest instead of filling a line."),
    d("r7", "Use American spelling.", "用美式拼写（比如 analyze，不写 analyse）。",
      "Use American spelling (for example \"analyze\", not \"analyse\")."),
  ],
  answers: [
    d("a1", "why_company and why_role: write one paragraph each.", "why company 和 why role 各写一段话。",
      "Write one paragraph each for \"Why this company\" and \"Why this role\"."),
    d("a2", "Say only which of the user's experience matches what this job and this company do; do not praise the company and use no filler.",
      "只说你的哪段经历和这个岗位、这家公司做的事对得上；不夸公司，不说空话。",
      "Say only which of your experience matches what this job and this company do. Don't praise the company, and don't use filler."),
    d("a3", "Answer the form's questions from the closest facts; answer every one that can be answered rather than leaving it to the user.",
      "申请表上的题，用最接近的事实来答；能答的都答上，不空着留给你。",
      "Answer the form's questions from your closest facts. Answer every one that can be answered instead of leaving it for you."),
    d("a4", "cover_letter: three short paragraphs, 150 to 250 words in all: the job and why it interests the user, one or two facts that match it, a short last line.",
      "求职信（cover letter）写三小段，一共 150 到 250 个词：应聘哪个岗位、为什么感兴趣；一两件对得上的事；一句简短的结尾。",
      "Write the cover letter in three short paragraphs, 150 to 250 words in all: the job and why it interests you, one or two facts that match it, and a short last line."),
  ],
};

/** What the page tells the user cannot be changed (it is only shown: the rules themselves are in the code). for: both, resume or answers. */
export const LOCKED_INTRO = {
  zh: "上面的清单只管怎么写：详略、先后、长短、留什么。和下面冲突时，照下面。",
  en: "The list above only shapes how things are written: detail, order, length, what to leave out. Where it clashes with these, these win.",
};
export const LOCKED_TITLE = { zh: "这几条为了不编造，不能改", en: "These keep things true and can't be changed" };
export const LOCKED: { for: "both" | Area; zh: string; en: string }[] = [
  { for: "both", zh: "只用你讲过的事实：不加数字、工具、职位、日期、公司或结果。", en: "Only what you told: no added numbers, tools, titles, dates, employers or results." },
  { for: "both", zh: "职位和日期照原样写；动词不比事实说得重；「带人」「独立完成」这类说法，只有你说过才写。", en: "Titles and dates exactly as given; verbs no stronger than the facts; \"led a team\" or \"independently\" only if you said so." },
  { for: "both", zh: "每一句都由另一个 AI 对照你的事实逐条核对，网页再检查一遍；对不上的会被退回重写。", en: "Every sentence is checked against your facts by a second AI, then by the app; anything that doesn't match is sent back." },
  { for: "resume", zh: "一页美式简历；不写签证身份、年龄、照片、国籍、语言考试成绩。", en: "One-page US resume; no visa status, age, photo, nationality or language test scores." },
  { for: "resume", zh: "技能水平照你说的写。", en: "Skill levels as you described them." },
  { for: "answers", zh: "答案用英文。", en: "Answers are in English." },
  { for: "answers", zh: "身份、工作许可、担保、签名这类题，AI 不替你答：档案里有答案的由程序按档案填并标黄，其余留给你本人。", en: "AI never answers questions about identity, work authorization, sponsorship or signatures: the app fills what your profile settles and marks it yellow, and the rest is yours." },
];
export const lockedFor = (area: Area) => LOCKED.filter((l) => l.for === "both" || l.for === area).map(({ zh, en }) => ({ zh, en }));

// ---------------------------------------------------------------------------------------------------- the words

/** A line as it is stored: no prompt tags, one line, single spaces. */
export const flat = (s: unknown) => (typeof s === "string" ? untag(s).replace(/\s+/g, " ").trim() : "");
const chars = (s: string) => Array.from(s).length;

export type Why = "empty" | "too_long" | "key_shaped";
/** The words of one item, or why they cannot be kept. */
export function cleanText(v: unknown): { ok: true; text: string } | { ok: false; code: Why; length?: number } {
  const text = flat(v);
  if (!text) return { ok: false, code: "empty" };
  if (looksLikeKey(text)) return { ok: false, code: "key_shaped" };
  if (chars(text) > MAX_TEXT) return { ok: false, code: "too_long", length: chars(text) };
  return { ok: true, text };
}
/** `said` that looks like a key is refused with the whole change (nothing is stored), the same as `text`. */
export const saidIsKey = (v: unknown) => looksLikeKey(flat(v));
const cleanSaid = (v: unknown) => { const s = flat(v); return s && !looksLikeKey(s) ? Array.from(s).slice(0, MAX_SAID).join("") : null; };

// ---------------------------------------------------------------------------------------------------- the store

type Row = { id: number; key: string | null; pos: number; text: string | null; removed: boolean; said: string | null; by: "user" | "ai"; version: number; created_at: string; updated_at: string };
export type Db = {
  q: <T>(sql: string, params?: unknown[]) => Promise<T[]>;
  tx: <T>(fn: () => Promise<T>) => Promise<T>;
};
export type Who = "user" | "ai";
export type Item = { id: string; n: number; text: string; is_default: boolean; zh: string | null; en: string | null; by: Who | null; at: string | null; version: number; said: string | null };
export type Ref = { id?: unknown; n?: unknown };
export type Fail = { ok: false; code: "empty" | "too_long" | "list_full" | "key_shaped" | "not_found" | "changed" | "gone" | "version_required" | "bad_snapshot"; message: string; current?: Item; length?: number; max?: number; removed_at?: string | null; by?: Who };

const COLS = `id::int, key, pos, text, removed, said, by, version, to_char(created_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as created_at,
  to_char(updated_at at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as updated_at`;
const MESSAGES: Record<Fail["code"], string> = {
  empty: "The text is empty. Nothing was saved.",
  too_long: `An item is at most ${MAX_TEXT} characters. Nothing was saved: shorten it.`,
  list_full: `A list holds at most ${MAX_ITEMS} items. Nothing was saved: delete one first.`,
  key_shaped: "The text looks like a password or access key. Keys are never stored here. Nothing was saved.",
  not_found: "There is no such item. Read the list again.",
  changed: "This item was changed by someone else since you read it (see current). Nothing was saved: read it again, then change it.",
  gone: "This item was deleted since you read it. Nothing was saved.",
  version_required: "Send the item's `version` as the list gave it.",
  bad_snapshot: "That is not a list this app made. Nothing was restored.",
};
const fail = (code: Fail["code"], more: Partial<Fail> = {}): Fail => ({ ok: false, code, message: MESSAGES[code], ...more });
const dayIn = (tz: string | null | undefined, d: Date) => { try { return new Intl.DateTimeFormat("en-CA", { timeZone: tz || "UTC", year: "numeric", month: "2-digit", day: "2-digit" }).format(d); } catch { return d.toISOString().slice(0, 10); } };

type Entry = { id: string; def: Def | null; row: Row | null; pos: number; removed: boolean };

function merge(area: Area, rows: Row[]): Entry[] {
  const byKey = new Map(rows.filter((r) => r.key).map((r) => [r.key!, r]));
  const out: Entry[] = DEFAULTS[area].map((def, i) => { const row = byKey.get(def.key) ?? null; return { id: def.key, def, row, pos: row ? row.pos : i, removed: !!row?.removed }; });
  for (const r of rows) if (!r.key) out.push({ id: `u${r.id}`, def: null, row: r, pos: r.pos, removed: r.removed });
  return out.sort((a, b) => a.pos - b.pos || (a.row?.id ?? 0) - (b.row?.id ?? 0));
}
const shown = (e: Entry, n: number): Item => {
  const own = e.row?.text ?? null;
  return { id: e.id, n, text: own ?? e.def!.ai, is_default: !!e.def && own === null, zh: e.def && own === null ? e.def.zh : null, en: e.def && own === null ? e.def.en : null,
    by: e.row?.by ?? null, at: e.row?.updated_at ?? null, version: e.row?.version ?? 0, said: e.row?.said ?? null };
};
const live = (entries: Entry[]) => entries.filter((e) => !e.removed);

export function writingStore(db: Db) {
  const rowsOf = (userId: string, area: Area) => db.q<Row>(`select ${COLS} from writing_prefs where user_id = $1 and area = $2 order by pos, id`, [userId, area]);
  async function state(userId: string, area: Area) { const rows = await rowsOf(userId, area); const entries = merge(area, rows); return { rows, entries, items: live(entries).map((e, i) => shown(e, i + 1)) }; }

  /** The item a reference names: `id` ("r1", "u12") or `n` (its place in the list now). */
  function find(entries: Entry[], ref: Ref): { entry: Entry; n: number | null } | null {
    if (typeof ref.id === "string" && ref.id) {
      const entry = entries.find((e) => e.id === ref.id);
      return entry ? { entry, n: entry.removed ? null : live(entries).indexOf(entry) + 1 } : null;
    }
    if (Number.isInteger(ref.n)) { const l = live(entries), entry = l[(ref.n as number) - 1]; return entry ? { entry, n: ref.n as number } : null; }
    return null;
  }
  const versionOf = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 ? (v as number) : null);

  /** One list for the page and for the AI: every item with its place (n), what is changed from the default, and what the AI did today. */
  async function list(userId: string, area: Area, tz?: string | null) {
    const { rows, entries, items } = await state(userId, area);
    const today = dayIn(tz, new Date()), mine = rows.filter((r) => r.by === "ai" && dayIn(tz, new Date(r.updated_at)) === today);
    const ai_today = { added: mine.filter((r) => !r.removed && !r.key && dayIn(tz, new Date(r.created_at)) === today).length,
      removed: mine.filter((r) => r.removed).length, changed: mine.filter((r) => !r.removed && (r.key || dayIn(tz, new Date(r.created_at)) !== today)).length };
    return { area, items, count: items.length, max: MAX_ITEMS, defaults: DEFAULTS[area].length,
      changed: rows.some((r) => !(r.key && r.text === null && !r.removed)), ai_today,
      removed_defaults: entries.filter((e) => e.def && e.removed).length };
  }

  async function add(userId: string, area: Area, text: unknown, by: Who, said?: unknown): Promise<{ ok: true; item: Item } | Fail> {
    const c = cleanText(text);
    if (!c.ok) return fail(c.code, { length: c.length });
    if (saidIsKey(said)) return fail("key_shaped");
    const { rows, items } = await state(userId, area);
    if (items.length >= MAX_ITEMS) return fail("list_full", { max: MAX_ITEMS });
    const pos = Math.max(99, ...rows.map((r) => r.pos)) + 1;
    const [r] = await db.q<{ id: number }>(`insert into writing_prefs (user_id, area, pos, text, said, by) values ($1, $2, $3, $4, $5, $6) returning id::int`, [userId, area, pos, c.text, cleanSaid(said), by]);
    const next = await state(userId, area);
    return { ok: true, item: next.items.find((i) => i.id === `u${r.id}`)! };
  }

  async function edit(userId: string, area: Area, ref: Ref, text: unknown, version: unknown, by: Who, said?: unknown): Promise<{ ok: true; item: Item; unchanged?: true } | Fail> {
    const v = versionOf(version);
    if (v === null) return fail("version_required");
    const { entries } = await state(userId, area);
    const hit = find(entries, ref);
    if (!hit) return fail("not_found");
    const { entry } = hit;
    if (entry.removed) return fail("gone", { removed_at: entry.row?.updated_at ?? null, by: entry.row?.by });
    const now = shown(entry, hit.n!);
    if (now.version !== v) return fail("changed", { current: now });
    const c = cleanText(text);
    if (!c.ok) return fail(c.code, { length: c.length });
    if (saidIsKey(said)) return fail("key_shaped");
    if (c.text === now.text) return { ok: true, item: now, unchanged: true };
    let got: { id: number }[];
    if (entry.row) got = await db.q(`update writing_prefs set text = $3, said = $4, by = $5, version = version + 1, updated_at = now() where id = $1 and user_id = $2 and version = $6 and not removed returning id::int`,
      [entry.row.id, userId, c.text, cleanSaid(said), by, v]);
    else got = await db.q(`insert into writing_prefs (user_id, area, key, pos, text, said, by) values ($1, $2, $3, $4, $5, $6, $7) on conflict do nothing returning id::int`,
      [userId, area, entry.def!.key, entry.pos, c.text, cleanSaid(said), by]);
    const next = await state(userId, area);
    if (!got.length) { const cur = find(next.entries, { id: entry.id }); return cur && !cur.entry.removed ? fail("changed", { current: shown(cur.entry, cur.n!) }) : fail("gone"); }
    return { ok: true, item: next.items.find((i) => i.id === entry.id)! };
  }

  /** Deleting keeps the row (removed): restore() puts it back where it was. Answers `removed`: what to hand to restore() to undo it. */
  async function remove(userId: string, area: Area, ref: Ref, version: unknown, by: Who, said?: unknown): Promise<{ ok: true; removed: { id: string; n: number; text: string; version: number } } | Fail> {
    const v = versionOf(version);
    if (v === null) return fail("version_required");
    const { entries } = await state(userId, area);
    const hit = find(entries, ref);
    if (!hit) return fail("not_found");
    const { entry } = hit;
    if (entry.removed) return fail("gone", { removed_at: entry.row?.updated_at ?? null, by: entry.row?.by });
    const now = shown(entry, hit.n!);
    if (now.version !== v) return fail("changed", { current: now });
    if (saidIsKey(said)) return fail("key_shaped");
    let got: { version: number }[];
    if (entry.row) got = await db.q(`update writing_prefs set removed = true, said = $3, by = $4, version = version + 1, updated_at = now() where id = $1 and user_id = $2 and version = $5 and not removed returning version::int`, [entry.row.id, userId, cleanSaid(said), by, v]);
    else got = await db.q(`insert into writing_prefs (user_id, area, key, pos, text, removed, said, by) values ($1, $2, $3, $4, null, true, $5, $6) on conflict do nothing returning version::int`, [userId, area, entry.def!.key, entry.pos, cleanSaid(said), by]);
    if (!got.length) { const cur = find((await state(userId, area)).entries, { id: entry.id }); return cur && !cur.entry.removed ? fail("changed", { current: shown(cur.entry, cur.n!) }) : fail("gone"); }
    return { ok: true, removed: { id: entry.id, n: hit.n!, text: now.text, version: got[0].version } };
  }

  /** Undo a delete: the item comes back at its old place. `version` is the one remove() answered. */
  async function restore(userId: string, area: Area, id: unknown, version: unknown, by: Who = "user"): Promise<{ ok: true; item: Item } | Fail> {
    const v = versionOf(version);
    if (v === null) return fail("version_required");
    const { entries, items } = await state(userId, area);
    const hit = find(entries, { id });
    if (!hit) return fail("not_found");
    if (!hit.entry.removed) return fail("changed", { current: shown(hit.entry, hit.n!) });
    if (hit.entry.row!.version !== v) return fail("changed");
    if (items.length >= MAX_ITEMS) return fail("list_full", { max: MAX_ITEMS });
    const got = await db.q(`update writing_prefs set removed = false, by = $3, version = version + 1, updated_at = now() where id = $1 and user_id = $2 and version = $4 and removed returning id::int`, [hit.entry.row!.id, userId, by, v]);
    if (!got.length) return fail("changed");
    const next = await state(userId, area);
    return { ok: true, item: next.items.find((i) => i.id === hit.entry.id)! };
  }

  /** The whole list back to the defaults. `undo` is the old list as it was (hand it to restoreAll() to put it back). */
  async function reset(userId: string, area: Area) {
    const { rows, entries } = await state(userId, area);
    const kept = rows.filter((r) => !r.removed);
    const dropped = { added: kept.filter((r) => !r.key).length, changed: kept.filter((r) => r.key && r.text !== null).length, removed: entries.filter((e) => e.removed && e.def).length };
    if (rows.length) await db.q("delete from writing_prefs where user_id = $1 and area = $2", [userId, area]);
    return { ok: true as const, defaults: DEFAULTS[area].length, dropped, unchanged: rows.length === 0, undo: rows };
  }

  /** Put a list back as `undo` of reset() gave it (every field is read again and checked as for a new item). */
  async function restoreAll(userId: string, area: Area, undo: unknown): Promise<{ ok: true; count: number } | Fail> {
    if (!Array.isArray(undo) || undo.length > MAX_ITEMS + DEFAULTS[area].length) return fail("bad_snapshot");
    const keys = new Set(DEFAULTS[area].map((x) => x.key));
    const rows: Row[] = [];
    for (const x of undo as Record<string, unknown>[]) {
      if (!x || typeof x !== "object") return fail("bad_snapshot");
      const key = x.key === null ? null : typeof x.key === "string" && keys.has(x.key) ? x.key : undefined;
      const by = x.by === "ai" ? "ai" : x.by === "user" ? "user" : null;
      if (key === undefined || !by || typeof x.removed !== "boolean" || !Number.isInteger(x.pos) || !Number.isInteger(x.version)) return fail("bad_snapshot");
      let text: string | null = null;
      if (x.text !== null) { const c = cleanText(x.text); if (!c.ok) return fail(c.code, { length: c.length }); text = c.text; }
      if (key === null && text === null) return fail("bad_snapshot");
      rows.push({ id: Number.isSafeInteger(x.id) ? (x.id as number) : 0, key, pos: x.pos as number, text, removed: x.removed, said: cleanSaid(x.said), by, version: Math.max(1, x.version as number), created_at: String(x.created_at ?? ""), updated_at: String(x.updated_at ?? "") });
    }
    const live = DEFAULTS[area].filter((x) => !rows.some((r) => r.key === x.key && r.removed)).length + rows.filter((r) => !r.key && !r.removed).length;
    if (live > MAX_ITEMS) return fail("list_full", { max: MAX_ITEMS });
    if (new Set(rows.filter((r) => r.key).map((r) => r.key)).size !== rows.filter((r) => r.key).length) return fail("bad_snapshot");
    await db.tx(async () => {
      await db.q("delete from writing_prefs where user_id = $1 and area = $2", [userId, area]);
      // each item keeps its number (a page that still holds "u35" finds it again), unless that number is somebody else's by now
      for (const r of rows) {
        const free = r.id > 0 && !(await db.q("select 1 from writing_prefs where id = $1", [r.id])).length;
        await db.q(`insert into writing_prefs (${free ? "id, " : ""}user_id, area, key, pos, text, removed, said, by, version, created_at, updated_at)
          values (${free ? "$12, " : ""}$1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce(nullif($10, '')::timestamptz, now()), coalesce(nullif($11, '')::timestamptz, now()))`,
          [userId, area, r.key, r.pos, r.text, r.removed, r.said, r.by, r.version, r.created_at, r.updated_at, ...(free ? [r.id] : [])]);
      }
    });
    return { ok: true, count: (await state(userId, area)).items.length };
  }

  /** What the writing AI is given: the English words of each item, in order (task get `writing`). */
  async function forAi(userId: string): Promise<Record<Area, string[]>> {
    return { resume: (await state(userId, "resume")).items.map((i) => i.text), answers: (await state(userId, "answers")).items.map((i) => i.text) };
  }

  /** The default items of a list the user has not changed or deleted: the app holds some of them itself while they stand (lib/agent.ts). */
  async function unchanged(userId: string, area: Area): Promise<Set<string>> {
    return new Set((await state(userId, area)).items.filter((i) => i.is_default).map((i) => i.id));
  }

  return { list, add, edit, remove, restore, reset, restoreAll, forAi, unchanged };
}
export type WritingStore = ReturnType<typeof writingStore>;
