// The words of the page that shows what a run changed (/changes/<run>): each stored value as lines a person can read, before and after.
// The values come from the user's own data (lib/guard/core.ts changesOf); nothing here is ever written to the AI log. Pure functions.
import { stageName } from "../app/track/track-text.ts";
import { CATS } from "../lib/answers.ts";
import type { Locale } from "../lib/i18n.ts";
import { DEGREE, FUNCTION, PLACES, SEEKING, VISA } from "../lib/labels.ts";
import { fieldName, placeName, type T } from "./guard-text.ts";
import { HOUSEKEEPING } from "./log-text.ts";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "");
const join = (...v: unknown[]) => v.map(str).filter(Boolean).join(" · ");
const span = (a: unknown, b: unknown) => [str(a), str(b)].filter(Boolean).join(" – ");

/** A resume (base or tailored) line by line, in the order it is printed. */
export function resumeLines(v: unknown): string[] {
  const r = obj(v), out: string[] = [];
  const bullets = (list: unknown) => arr(list).map((b) => str(typeof b === "string" ? b : obj(b).text)).filter(Boolean).map((s) => `• ${s}`);
  for (const e of arr(r.education).map(obj)) out.push(join(e.school, e.degree, e.location, span(e.start, e.end)), ...arr(e.details).map(str));
  for (const e of arr(r.experience).map(obj)) out.push(join(e.org, e.title, e.location, span(e.start, e.end)), ...bullets(e.bullets));
  for (const e of arr(r.projects).map(obj)) out.push(join(e.name, e.link, span(e.start, e.end)), ...bullets(e.bullets));
  for (const e of arr(r.publications).map(obj)) out.push(str(e.text));
  for (const e of arr(r.skills).map(obj)) out.push([str(e.category), arr(e.items).map(str).filter(Boolean).join(", ")].filter(Boolean).join(": "));
  return out.filter(Boolean);
}
/** Every piece of text in a small value (the resume's header), one a line. */
const leaves = (v: unknown): string[] => (typeof v === "string" || typeof v === "number" ? [str(v)] : Array.isArray(v) ? v.flatMap(leaves) : Object.values(obj(v)).flatMap(leaves)).filter(Boolean);

/** One stored value as lines, [] for an empty one; null for a column whose value means nothing to a person (counters, codes, stamps): it is
 *  then only named. */
export function valueLines(t: T, locale: Locale, table: string, column: string, v: unknown): string[] | null {
  const label = (m: Record<string, { zh: string; en: string }>, k: unknown) => m[str(k)]?.[locale] ?? str(k).replaceAll("_", " ");
  const one = (s: string) => (s ? [s] : []);
  switch (`${table}.${column}`) {
    case "profiles.visa_status": return one(label(VISA, v));
    case "profiles.degree": return one(label(DEGREE, v));
    case "profiles.seeking": return one(label(SEEKING, v));
    case "profiles.target_roles": return arr(v).map((k) => label(FUNCTION, k));
    case "profiles.target_places": return arr(v).map((k) => label(PLACES, k));
    case "profiles.resume_header": return leaves(v);
    case "profiles.needs_sponsor": case "profiles.show_no_sponsor": return typeof v === "boolean" ? [v ? t("是", "Yes") : t("否", "No")] : [];
    case "profiles.display_name": case "profiles.school": case "profiles.major": case "profiles.grad_date": return one(str(v));
    case "facts.content": { const c = obj(v); return [str(c.statement), join(c.org, c.role, span(c.start, c.end))].filter(Boolean); }
    case "base_resumes.content": case "packs.resume": return resumeLines(v);
    case "packs.answers": return arr(v).map(obj).filter((a) => str(a.value)).map((a) => `${str(obj(a.label)[locale]) || str(a.key)}${t("：", ": ")}${str(a.value)}`);
    case "cards.stage": case "card_updates.to_stage": return v ? one(stageName(t, v as Parameters<typeof stageName>[1])) : [];
    case "cards.decision": return one({ want: t("要投", "To apply"), skip: t("不合适", "Not a fit"), saved: t("收藏", "Saved") }[str(v)] ?? "");
    case "cards.applied_at": return one(str(v).slice(0, 10));
    case "cards.note": case "cards.next_step": case "cards.due_on": case "card_updates.summary": case "card_updates.email_subject": case "writing_prefs.text": case "answer_memory.answer": return one(str(v));
    case "cards.custom": { const c = obj(v); return [join(c.company, c.title), str(c.location)].filter(Boolean); }
    case "answer_memory.key": return one(CATS.find((c) => c.key === v)?.name[locale] ?? "");
    default: return null;
  }
}

