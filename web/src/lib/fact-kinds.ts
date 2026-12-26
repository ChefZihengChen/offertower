// The kinds a fact can have, and the names a user may give a kind of their own (kind "other" with a `category`). No imports but
// one plain file, so a plain Node test can load it. Used by the page's own changes (app/api/facts), the AI's (lib/agent.ts `facts add`,
// `facts edit`) and what prints a plain resume.
import { untag } from "./interview.ts";

export const FACT_KINDS = ["education", "experience", "accomplishment", "project", "skill", "publication", "award", "language", "other"] as const;
export const MAX_CATEGORY = 20;

// The names a user may type for a kind that already exists (Chinese or English, singular or plural, any case): such a name is that kind, not a new one.
const NAMES: Record<string, string[]> = {
  education: ["education", "教育"], experience: ["experience", "经历", "工作", "工作经历", "实习", "work", "work experience", "internship", "internships"], accomplishment: ["accomplishment", "accomplishments", "achievement", "achievements", "成果"],
  project: ["project", "projects", "项目"], publication: ["publication", "publications", "论文发表", "论文"], award: ["award", "awards", "奖项", "获奖"],
  skill: ["skill", "skills", "技能"], language: ["language", "languages", "语言"], other: ["other", "其他"],
};
const key = (s: string) => s.trim().toLowerCase();

/** The kind a typed name stands for, or null when it is a name of the user's own. */
export const kindNamed = (name: string): string | null => Object.entries(NAMES).find(([, names]) => names.includes(key(name)))?.[0] ?? null;

/** What a person typed as a category name: no prompt tags, one line, no spaces at the ends. */
export const categoryText = (v: unknown) => (typeof v === "string" ? untag(v).replace(/\s+/g, " ").trim() : "");

export type Resolved = { ok: true; kind: string; category: string | null } | { ok: false; code: "category_too_long" };
/** The kind and the user's own category name a fact is kept under. `own`: the names this user has used before (their spelling is kept).
 *  No name: the kind as given. A name that is a kind's own name (in either language): that kind. Otherwise kind "other" with the name. */
export function resolveCategory(kind: string, name: unknown, own: string[] = []): Resolved {
  const text = categoryText(name);
  const base = (FACT_KINDS as readonly string[]).includes(kind) ? kind : "other";
  if (!text) return { ok: true, kind: base, category: null };
  if (Array.from(text).length > MAX_CATEGORY) return { ok: false, code: "category_too_long" };
  const fixed = kindNamed(text);
  if (fixed) return { ok: true, kind: fixed, category: null };
  return { ok: true, kind: "other", category: own.find((o) => key(o) === key(text)) ?? text };
}

// Why the user wants this kind of work, in their own words (asked once in onboarding: lib/interview.ts "motivation"). Kept as a fact of a kind of its own, so
// that a cover letter or a "why" answer can rest on it like on any other fact; it is never printed on a resume (lib/resume.ts check).
export const MOTIVATION = { zh: "求职动机", en: "Motivation" } as const;
export const isMotivation = (f: { content: { category?: string | null } }) => /^(求职动机|motivation)$/i.test((f.content.category ?? "").trim());
