// What is still open in setting up, for the one-question-at-a-time onboarding page, the reminders on "我的档案" and "设置", and the user's own AI
// (`profile get` → setup_left). One list, so the three never disagree on what is left and nothing is asked twice: what the user answered (on the
// page or through their AI) is done everywhere, and what they skipped is not asked again, only reminded of where it can still be filled in.
// No imports but plain .ts files, so a plain Node test can load it.
import { applyAuthChosen } from "./apply-auth.ts";
import { headerReady, type RequiredInput } from "./required.ts";
import { VOLUNTARY_KEYS } from "./voluntary.ts";
import { f1WorkMissing } from "./work-auth.ts";

type L = { zh: string; en: string };

const VOLUNTARY_NAMES: Record<string, L> = {
  gender: { zh: "自愿题：性别", en: "Voluntary: gender" },
  race: { zh: "自愿题：种族", en: "Voluntary: race" },
  hispanic: { zh: "自愿题：是否西班牙裔或拉丁裔", en: "Voluntary: Hispanic or Latino" },
  veteran: { zh: "自愿题：是否退伍军人", en: "Voluntary: veteran status" },
  disability: { zh: "自愿题：是否有残障", en: "Voluntary: disability" },
  lgbtq: { zh: "自愿题：是否属于 LGBTQ+", en: "Voluntary: LGBTQ+" },
};

/** What a skipped question is marked with in profiles.onboarding.setup: "skip" = later (reminded on the profile or settings page), "self" = the
 *  user chose to answer it themselves on each form (an answer: never reminded). */
export type SetupMark = "skip" | "self";

/** Every question onboarding asks, in the order it asks them. `to` is where it can be answered later; `required` ones decide what the job library
 *  shows (they are reminded until answered, a skip only stops them being asked again); the rest are reminded until answered or chosen "self". */
export const SETUP: { key: string; to: string; required?: boolean; ai?: boolean; name: L }[] = [
  { key: "facts", to: "/profile#facts", required: true, name: { zh: "你的经历（读旧简历，或者跟 AI 聊）", en: "Your experience (from your old resume, or by talking to your AI)" } },
  { key: "needs_sponsor", to: "/profile#conditions", required: true, ai: true, name: { zh: "要不要公司担保", en: "Whether you need sponsorship" } },
  { key: "visa_status", to: "/profile#conditions", required: true, ai: true, name: { zh: "现在的身份", en: "Your current status" } },
  { key: "f1_work", to: "/profile#f1-work", required: true, ai: true, name: { zh: "CPT 或 OPT 批没批", en: "Whether your CPT or OPT is approved" } },
  { key: "grad_date", to: "/profile#conditions", required: true, ai: true, name: { zh: "毕业时间", en: "Graduation date" } },
  { key: "seeking", to: "/profile#conditions", ai: true, name: { zh: "找实习还是全职", en: "Internship or full-time" } },
  { key: "target_roles", to: "/profile#conditions", required: true, ai: true, name: { zh: "想做的方向", en: "Directions you want" } },
  { key: "target_places", to: "/profile#conditions", required: true, ai: true, name: { zh: "想去的地方", en: "Places you want" } },
  { key: "resume_header", to: "/profile#header", required: true, ai: true, name: { zh: "简历抬头（英文姓名和邮箱）", en: "Resume header (name and email)" } },
  { key: "salary", to: "/settings#your-answers", ai: true, name: { zh: "期望薪资怎么填", en: "How expected pay is filled in" } },
  { key: "start_date", to: "/settings#your-answers", ai: true, name: { zh: "最早什么时候能到岗", en: "Earliest start date" } },
  { key: "relocate", to: "/settings#your-answers", ai: true, name: { zh: "愿不愿意为工作搬家", en: "Willing to relocate" } },
  { key: "return_school", to: "/settings#your-answers", ai: true, name: { zh: "实习后回不回学校", en: "Back to school after the internship" } },
  // the voluntary questions are the user's alone: only the page asks them, the AI never sees them (lib/voluntary.ts)
  ...VOLUNTARY_KEYS.map((k) => ({ key: `voluntary.${k}`, to: "/settings#form-answers", name: VOLUNTARY_NAMES[k] })),
  // only the user sets it, on the page (lib/profile-save.ts refuses it from the AI)
  { key: "apply_auth", to: "/settings#apply-auth", name: { zh: "投递授权（只生成材料，还是也替你填表）", en: "What you let it do (materials only, or fill forms too)" } },
  { key: "base_resume", to: "/profile#resume", required: true, name: { zh: "第一份底稿简历（你的 AI 写）", en: "Your first base resume (written by your AI)" } },
];

