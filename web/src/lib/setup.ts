// What is still open in setting up, for the one-question-at-a-time onboarding page, the reminders on "我的档案" and "设置", and the user's own AI
// (`profile get` → setup_left). One list, so the three never disagree on what is left and nothing is asked twice: what the user answered (on the
// page or through their AI) is done everywhere, and what they skipped is not asked again, only reminded of where it can still be filled in.
// No imports but plain .ts files, so a plain Node test can load it.
import { applyAuthChosen } from "./apply-auth.ts";
import { headerReady, type RequiredInput } from "./required.ts";
import { VOLUNTARY_KEYS } from "./voluntary.ts";
import { plan, type InterviewState } from "./interview.ts";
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

/** What a question is marked with in profiles.onboarding.setup: "skip" = later (reminded on the profile or settings page), "self" = the user chose to answer
 *  it themselves on each form (an answer: never reminded), "done" = looked through and left as it is (the questions that have no single value of their own). */
export type SetupMark = "skip" | "self" | "done";

/** The parts onboarding goes through, in order: the page shows them as its steps, the chat follows the same order. */
export type SetupPart = "resume" | "looking" | "stories" | "forms" | "settings";

/** Every question onboarding asks, in the order it asks them. `to` is where it can be answered later; `required` ones decide what the job library
 *  shows (they are reminded until answered, a skip only stops them being asked again); the rest are reminded until answered or chosen "self". */
export const SETUP: { key: string; to: string; required?: boolean; ai?: boolean; part: SetupPart; name: L }[] = [
  { key: "facts", part: "resume", to: "/profile#facts", required: true, name: { zh: "你的经历（读旧简历，或者跟 AI 聊）", en: "Your experience (from your old resume, or by talking to your AI)" } },
  { key: "visa_status", part: "looking", to: "/profile#conditions", required: true, ai: true, name: { zh: "现在的身份", en: "Your current status" } },
  { key: "f1_work", part: "looking", to: "/profile#f1-work", required: true, ai: true, name: { zh: "CPT 或 OPT 批没批", en: "Whether your CPT or OPT is approved" } },
  // after the status: on F-1 a form's sponsorship question follows the status, and this only decides which jobs the library leaves out
  { key: "needs_sponsor", part: "looking", to: "/profile#conditions", required: true, ai: true, name: { zh: "要不要公司担保", en: "Whether you need sponsorship" } },
  { key: "grad_date", part: "looking", to: "/profile#conditions", required: true, ai: true, name: { zh: "毕业时间", en: "Graduation date" } },
  { key: "seeking", part: "looking", to: "/profile#conditions", ai: true, name: { zh: "找实习还是全职", en: "Internship or full-time" } },
  { key: "target_roles", part: "looking", to: "/profile#conditions", required: true, ai: true, name: { zh: "想做的方向", en: "Directions you want" } },
  { key: "target_places", part: "looking", to: "/profile#conditions", required: true, ai: true, name: { zh: "想去的地方", en: "Places you want" } },
  { key: "resume_header", part: "looking", to: "/profile#header", required: true, ai: true, name: { zh: "简历抬头（英文姓名、邮箱、电话）", en: "Resume header (name, email, phone)" } },
  // the experiences told in enough detail (lib/interview.ts): asked in the chat or on the page, both from one plan
  { key: "stories", part: "stories", to: "/onboarding", ai: true, name: { zh: "把经历讲细（简历和求职信都靠它）", en: "Your experience in detail (what resumes and letters are written from)" } },
  { key: "base_resume", part: "stories", to: "/profile#resume", required: true, name: { zh: "第一份底稿简历", en: "Your first base resume" } },
  { key: "salary", part: "forms", to: "/settings#your-answers", ai: true, name: { zh: "期望薪资怎么填", en: "How expected pay is filled in" } },
  { key: "start_date", part: "forms", to: "/settings#your-answers", ai: true, name: { zh: "最早什么时候能到岗", en: "Earliest start date" } },
  { key: "relocate", part: "forms", to: "/settings#your-answers", ai: true, name: { zh: "愿不愿意为工作搬家", en: "Willing to relocate" } },
  { key: "return_school", part: "forms", to: "/settings#your-answers", ai: true, name: { zh: "实习后回不回学校", en: "Back to school after the internship" } },
  { key: "work_prefs", part: "forms", to: "/settings#your-answers", ai: true, name: { zh: "出差、周末、远程这些能不能接受", en: "Travel, weekends, remote and the like" } },
  // the voluntary questions: asked in the chat too (product owner, 2026-12-25), after one sentence on who sees the answer (lib/voluntary.ts VOLUNTARY_NOTICE)
  ...VOLUNTARY_KEYS.map((k) => ({ key: `voluntary.${k}`, part: "forms" as const, to: "/settings#form-answers", ai: true, name: VOLUNTARY_NAMES[k] })),
  // only the user sets it, on the page (lib/profile-save.ts refuses it from the AI)
  { key: "apply_auth", ai: true, part: "settings", to: "/settings#apply-auth", name: { zh: "投递授权（只生成材料，还是也替你填表）", en: "What you let it do (materials only, or fill forms too)" } },
  // the settings that have a sensible start: shown together once, "leave them like this" or change one
  { key: "prefs", part: "settings", to: "/settings", ai: true, name: { zh: "其余的设置看一眼", en: "A look at the other settings" } },
];