/** The name over one pair of columns. */
export function cellName(t: T, table: string, column: string): string {
  switch (`${table}.${column}`) {
    case "packs.resume": return t("简历", "Resume");
    case "packs.answers": return t("申请表答案", "Form answers");
    case "facts.content": return t("经历", "Experience");
    case "base_resumes.content": return t("底稿简历", "Base resume");
    case "cards.applied_at": return t("投递日期", "Date applied");
    case "cards.note": return t("备注", "Note");
    case "cards.next_step": return t("下一步", "Next step");
    case "cards.due_on": return t("截止日", "Due date");
    case "cards.stage": case "card_updates.to_stage": return t("投递进度", "Application status");
    case "cards.decision": return t("要不要投", "Whether to apply");
    case "cards.custom": return t("岗位", "Job");
    case "card_updates.summary": return t("邮件说了什么", "What the email said");
    case "card_updates.email_subject": return t("邮件标题", "Email subject");
    case "answer_memory.key": return t("哪一类问题", "Kind of question");
    case "answer_memory.answer": return t("答案", "Answer");
    case "writing_prefs.text": return t("写法要求", "Writing item");
  }
  return (table === "profiles" && fieldName(t, column)) || placeName(t, table, column);
}

export type Line = { text: string; mark: "same" | "gone" | "new" };
/** The two sides line by line: a line that is only on one side is marked. */
export function sides(before: string[], after: string[]): { before: Line[]; after: Line[] } {
  const a = new Set(before), b = new Set(after);
  return { before: before.map((text) => ({ text, mark: b.has(text) ? "same" : "gone" })), after: after.map((text) => ({ text, mark: a.has(text) ? "same" : "new" })) };
}

type Cell = { column: string; before: unknown; after: unknown; state: "same" | "later" | "gone" };
export type Change = { table: string; kind: "insert" | "update" | "delete"; cells: Cell[] };
export type Pair = { name: string; before: Line[]; after: Line[]; state: Cell["state"] };
export type Block = { title: string; kind: Change["kind"]; state: Cell["state"]; pairs: Pair[] };
/** What the page draws for one write: a block for each thing with something to read, and the names of what else moved along. */
export function blocksOf(t: T, locale: Locale, changes: Change[]): { blocks: Block[]; also: string[] } {
  const blocks: Block[] = [], also = new Set<string>();
  for (const c of changes) {
    const pairs: Pair[] = [];
    if (!HOUSEKEEPING.includes(c.table)) for (const x of c.cells) {
      const b = valueLines(t, locale, c.table, x.column, x.before), a = valueLines(t, locale, c.table, x.column, x.after);
      if (!b || !a) { if (c.kind === "update" && (c.table !== "profiles" || fieldName(t, x.column))) also.add(placeName(t, c.table, x.column)); continue; }
      if (!b.length && !a.length) continue;
      pairs.push({ name: cellName(t, c.table, x.column), ...sides(b, a), state: x.state });
    }
    if (pairs.length) blocks.push({ title: placeName(t, c.table, c.table === "profiles" ? null : c.kind === "update" ? c.cells[0]?.column : null), kind: c.kind, state: pairs.some((p) => p.state === "gone") ? "gone" : pairs.some((p) => p.state === "later") ? "later" : "same", pairs });
    else if (c.kind !== "update" || !c.cells.length || HOUSEKEEPING.includes(c.table)) also.add(placeName(t, c.table));
  }
  for (const b of blocks) { also.delete(b.title); b.title = b.title.charAt(0).toUpperCase() + b.title.slice(1); }   // (a heading: the English names begin small)
  return { blocks, also: [...also] };
}

export const clearedText = (t: T) => t("改之前的内容已清掉（只留 30 天）。", "What was there before has been cleared (it is kept for 30 days).");
export const laterText = (t: T) => t("后来又改过，这里是现在的样子。", "It was changed again later; this is how it is now.");
export const goneText = (t: T) => t("这一项现在已经没有了。", "This is no longer there.");
export const takenBackText = (t: T) => t("这次改动已经撤回，所以「现在」就是改之前的样子。", "This change was taken back, so \"now\" is how it was before.");