export const SETUP_KEYS = SETUP.map((s) => s.key);
export const isSetupKey = (k: unknown): k is string => typeof k === "string" && SETUP_KEYS.includes(k);

const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The marks as stored (profiles.onboarding.setup), keeping only keys and values that are known. */
export function setupMarks(onboarding: unknown): Record<string, SetupMark> {
  const s = obj(obj(onboarding).setup), out: Record<string, SetupMark> = {};
  for (const [k, v] of Object.entries(s)) if (isSetupKey(k) && (v === "skip" || v === "self")) out[k] = v;
  return out;
}

/** A change to the marks: { key: "skip" | "self" | null } (null takes the mark off). The merged set, or null when anything in it is unknown
 *  (nothing is saved then). Merged here because the database merges only the top level of onboarding. */
/** The questions the user may choose to answer on each form themselves ("self"): the form answers. Anything else is answered or skipped. */
export const SELF_KEYS: readonly string[] = ["salary", "start_date", "relocate", "return_school"];

export function mergeSetup(onboarding: unknown, change: unknown): Record<string, SetupMark> | null {
  const c = obj(change);
  if (!Object.keys(c).length || change !== c) return null;
  const next = setupMarks(onboarding);
  for (const [k, v] of Object.entries(c)) {
    if (!isSetupKey(k) || !(v === "skip" || v === null || (v === "self" && SELF_KEYS.includes(k)))) return null;
    if (v === null) delete next[k];
    else next[k] = v;
  }
  return next;
}

/** The voluntary questions the user answered on the page, one by one (profiles.onboarding.voluntary_set). Answers saved before the list was kept
 *  count as all answered: the user went through the section then. */
export function voluntaryAnswered(onboarding: unknown): string[] {
  const o = obj(onboarding), list = o.voluntary_set;
  if (Array.isArray(list)) return list.filter((k): k is string => typeof k === "string" && (VOLUNTARY_KEYS as readonly string[]).includes(k));
  return o.voluntary_answers && typeof o.voluntary_answers === "object" ? [...VOLUNTARY_KEYS] : [];
}

export type SetupProfile = RequiredInput & { visa_status: string | null; seeking?: string | null; onboarding?: unknown };
export type SetupInput = {
  profile: SetupProfile;
  facts: number;
  base: boolean;
  /** the graduation month an education fact gives (YYYY-MM), offered on the page; never saved without the user's click */
  grad_hint?: string | null;
  /** the saved answers to the common form questions: key → answered */
  answers: Record<string, boolean>;
  /** looking for an internship (or both): the return-to-school question applies */
  interns: boolean;
};

const empty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

/** Is this question settled: answered, or (for an optional one) chosen to be answered on each form? A question that does not apply (CPT or OPT
 *  for someone not on F-1, back to school for a full-time search) counts as settled. */
export function settled(key: string, i: SetupInput): boolean {
  const p = i.profile, marks = setupMarks(p.onboarding);
  if (marks[key] === "self" && SELF_KEYS.includes(key)) return true;
  switch (key) {
    case "facts": return i.facts > 0;
    case "base_resume": return i.base;
    case "f1_work": return !f1WorkMissing(p.visa_status, p.onboarding);
    case "resume_header": return headerReady(p.resume_header);
    case "needs_sponsor": case "visa_status": case "grad_date": case "target_roles": case "target_places": case "seeking":
      return !empty((p as Record<string, unknown>)[key]);
    case "return_school": return !i.interns || !!i.answers[key];
    case "salary": case "start_date": case "relocate": return !!i.answers[key];
    case "apply_auth": return applyAuthChosen(p.onboarding);
    default: return key.startsWith("voluntary.") ? voluntaryAnswered(p.onboarding).includes(key.slice("voluntary.".length)) : true;
  }
}

export type LeftItem = { key: string; to: string; where: "profile" | "settings"; required: boolean; skipped: boolean; ai: boolean; name: L };

/** What is still open, in the order onboarding asks it. `skipped`: the user passed it by once, so it is not asked again, only reminded of.
 *  The voluntary questions come as one item for each, and "seeking" (it has a default from the graduation date) is never reminded of. */
export function setupLeft(i: SetupInput): LeftItem[] {
  const marks = setupMarks(i.profile.onboarding);
  return SETUP.filter((s) => s.key !== "seeking" && !settled(s.key, i)).map((s) => ({
    key: s.key, to: s.to, where: s.to.startsWith("/settings") ? "settings" : "profile", required: !!s.required, skipped: marks[s.key] === "skip", ai: !!s.ai, name: s.name,
  }));
}

/** "Don't remind me of the optional ones" (profiles.onboarding.setup_hush): the reminders then keep only what the job library or a resume needs. */
export const setupHushed = (onboarding: unknown) => obj(onboarding).setup_hush === true;