export const SETUP_KEYS = SETUP.map((s) => s.key);
export const isSetupKey = (k: unknown): k is string => typeof k === "string" && SETUP_KEYS.includes(k);

const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** The marks as stored (profiles.onboarding.setup), keeping only keys and values that are known. */
export function setupMarks(onboarding: unknown): Record<string, SetupMark> {
  const s = obj(obj(onboarding).setup), out: Record<string, SetupMark> = {};
  for (const [k, v] of Object.entries(s)) if (isSetupKey(k) && (v === "skip" || v === "self" || v === "done")) out[k] = v;
  return out;
}

/** The questions the user may choose to answer on each form themselves ("self"): the form answers. Anything else is answered or skipped. */
export const SELF_KEYS: readonly string[] = ["salary", "start_date", "relocate", "return_school"];

/** The questions that are settled by having been looked at ("done"). */
export const DONE_KEYS: readonly string[] = ["work_prefs", "prefs"];

/** A change to the marks: { key: "skip" | "self" | "done" | null } (null takes the mark off). The merged set, or null when anything in it is unknown
 *  (nothing is saved then). Merged here because the database merges only the top level of onboarding. */
export function mergeSetup(onboarding: unknown, change: unknown): Record<string, SetupMark> | null {
  const c = obj(change);
  if (!Object.keys(c).length || change !== c) return null;
  const next = setupMarks(onboarding);
  for (const [k, v] of Object.entries(c)) {
    if (!isSetupKey(k) || !(v === "skip" || v === null || (v === "self" && SELF_KEYS.includes(k)) || (v === "done" && DONE_KEYS.includes(k)))) return null;
    if (v === null) delete next[k];
    else next[k] = v;
  }
  return next;
}

/** The voluntary questions the user answered, one by one (profiles.onboarding.voluntary_set). Answers saved before the list was kept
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
  /** the experiences are told in enough detail, or the user said that is enough (lib/interview.ts plan().complete) */
  told?: boolean;
  /** the graduation month an education fact gives (YYYY-MM), offered on the page; never saved without the user's click */
  grad_hint?: string | null;
  /** the saved answers to the common form questions: key → answered */
  answers: Record<string, boolean>;
  /** looking for an internship (or both): the return-to-school question applies */
  interns: boolean;
};

const WORK_PREF_KEYS = ["onsite", "remote", "travel", "weekend_work", "night_shift", "part_time"];

/** Are the experiences told in enough detail? (Nothing on file: nothing is told.) */
export const toldEnough = (facts: Parameters<typeof plan>[0], onboarding: unknown) => facts.length > 0 && plan(facts, (obj(onboarding).interview ?? {}) as InterviewState).complete;

const empty = (v: unknown) => v === null || v === undefined || v === "" || (Array.isArray(v) && v.length === 0);

/** Is this question settled: answered, or (for an optional one) chosen to be answered on each form? A question that does not apply (CPT or OPT
 *  for someone not on F-1, back to school for a full-time search) counts as settled. */
export function settled(key: string, i: SetupInput): boolean {
  const p = i.profile, marks = setupMarks(p.onboarding);
  if ((marks[key] === "self" && SELF_KEYS.includes(key)) || (marks[key] === "done" && DONE_KEYS.includes(key))) return true;
  switch (key) {
    case "facts": return i.facts > 0;
    case "base_resume": return i.base;
    case "stories": return !!i.told;
    // answered one by one on the settings page: nothing left to ask in one go
    case "work_prefs": return WORK_PREF_KEYS.every((k) => !!i.answers[k]);
    // (someone set up before 2026-12-25 has used the settings as they are)
    case "prefs": return (obj(obj(obj(p.onboarding).interview).sections) as { target_check?: boolean }).target_check === true;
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

/** Nobody is reminded of these: they have a sensible start (internship or full-time follows the graduation date; the other settings are fine as they come). */
const NOT_REMINDED = ["seeking", "prefs"];

/** What is still open, in the order onboarding asks it. `skipped`: the user passed it by once, so it is not asked again, only reminded of.
 *  The voluntary questions come as one item for each. `asking`: for whoever asks the questions, with the ones nobody is reminded of. */
export function setupLeft(i: SetupInput, asking = false): LeftItem[] {
  const marks = setupMarks(i.profile.onboarding);
  return SETUP.filter((s) => (asking || !NOT_REMINDED.includes(s.key)) && !settled(s.key, i)).map((s) => ({
    key: s.key, to: s.to, where: s.to.startsWith("/settings") ? "settings" : "profile", required: !!s.required, skipped: marks[s.key] === "skip", ai: !!s.ai, name: s.name,
  }));
}

/** "Don't remind me of the optional ones" (profiles.onboarding.setup_hush): the reminders then keep only what the job library or a resume needs. */
export const setupHushed = (onboarding: unknown) => obj(onboarding).setup_hush === true;
