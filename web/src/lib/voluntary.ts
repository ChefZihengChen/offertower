// The user's fixed answers to the voluntary self-identification questions of US application forms (gender, race,
// Hispanic or Latino, veteran or military status, disability, LGBTQ+), kept in profiles.onboarding.voluntary_answers. No imports and no
// server-only, so the profile page, the form rules (lib/form.ts) and the tests all read the same lists.
//
// Privacy (changed by the product owner on 2026-12-25: a user who sets up by talking should not have to change to the page for these): the user may answer them on the
// page or in the chat with their AI. What is said in the chat passes through that AI, so it says VOLUNTARY_NOTICE first, and every question can be declined.
// What is saved is never handed back to an AI (`profile get`, `task get`), whichever way it came in, and never written to a log or an event. A value
// that was never saved counts as "decline". They are used for one thing: filling in application forms.

type L = { zh: string; en: string };

/** Said by the user's AI before the first of these questions, and in the skill (.agents/skills/oj-start/cards.md) word for word. */
export const VOLUNTARY_NOTICE: L = {
  zh: "接下来是美国申请表最后常见的 6 道自愿题（性别、种族、是否拉丁裔、退伍军人、残障、LGBTQ+）。先说清楚：在这里答，答案会经过你正在用的 AI；存下来只在这台电脑上，只用来填申请表。每一题都可以选「不想回答」。不想让 AI 知道，就到网页上自己点，那样我看不到。",
  en: "Next are the 6 voluntary questions US forms often end with (gender, race, Hispanic or Latino, veteran, disability, LGBTQ+). To be clear: what you answer here passes through the AI you are using; it is then kept on this computer only and used only to fill in application forms. You can choose \"Prefer not to say\" for every one. If you would rather your AI did not know, click them on the web page instead: I cannot see those.",
};

export const VOLUNTARY_KEYS = ["gender", "race", "hispanic", "veteran", "disability", "lgbtq"] as const;
export type VoluntaryKey = (typeof VOLUNTARY_KEYS)[number];
export type VoluntaryAnswers = Record<VoluntaryKey, string>;

const DECLINE: L = { zh: "不愿透露", en: "Prefer not to say" };

/** Every question with its closed list of allowed values, in the order they are asked ("decline" first). */
export const VOLUNTARY: Record<VoluntaryKey, { label: L; values: Record<string, L> }> = {
  gender: { label: { zh: "性别", en: "Gender" }, values: {
    decline: DECLINE, female: { zh: "女", en: "Female" }, male: { zh: "男", en: "Male" }, non_binary: { zh: "非二元", en: "Non-binary" } } },
  race: { label: { zh: "种族", en: "Race" }, values: {
    // (East, South and Southeast Asian are Asian too: a form that only lists "Asian" gets "Asian"; one that splits it gets the user's own part)
    decline: DECLINE, asian: { zh: "亚裔", en: "Asian" }, east_asian: { zh: "东亚裔", en: "East Asian" }, south_asian: { zh: "南亚裔", en: "South Asian" },
    southeast_asian: { zh: "东南亚裔", en: "Southeast Asian" }, white: { zh: "白人", en: "White" }, black: { zh: "黑人或非裔", en: "Black or African American" },
    native_american: { zh: "美洲原住民或阿拉斯加原住民", en: "American Indian or Alaska Native" },
    pacific_islander: { zh: "夏威夷原住民或其他太平洋岛民", en: "Native Hawaiian or Other Pacific Islander" },
    two_or_more: { zh: "两个或以上种族", en: "Two or more races" } } },
  hispanic: { label: { zh: "是否西班牙裔或拉丁裔", en: "Hispanic or Latino" }, values: {
    decline: DECLINE, no: { zh: "不是", en: "No" }, yes: { zh: "是", en: "Yes" } } },
  veteran: { label: { zh: "是否退伍军人", en: "Veteran status" }, values: {
    // (never served is also "not a veteran"; "not a veteran" alone says nothing about active duty or the reserves)
    decline: DECLINE, never_served: { zh: "从没服过兵役", en: "Never served in the military" }, no: { zh: "不是退伍军人", en: "Not a veteran" },
    protected: { zh: "是受保护的退伍军人", en: "Protected veteran" } } },
  disability: { label: { zh: "是否有残障", en: "Disability" }, values: {
    decline: DECLINE, no: { zh: "没有，以前也没有", en: "No, and never had one" }, yes: { zh: "有，或以前有过", en: "Yes, or had one in the past" } } },
  lgbtq: { label: { zh: "是否属于 LGBTQ+ 群体", en: "Part of the LGBTQ+ community" }, values: {
    decline: DECLINE, no: { zh: "不是", en: "No" }, yes: { zh: "是", en: "Yes" } } },
};

export const VOLUNTARY_DEFAULTS: VoluntaryAnswers = { gender: "decline", race: "decline", hispanic: "decline", veteran: "decline", disability: "decline", lgbtq: "decline" };

const isKey = (k: string): k is VoluntaryKey => (VOLUNTARY_KEYS as readonly string[]).includes(k);
const allowed = (k: VoluntaryKey, v: unknown) => typeof v === "string" && Object.prototype.hasOwnProperty.call(VOLUNTARY[k].values, v);

/** The answers as stored, with "decline" for anything missing or not an allowed value (a stored value is never trusted). */
export function voluntaryOf(onboarding: unknown): VoluntaryAnswers {
  const stored = (onboarding && typeof onboarding === "object" ? (onboarding as Record<string, unknown>).voluntary_answers : null) as Record<string, unknown> | null;
  const out = { ...VOLUNTARY_DEFAULTS };
  if (stored && typeof stored === "object") for (const k of VOLUNTARY_KEYS) if (allowed(k, stored[k])) out[k] = stored[k] as string;
  return out;
}

/** A change (from the page, or from the user's AI with what the user said): an object with some of the keys. Returns the merged full set, or null when anything
 *  in it is not allowed (an unknown key or value refuses the whole change). The merge is done here, not in SQL: the
 *  database merges only the top level of onboarding, so a nested object would be replaced whole. */
export function mergeVoluntary(current: unknown, change: unknown): VoluntaryAnswers | null {
  if (!change || typeof change !== "object" || Array.isArray(change)) return null;
  const c = change as Record<string, unknown>;
  const keys = Object.keys(c);
  if (!keys.length) return null;
  const next = voluntaryOf(current);
  for (const k of keys) {
    if (!isKey(k) || !allowed(k, c[k])) return null;
    next[k] = c[k] as string;
  }
  return next;
}
