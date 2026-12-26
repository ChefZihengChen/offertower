"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { option } from "@/components/ui";
import { tell } from "@/app/apply/batch-store";
import { tFor, type Locale } from "@/lib/i18n";
import { APPLY_AUTH, APPLY_AUTH_UPLOAD_NOTE, defaultSeeking, errorText, FUNCTION, PLACES, SEEKING, send, VISA, type Seeking } from "@/lib/labels";
import { applyAuth } from "@/lib/apply-auth";
import { ROLE_GROUPS } from "@/lib/role-groups";
import { WORK_PREFS } from "@/lib/answers";
import { SETUP, setupLeft, setupMarks, settled, type SetupInput, type SetupPart, type SetupProfile } from "@/lib/setup";
import { draftText, Rule, salaryBody, salaryDraft, type SalaryDraft } from "@/components/SalaryFields";
import { VOLUNTARY, VOLUNTARY_KEYS, type VoluntaryKey } from "@/lib/voluntary";
import type { ResumeHeader } from "@/lib/types";
import { HeaderForm } from "./Onboarding";

// The questions with a set of answers, one at a time (product owner, 2026-12-25: "一次一道题，能点一下进行选择的就点着选"). Most are one click: the answer is saved
// at once and the next question comes. Before each question the page reads what is answered now, so one the user's AI just asked in the chat (or
// that was answered in another window) is not asked again. "Skip" marks it (profiles.onboarding.setup = skip): it is not asked again, here or by the
// AI, and the profile and settings pages remind of it with a link. Nothing here makes anything up: every value is one the user clicked or typed.
// `parts`: which of them, by the step of the page they belong to (lib/setup.ts SETUP[].part); the experience itself is StoryStep.tsx.

/** The questions asked one by one, in order: what they look for, then what forms ask, then the settings. */
const ASKED_PARTS: SetupPart[] = ["looking", "forms", "settings"];
const askedIn = (parts: readonly SetupPart[] = ASKED_PARTS) => SETUP.filter((s) => ASKED_PARTS.includes(s.part) && parts.includes(s.part)).map((s) => s.key);

export type WizardState = { profile: SetupProfile; facts: number; base: boolean; interns: boolean; grad_hint?: string | null; told?: boolean;
  answers: { key: string; set: boolean; version: number }[] };

const asInput = (s: WizardState): SetupInput => ({ profile: s.profile, facts: s.facts, base: s.base, interns: s.interns, told: s.told,
  answers: Object.fromEntries(s.answers.map((a) => [a.key, a.set])) });

/** The next question to ask: the first one that is neither settled nor passed by (on this visit or before). */
export function nextQuestion(s: WizardState, passed: string[] = [], parts?: readonly SetupPart[]): string | null {
  const i = asInput(s), marks = setupMarks(s.profile.onboarding);
  return askedIn(parts).find((k) => !settled(k, i) && marks[k] !== "skip" && !passed.includes(k)) ?? null;
}

const isVoluntaryKey = (k: string) => k.startsWith("voluntary.");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** A day typed in the date box (2027-06-01) as forms read it: "June 1, 2027". */
const dayText = (d: string) => { const [y, m, dd] = d.split("-").map(Number); return y && m && dd ? `${MONTHS[m - 1]} ${dd}, ${y}` : ""; };

export function Wizard({ locale, initial, zoneFirst, onState, parts, onNext, nextWords, contact }: { locale: Locale; initial: WizardState; zoneFirst: string | null; onState?: (s: WizardState) => void;
  parts: readonly SetupPart[]; onNext?: () => void; nextWords?: string; contact?: ResumeHeader }) {
  const t = tFor(locale);
  const [s, setS] = useState(initial);
  const [passed, setPassed] = useState<string[]>([]);          // skipped on this visit (marked on the server too)
  const [back, setBack] = useState<string[]>([]);              // the questions shown before this one, for "Back"
  const [shown, setShown] = useState<string | null>(() => nextQuestion(initial, [], parts));
  const [said, setSaid] = useState("");                        // what was just recorded, said above the next question
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const zone = useRef(zoneFirst);                              // "device": the device's time zone goes with the first save of a new user, once
  const top = useRef<HTMLDivElement>(null);
  const revisit = useRef(false);                               // gone back to an answered question on purpose: not moved on from it by itself

  const update = useCallback((n: WizardState) => { setS(n); onState?.(n); }, [onState]);
  /** What is answered now (the AI may have asked something in the chat meanwhile). */
  const fresh = useCallback(async (): Promise<WizardState> => {
    try {
      const r = await fetch("/api/onboarding/state", { cache: "no-store" });
      if (r.ok) { const n = (await r.json()) as WizardState; update(n); return n; }
    } catch { /* the page goes on with what it has */ }
    return s;
  }, [s, update]);
  // coming back to the page (from the chat, another tab): what the AI asked meanwhile is not asked here again
  const catchUp = useCallback(() => void fresh().then((n) => { if (!revisit.current) setShown((k) => (k && settled(k, asInput(n)) ? nextQuestion(n, passed, parts) : k)); }), [fresh, passed, parts]);
  useEffect(() => {
    const on = () => { if (document.visibilityState === "visible") catchUp(); };
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, [catchUp]);
  // opened after waiting on step 2: what the AI asked in the chat meanwhile is not asked here (the page's state is from when it was loaded)
  const opened = useRef(false);
  useEffect(() => { if (!opened.current) { opened.current = true; catchUp(); } }, [catchUp]);

  async function go(from: string | null, words: string, extraPassed: string[] = []) {
    const n = await fresh();
    revisit.current = false;
    const p = [...passed, ...extraPassed];
    setPassed(p);
    if (from) setBack((b) => [...b, from]);
    setSaid(words);
    setShown(nextQuestion(n, p, parts));
    setErr("");
    top.current?.scrollIntoView({ block: "nearest" });
  }

  /** Save part of the profile (the first save of a new user also takes the device's time zone and the language being read). */
  async function saveProfile(key: string, body: Record<string, unknown>, words: string) {
    setBusy(true);
    setErr("");
    const tz = zone.current === "device" ? Intl.DateTimeFormat().resolvedOptions().timeZone || null : zone.current;
    const extra = tz ? { timezone: tz } : {};
    const r = await send("/api/profile", { ...body, locale, ...extra });
    setBusy(false);
    if (!r.ok) return setErr(errorText(locale, r.code));
    zone.current = null;
    await go(key, words);
  }
  async function saveAnswer(key: string, body: Record<string, unknown>, words: string) {
    setBusy(true);
    setErr("");
    const version = s.answers.find((a) => a.key === key)?.version ?? 0;
    const r = await send<{ item?: { version: number } }>("/api/answers", { action: "set", key, version, ...body });
    setBusy(false);
    if (!r.ok) {
      if (r.code === "changed" || r.code === "gone") { await fresh(); return setErr(t("这题刚在别处改过，已经换成现在的样子，请再选一次。", "This was just changed elsewhere; it shows what it is now. Please choose again.")); }
      const why = (r.data as { whyL?: Partial<Record<Locale, string>> } | null)?.whyL?.[locale];
      return setErr(why || errorText(locale, r.code));
    }
    await go(key, words);
  }
  async function mark(key: string, v: "skip" | "self" | "done", words: string) {
    setBusy(true);
    setErr("");
    const r = await send("/api/profile", { setup: { [key]: v } });
    setBusy(false);
    if (!r.ok) return setErr(errorText(locale, r.code));
    await go(key, words, v === "skip" ? [key] : []);
  }
  /** "Tick what is fine with you": each ticked one is a Yes for every form, the others stay the user's (lib/answers.ts WORK_PREFS). */
  async function saveMany(keys: string[], words: string) {
    setBusy(true);
    setErr("");
    for (const k of keys) {
      if (s.answers.find((a) => a.key === k)?.set) continue;
      const r = await send("/api/answers", { action: "set", key: k, answer: "Yes", version: s.answers.find((a) => a.key === k)?.version ?? 0 });
      if (!r.ok && r.code !== "changed") { setBusy(false); return setErr(errorText(locale, r.code)); }
    }
    await mark("work_prefs", "done", words);
  }
  function goBack() {
    const prev = back[back.length - 1];
    if (!prev) return;
    revisit.current = true;
    setBack(back.slice(0, -1));
    setPassed(passed.filter((k) => k !== prev));
    setShown(prev);
    setSaid("");
    setErr("");
  }

  const i = asInput(s), marks = setupMarks(s.profile.onboarding);
  const left = askedIn(parts).filter((k) => !settled(k, i) && marks[k] !== "skip" && !passed.includes(k)).length;
  const def = SETUP.find((x) => x.key === shown);

  if (!shown || !def) return <Done locale={locale} s={s} said={said} parts={parts} onNext={onNext} nextWords={nextWords} onBack={back.length ? goBack : undefined} />;

  const skipWords = isVoluntaryKey(def.key) ? t("先跳过了。没选之前，申请表上这题按「不愿透露」填；之后在「设置」里能改。", "Skipped for now. Until you choose, forms get \"Prefer not to say\" here; change it later in Settings.")
    : def.required ? t("先跳过了。之后在「我的档案」里能补；没答之前，岗位库不按这一项筛。", "Skipped for now. Fill it in later in your profile; until then the job library does not filter by it.")
    : def.to.startsWith("/profile") ? t("先跳过了。之后在「我的档案」里能补。", "Skipped for now. You can fill it in later in your profile.")
    : t("先跳过了。之后在「设置」里能补。", "Skipped for now. You can answer it later in Settings.");
  return (
    <div ref={top} data-wizard={shown} className="scroll-mt-24 rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
      {said && <p role="status" data-said-line className="mb-3 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900">✓ {said}</p>}
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-slate-500">
        <span data-left>{t(`还有 ${left} 题`, left === 1 ? "1 question left" : `${left} questions left`)}</span>
        <span className="ml-auto flex gap-3">
          {back.length > 0 && <button type="button" onClick={goBack} disabled={busy} className="underline hover:text-slate-800">← {t("上一题", "Back")}</button>}
          <button type="button" data-skip onClick={() => void mark(shown, "skip", skipWords)} disabled={busy} className="underline hover:text-slate-800">{t("跳过这题", "Skip this one")}</button>
        </span>
      </div>
      <Question key={shown} k={shown} locale={locale} s={s} busy={busy}
        profile={(key, body, words) => void saveProfile(key, body, words)} answer={(key, body, words) => void saveAnswer(key, body, words)} self={(key, words) => void mark(key, "self", words)}
        many={(keys, words) => void saveMany(keys, words)} looked={(words) => void mark("prefs", "done", words)} contact={contact}
        gpa={async (on) => { const r = await send("/api/profile", { resume_gpa: on }); if (!r.ok) return false; update({ ...s, profile: { ...s.profile, onboarding: { ...(s.profile.onboarding as object ?? {}), resume_gpa: on } } }); return true; }}
        header={(h) => { update({ ...s, profile: { ...s.profile, resume_header: h } }); void go("resume_header", t("简历抬头记下了。", "Resume header saved.")); }} />
      {err && <p role="alert" className="mt-3 rounded-md bg-rose-50 p-3 text-sm text-rose-800">{err}</p>}
    </div>
  );
}

type Act = (key: string, body: Record<string, unknown>, words: string) => void;
type Choice = { label: string; line?: string; on?: boolean; pick: () => void; data?: string };

/** The answers of one question as buttons: one click is the answer. */
function Choices({ k, busy, items, cols }: { k: string; busy: boolean; items: Choice[]; cols?: string }) {
  return (
    <div className={`mt-3 grid gap-2 ${cols ?? "sm:grid-cols-3"}`} role="group" aria-labelledby={`q-${k}`}>
      {items.map((x) => (
        <button key={x.label} type="button" disabled={busy} aria-pressed={!!x.on} data-choice={x.data} onClick={x.pick}
          className={`min-h-11 rounded-md border px-4 py-2 text-left text-sm ${option(!!x.on)} disabled:opacity-50`}>
          <span className="font-medium">{x.label}</span>
          {x.line && <span className="mt-0.5 block text-xs text-slate-600">{x.line}</span>}
        </button>
      ))}
    </div>
  );
}

/** One question. A plain choice saves on the click; a list (directions, places) or a typed value has its own "Next". */
function Question({ k, locale, s, busy, profile, answer, self, header, many, looked, gpa, contact }: { k: string; locale: Locale; s: WizardState; busy: boolean;
  profile: Act; answer: Act; self: (key: string, words: string) => void; header: (h: ResumeHeader) => void;
  many: (keys: string[], words: string) => void; looked: (words: string) => void; gpa: (on: boolean) => Promise<boolean>; contact?: ResumeHeader }) {
  const t = tFor(locale);
  const p = s.profile;
  const h2 = "text-lg font-semibold text-slate-900";
  const note = "mt-2 text-xs text-slate-500";
  // what the old resume says at its top: offered, saved only when the user says so
  const own = Object.fromEntries(Object.entries((p.resume_header ?? {}) as ResumeHeader).filter(([, v]) => v)) as ResumeHeader, fromResume = !own.name && !!contact && Object.keys(contact).length > 0;
  const title = (zh: string, en: string) => <h2 id={`q-${k}`} className={h2}>{t(zh, en)}</h2>;

  // on F-1 (studying, OPT, STEM OPT) the forms' sponsorship questions follow the status; what is left to choose is what the library leaves out
  if (k === "needs_sponsor" && /^f1/.test(p.visa_status ?? "")) return (
    <div>
      {title("原帖写明「不担保」的岗位，还要给你看吗？", "Do you still want to see jobs whose posting says \"no sponsorship\"?")}
      <Choices k={k} busy={busy} cols="sm:grid-cols-2" items={[
        { label: t("去掉", "Leave them out"), data: "yes", line: t("想在美国长期工作的选这个", "If you want to stay and work in the US"), pick: () => profile(k, { needs_sponsor: true, show_no_sponsor: false }, t("记下了：不看写明不担保的岗位。", "Saved: those jobs are left out.")) },
        { label: t("也给我看，排在后面", "Show them, at the end"), data: "show", line: t("只打算用 OPT 干一阵，或者还没想好", "If you only plan to work on OPT, or have not decided"), pick: () => profile(k, { needs_sponsor: true, show_no_sponsor: true }, t("记下了：也给你看，排在后面。", "Saved: they are shown at the end.")) },
      ]} />
      <p className={note}>{t("这题只管岗位库里显示什么。申请表上问「现在或将来要不要担保」，F-1 一般都答需要，到时会替你这样填并标黄。你打算干多久是你自己的事，不会写到任何材料里。只招公民的岗位一直不显示。",
        "This only decides what the job library shows. When a form asks whether you need sponsorship now or in the future, the usual answer on F-1 is Yes: that is filled in and marked in yellow. How long you plan to stay is your own business and goes into no document. Citizens-only jobs are never shown.")}</p>
    </div>
  );
  if (k === "needs_sponsor") return (
    <div>
      {title("以后需要公司为你办工作签证担保（比如 H-1B）吗？", "Will you need an employer to sponsor a work visa (such as H-1B)?")}
      <Choices k={k} busy={busy} items={[
        { label: t("需要", "Yes"), data: "yes", on: p.needs_sponsor === true, line: t("岗位库会去掉写明不担保和只招公民的岗位", "Jobs that say no or are citizens-only are left out"), pick: () => profile(k, { needs_sponsor: true }, t("记下了：需要担保。", "Saved: you need sponsorship.")) },
        { label: t("不需要", "No"), data: "no", on: p.needs_sponsor === false, line: t("不按担保筛选", "Sponsorship does not filter anything"), pick: () => profile(k, { needs_sponsor: false }, t("记下了：不需要担保。", "Saved: no sponsorship needed.")) },
        { label: t("不确定", "Not sure"), data: "unsure", line: t("先按「需要」记，申请表上也会答需要", "Recorded as Yes for now; forms say Yes too"), pick: () => profile(k, { needs_sponsor: true }, t("先按「需要」记了，申请表上也会答需要。弄清楚了在「我的档案」里改；拿不准可以问学校的国际学生办公室。", "Recorded as Yes for now, and forms will say Yes. Change it in your profile once you know; your school's international student office can help.")) },
      ]} />
    </div>
  );
  if (k === "visa_status") return (
    <div>
      {title("你现在是什么身份？", "What is your current status?")}
      <Choices k={k} busy={busy} cols="grid-cols-2 sm:grid-cols-4" items={Object.entries(VISA).map(([v, l]) => ({ label: l[locale], data: v, on: p.visa_status === v,
        // nobody has to be asked whether a citizen or a green card holder needs sponsorship
        pick: () => profile(k, { visa_status: v, ...(settledHere(v) ? { needs_sponsor: false }
          // a corrected slip: the "no" that came with the citizen or the green card goes with it, and the question is asked
          : settledHere(p.visa_status) ? { needs_sponsor: null } : {}) }, settledHere(v) ? t(`记下了：${l.zh}，不需要担保。`, `Saved: ${l.en}, no sponsorship needed.`) : t(`记下了：${l.zh}。`, `Saved: ${l.en}.`)) }))} />
      <p className={note}>{t("申请表上问工作许可和担保的题，按这个答。", "Forms that ask about work authorization and sponsorship are answered from this.")}</p>
    </div>
  );
  if (k === "f1_work") return (
    <div>
      {title("你的 CPT 或 OPT 已经批下来了吗？", "Has your CPT or OPT been approved?")}
      <Choices k={k} busy={busy} items={[
        { label: t("已批", "Approved"), data: "approved", pick: () => profile(k, { f1_work: "approved" }, t("记下了：已批。以后申请表上「现在能合法在美国工作吗」会填 Yes。", "Saved: approved. Forms asking whether you are authorized to work will say Yes.")) },
        { label: t("还没批", "Not yet"), data: "not_yet", line: t("在申请、在等，或还没到开始日期", "Applied, waiting, or the start date has not come"), pick: () => profile(k, { f1_work: "not_yet" }, t("记下了：还没批。", "Saved: not yet.")) },
        { label: t("不确定", "Not sure"), data: "unsure", pick: () => profile(k, { f1_work: "unsure" }, t("记下了：不确定。", "Saved: not sure.")) },
      ]} />
      <p className={note}>{t("CPT 由学校批，OPT 要等 USCIS 批下来、到 EAD 上的开始日期才算。拿不准就选不确定，并问学校的国际学生办公室。", "CPT is approved by your school; OPT counts only once USCIS has approved it and the start date on your EAD has come. If you are not sure, choose Not sure and ask your school's international student office.")}</p>
    </div>
  );
  if (k === "grad_date") return <GradDate locale={locale} busy={busy} initial={p.grad_date?.slice(0, 7) ?? s.grad_hint ?? ""} fromResume={!p.grad_date && !!s.grad_hint} save={(v) => profile(k, { grad_date: v }, t(`记下了：${v} 毕业。`, `Saved: graduating ${v}.`))} />;
  if (k === "seeking") {
    const guess: Seeking = defaultSeeking(p.grad_date?.slice(0, 7) ?? null);
    return (
      <div>
        {title("你在找实习，还是全职工作？", "Are you looking for an internship or a full-time job?")}
        <Choices k={k} busy={busy} items={(Object.keys(SEEKING) as Seeking[]).map((v) => ({ label: SEEKING[v][locale], data: v, on: false,
          line: v === guess && p.grad_date ? t("按你的毕业时间，多半是这个", "Likely, from your graduation date") : undefined,
          pick: () => profile(k, { seeking: v }, t(`记下了：${SEEKING[v].zh}。`, `Saved: ${SEEKING[v].en}.`)) }))} />
        <p className={note}>{t("岗位库默认只放你选的这一类。", "Only the kind you choose is shown.")}</p>
      </div>
    );
  }
  if (k === "target_roles") return <Many locale={locale} busy={busy} kind="roles" initial={p.target_roles ?? []}
    save={(v) => profile(k, { target_roles: v }, t(`记下了 ${v.length} 个方向。`, `Saved ${v.length} direction${v.length === 1 ? "" : "s"}.`))} />;
  if (k === "target_places") return <Many locale={locale} busy={busy} kind="places" initial={p.target_places ?? []}
    save={(v) => profile(k, { target_places: v }, t(`记下了 ${v.length} 个地方。`, `Saved ${v.length} place${v.length === 1 ? "" : "s"}.`))} />;
  if (k === "resume_header") return (
    <div className="space-y-3">
      {title("简历最上面印什么？", "What goes at the top of your resume?")}
      <p className="text-sm text-slate-600">{t("也用来替你填申请表里的姓名、邮箱和电话。只有姓名和邮箱必填。", "Also used to fill in your name, email and phone on forms. Only the name and email are required.")}
        {fromResume && <b className="font-medium text-slate-800" data-from-resume> {t("下面是你简历上写的，对的话直接保存。", "Below is what your resume says: if it is right, just save.")}</b>}</p>
      <HeaderForm locale={locale} header={own} suggest={own.name ? undefined : contact} onSaved={header} />
    </div>
  );
  if (k === "salary") return <Salary locale={locale} busy={busy} answer={answer} />;
  if (k === "start_date") return <StartDate locale={locale} busy={busy} answer={answer} self={self} />;
  if (k === "relocate" || k === "return_school") {
    const q = k === "relocate" ? ["愿意为工作搬家吗？", "Are you willing to relocate for work?"] : ["如果先去实习，实习结束后你会回学校继续读书吗？", "After an internship, will you go back to school?"];
    const yes = k === "relocate" ? [t("愿意", "Yes"), t("以后每张表都答 Yes", "Every form says Yes")] : [t("回学校", "Yes"), t("每张表都答 Yes", "Every form says Yes")];
    const no = k === "relocate" ? [t("不愿意", "No"), t("每张表都答 No", "Every form says No")] : [t("不回", "No"), t("每张表都答 No", "Every form says No")];
    const open = k === "relocate" ? t("看情况", "It depends") : t("还没定", "Not decided");
    return (
      <div>
        {title(q[0], q[1])}
        <Choices k={k} busy={busy} items={[
          { label: yes[0], line: yes[1], data: "yes", pick: () => answer(k, { answer: "Yes" }, t(`记下了：${yes[0]}。以后申请表遇到这题就答 Yes，并标黄让你核对。`, "Saved: Yes. Forms get Yes, marked in yellow for you to check.")) },
          { label: no[0], line: no[1], data: "no", pick: () => answer(k, { answer: "No" }, t(`记下了：${no[0]}。以后申请表遇到这题就答 No，并标黄让你核对。`, "Saved: No. Forms get No, marked in yellow for you to check.")) },
          { label: open, line: t("每次你自己答", "You answer it on each form"), data: "self", pick: () => self(k, t("好，这题每张表上留给你自己答。", "Fine: you answer this one on each form.")) },
        ]} />
        <p className={note}>{k === "relocate" ? t("岗位不在你住的城市时，表上几乎都会问。", "Forms ask it whenever the job is not in your city.") : t("实习的申请表常问：很多公司只招实习后还在读的学生。", "Internship forms ask it: many companies take only students who go back to school.")}</p>
      </div>
    );
  }
  if (k === "work_prefs") return <WorkPrefs locale={locale} busy={busy} s={s} save={many} />;
  if (k === "prefs") return <Prefs locale={locale} busy={busy} s={s} gpa={gpa} done={looked} />;
  if (k.startsWith("voluntary.")) {
    const v = k.slice("voluntary.".length) as VoluntaryKey, q = VOLUNTARY[v];
    const asks: Record<VoluntaryKey, [string, string]> = {
      gender: ["申请表问性别时，填什么？", "What should forms say for gender?"], race: ["申请表问种族时，填什么？（是不是西班牙裔或拉丁裔，后面单独问）", "What should forms say for race? (Hispanic or Latino is asked separately.)"],
      hispanic: ["申请表问你是不是西班牙裔或拉丁裔（Hispanic or Latino）时，填什么？", "Hispanic or Latino?"],
      veteran: ["申请表问退伍军人身份时，填什么？", "What should forms say for veteran status?"],
      disability: ["申请表问是否有残障时，填什么？", "What should forms say about disability?"], lgbtq: ["申请表问是否属于 LGBTQ+ 时，填什么？", "Part of the LGBTQ+ community?"] };
    return (
      <div>
        <p className="mb-1 text-xs font-medium text-slate-500">{t("自愿题 · 美国申请表最后常问，答不答都不影响录用", "Voluntary · US forms often ask these at the end; answering never counts for or against you")}</p>
        {title(...asks[v])}
        <Choices k={k} busy={busy} cols="sm:grid-cols-2" items={Object.entries(q.values).map(([val, l]) => ({ label: l[locale], data: val,
          pick: () => profile(k, { voluntary_answers: { [v]: val } }, t(`记下了：${q.label.zh}填「${l.zh}」。`, `Saved: ${q.label.en}: ${l.en}.`)) }))} />
        <p className={note}>{v !== VOLUNTARY_KEYS[0] ? t("只存在这台电脑上，只用来填申请表；你在这里点的，AI 看不到。", "Kept on this computer only and used only for forms; what you click here your AI does not see.") : t("只在选项里正好有这一项时才填，并标黄让你核对。只存在这台电脑上，只用来填申请表；你在这里点的，AI 看不到。同一件事表上换了种问法（比如种族和是否拉丁裔合成一题），从你在这里的答案推出来，不会再问你。",
          "Filled in only when a form has exactly this option, marked in yellow for you to check. Kept on this computer only and used only for forms; what you click here your AI does not see. When a form asks the same thing another way (race and Hispanic or Latino in one question, say), it is answered from what you say here, not asked again.")}</p>
      </div>
    );
  }
  if (k === "apply_auth") return (
    <div>
      {title("你允许我们替你做到哪一步？", "How far may we go for you?")}
      <Choices k={k} busy={busy} cols="sm:grid-cols-2" items={(["materials", "fill"] as const).map((v) => ({ label: APPLY_AUTH[v][locale], data: v,
        // what happens while it is not chosen, as the settings page says it
        line: APPLY_AUTH[v].short[locale] + (v === applyAuth(p.onboarding) ? t("（还没选，先按这个）", " (this is how it works until you choose)") : ""),
        pick: () => { profile(k, { apply_auth: v }, t(`记下了：${APPLY_AUTH[v].zh}。在「设置」里随时能改。`, `Saved: ${APPLY_AUTH[v].en}. Change it any time in Settings.`)); if (v !== "fill") tell("revoke"); } }))} />
      <p className={note}>{t("两种都由你自己点 Submit。", "With either one, you click Submit yourself.")} {APPLY_AUTH_UPLOAD_NOTE[locale]}</p>
    </div>
  );
  return null;
}

function GradDate({ locale, busy, initial, fromResume, save }: { locale: Locale; busy: boolean; initial: string; fromResume: boolean; save: (v: string) => void }) {
  const t = tFor(locale);
  const [v, setV] = useState(initial);
  const ok = /^\d{4}-\d{2}$/.test(v);
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (ok) save(v); }}>
      <h2 id="q-grad_date" className="text-lg font-semibold text-slate-900">{t("哪年哪月毕业？还没毕业就选预计的。", "What month and year do you graduate (or expect to)?")}</h2>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input type="month" aria-labelledby="q-grad_date" value={v} onChange={(e) => setV(e.target.value)} placeholder="2027-05" pattern="\d{4}-\d{2}" className="rounded-md border border-slate-300 bg-white px-3 py-2" />
        <button disabled={busy || !ok} className="rounded-md bg-blue-700 px-4 py-2 text-sm text-white disabled:opacity-40">{t("下一题", "Next")}</button>
      </div>
      {fromResume && initial && <p className="mt-2 text-sm text-slate-700" data-grad-from-resume>{t("这是你简历上写的毕业时间。对的话点「下一题」；不对就改一下。", "This is the graduation date on your resume. If it is right, press Next; if not, change it.")}</p>}
      <p className="mt-2 text-xs text-slate-500">{t("实习只给你看毕业前开始的；全职只看应届和入门级。", "Internships must start before you graduate; full-time jobs are new-graduate and entry-level ones.")}</p>
    </form>
  );
}

function Many({ locale, busy, kind, initial, save }: { locale: Locale; busy: boolean; kind: "roles" | "places"; initial: string[]; save: (v: string[]) => void }) {
  const t = tFor(locale);
  const [v, setV] = useState(initial);
  const chip = (key: string, label: string) => {
    const on = v.includes(key);
    return <button type="button" key={key} aria-pressed={on} onClick={() => setV(on ? v.filter((x) => x !== key) : [...v, key])} className={`rounded-full border px-3 py-1 text-sm ${option(on)}`}>{label}</button>;
  };
  return (
    <div>
      <h2 id={`q-${kind}`} className="text-lg font-semibold text-slate-900">{kind === "roles" ? t("想做哪些方向？可以多选。", "Which directions do you want? Pick any.") : t("想去哪里工作？可以多选。", "Where do you want to work? Pick any.")}</h2>
      {kind === "roles" ? (
        <div className="mt-3 space-y-3">
          {ROLE_GROUPS.map((g) => (
            <div key={g.key} role="group" aria-labelledby={`w-roles-${g.key}`} data-role-group={g.key}>
              <p id={`w-roles-${g.key}`} className="mb-1 text-xs text-slate-600">{g[locale]}</p>
              <div className="flex flex-wrap gap-2">{g.roles.map((r) => chip(r, FUNCTION[r][locale]))}</div>
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-3 flex flex-wrap gap-2" role="group" aria-labelledby="q-places">{Object.entries(PLACES).map(([key, l]) => chip(key, l[locale]))}</div>
      )}
      {kind === "roles" && <p className="mt-3 text-xs text-slate-500">{t("商业分析（Business Analyst）的岗位在「运营与战略」里，数据分析师在「数据分析」里；都想看就两个都选。", "Business analyst jobs are under Operations and strategy, data analyst jobs under Data analytics: pick both to see both.")}</p>}
      <p className="mt-2 text-xs text-slate-500">{kind === "roles" ? t("岗位库按方向挑岗位；聊经历时也会先问和它们最近的那几段。", "The job library picks jobs by these, and your experience closest to them is asked about first.") : t("岗位库只放这些地方的岗位，以后随时能改。", "The job library shows jobs in these places only; change it any time.")}</p>
      <div className="mt-4 flex items-center gap-3">
        <button type="button" disabled={busy || !v.length} onClick={() => save(v)} className="rounded-md bg-blue-700 px-4 py-2 text-sm text-white disabled:opacity-40">{t("下一题", "Next")}</button>
        {!v.length && <span className="text-xs text-slate-500">{t("至少选一个", "Pick at least one")}</span>}
      </div>
    </div>
  );
}

/** Several yes-or-no form questions in one: what is ticked is fine with the user, what is not stays theirs to answer. */
/** A status that says by itself that no sponsorship is needed. */
const settledHere = (v: string | null | undefined) => v === "citizen" || v === "green_card";

function WorkPrefs({ locale, busy, s, save }: { locale: Locale; busy: boolean; s: WizardState; save: (keys: string[], words: string) => void }) {
  const t = tFor(locale);
  const open = WORK_PREFS.filter((w) => !s.answers.find((a) => a.key === w.key)?.set);
  // someone who looks for full-time jobs and nothing else said so already: not asked, but said below
  const full = s.profile.seeking === "full_time" && open.some((w) => w.key === "full_time");
  const [v, setV] = useState<string[]>([]);
  return (
    <div>
      <h2 id="q-work_prefs" className="text-lg font-semibold text-slate-900">{t("下面哪些你没问题？有几个勾几个。", "Which of these are fine with you? Tick all that are.")}</h2>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-labelledby="q-work_prefs">
        {open.filter((w) => !(full && w.key === "full_time")).map((w) => <button type="button" key={w.key} data-pref={w.key} aria-pressed={v.includes(w.key)} onClick={() => setV(v.includes(w.key) ? v.filter((x) => x !== w.key) : [...v, w.key])}
          className={`min-h-10 rounded-full border px-4 py-1.5 text-sm ${option(v.includes(w.key))}`}>{w[locale]}</button>)}
      </div>
      <button type="button" disabled={busy} data-prefs-save onClick={() => save([...v, ...(full ? ["full_time"] : [])], v.length ? t(`记下了 ${v.length} 项。`, `Saved ${v.length}.`) : t("好，这些都留给你自己答。", "Fine: these are all left to you."))}
        className="mt-4 rounded-md bg-blue-700 px-4 py-2 text-sm text-white disabled:opacity-40">{v.length ? t("下一题", "Next") : t("都不勾，下一题", "None, next")}</button>
      <p className="mt-2 text-xs text-slate-500">{full && t("你在找全职，「能做全职」会一起记成 Yes。", "You look for full-time work, so \"full-time hours\" is saved as Yes with these. ")}{t("申请表常把它们拆成一题一题问。勾了的替你答 Yes 并标黄；没勾的不会替你答 No，到时留给你自己选。", "Forms often ask these one by one. What you tick is answered Yes and marked in yellow; what you leave is never answered No for you, it waits for you on the form.")}</p>
    </div>
  );
}

/** The settings that have a sensible start, seen once: "fine like this", or change one here. */
function Prefs({ locale, busy, s, gpa, done }: { locale: Locale; busy: boolean; s: WizardState; gpa: (on: boolean) => Promise<boolean>; done: (words: string) => void }) {
  const t = tFor(locale);
  const on = (s.profile.onboarding as { resume_gpa?: boolean } | undefined)?.resume_gpa === true;
  const [saving, setSaving] = useState(false);
  const row = "flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2.5";
  return (
    <div>
      <h2 id="q-prefs" className="text-lg font-semibold text-slate-900">{t("其余的设置先这样，行吗？", "The other settings start like this. All right?")}</h2>
      <ul className="mt-3 divide-y divide-slate-100 rounded-md border border-slate-200 px-3 text-sm">
        <li className={row}><span className="min-w-0 flex-1">{on ? t("简历上写 GPA", "Your GPA is on the resume") : t("简历上不写 GPA（申请表问到仍会填）", "Your GPA is not on the resume (forms that ask still get it)")}</span>
          <button type="button" data-gpa disabled={saving} onClick={async () => { setSaving(true); await gpa(!on); setSaving(false); }} className="text-blue-700 underline">{on ? t("改成不写", "Leave it out") : t("改成写", "Put it on")}</button></li>
        <li className={row}><span className="min-w-0 flex-1">{t("岗位库每天自动更新，也收大公司的岗位", "The job library updates itself every day, big-company jobs included")}</span></li>
        <li className={row}><span className="min-w-0 flex-1">{t("邮件跟进先不开。开了以后，AI 会读招聘邮件，自动更新投递进展", "Following up by email is off. Once on, your AI reads recruiting email and updates your applications")}</span></li>
        <li className={row}><span className="min-w-0 flex-1">{t("简历一页，写你做了什么、带来什么；回答简短。想要别的写法，跟你的 AI 说或在「设置」里改", "One-page resumes that say what you did and what came of it, and short answers. Want it written another way? Tell your AI or change it in Settings")}</span></li>
      </ul>
      <button type="button" disabled={busy || saving} data-prefs-ok onClick={() => done(t("好，先这样。", "Fine, like this for now."))} className="mt-4 rounded-md bg-blue-700 px-4 py-2 text-sm text-white disabled:opacity-40">{t("就这样", "Fine like this")}</button>
      <p className="mt-2 text-xs text-slate-500">{t("以后都能在「设置」里改，或者直接告诉你的 AI。", "All of it can be changed later in Settings, or by telling your AI.")}</p>
    </div>
  );
}

function Salary({ locale, busy, answer }: { locale: Locale; busy: boolean; answer: Act }) {
  const t = tFor(locale);
  const [open, setOpen] = useState<"range" | "fixed" | null>(null);
  const [f, setF] = useState<SalaryDraft>(() => ({ ...salaryDraft(null), mode: "range" }));
  const box = "w-36 rounded-md border border-slate-300 px-3 py-2 text-sm";
  const next = "rounded-md bg-blue-700 px-4 py-2 text-sm text-white disabled:opacity-40";
  const way = (data: string, on: boolean, name: string, line: string, pick: () => void) => (
    <button type="button" disabled={busy} data-choice={data} aria-pressed={data === "range" || data === "fixed" ? on : undefined} onClick={pick} className={`min-h-11 rounded-md border px-4 py-2 text-left text-sm ${option(on)}`}>
      <span className="font-medium">{name}</span>{line && <span className="mt-0.5 block text-xs text-slate-600">{line}</span>}</button>
  );
  return (
    <div>
      <h2 id="q-salary" className="text-lg font-semibold text-slate-900">{t("申请表问期望薪资时，怎么填？", "When a form asks for your expected pay, what should it say?")}</h2>
      <div className="mt-3 grid gap-2 sm:grid-cols-2" role="group" aria-labelledby="q-salary">
        {way("default", false, t("按原帖范围填，偏低一点", "Use the posted range, towards its low end"), t("原帖写 8 万到 12 万，就填 9 万。原帖没写就留给你", "For a posting of $80,000 to $120,000 it says $90,000. Left to you when none is given"),
          () => answer("salary", { mode: "default" }, t("记下了：按原帖的薪资范围填，偏低一点；原帖没写就留给你。", "Saved: from the posted range, towards its low end; left to you when the posting gives none.")))}
        {way("range", open === "range", t("按原帖范围填，位置我来定", "Use the posted range, at a place I choose"), t("中间、最高、中间再加 5%，还能定一个底线", "The middle, the top, the middle plus 5%, with a floor if you want one"), () => setOpen("range"))}
        {way("fixed", open === "fixed", t("我自己定一个数", "My own figure"), t("每张表都填它", "Every form gets it"), () => setOpen("fixed"))}
        {way("self", false, t("每次我自己填", "I fill it in each time"), "", () => answer("salary", { mode: "self" }, t("好，期望薪资每次留给你自己填。", "Fine: you fill in the expected pay yourself each time.")))}
      </div>
      {open === "range" && (
        <form className="mt-3 space-y-3 text-sm" onSubmit={(e) => { e.preventDefault(); answer("salary", salaryBody(f), t(`记下了：${draftText(f).zh}。`, `Saved: ${draftText(f).en}.`)); }}>
          <Rule flush locale={locale} v={f} set={(x) => setF({ ...f, ...x })} />
          <button disabled={busy || !f.at.trim() || (f.fallback === "fixed" && !f.min)} className={next}>{t("下一题", "Next")}</button>
        </form>
      )}
      {open === "fixed" && (
        <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); answer("salary", { mode: "fixed", min: f.min, max: f.max || f.min, period: f.period }, t("记下了你的期望薪资。", "Saved your expected pay.")); }}>
          <input inputMode="numeric" aria-label={t("最低", "From")} placeholder={t("最低，如 90000", "From, e.g. 90000")} value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} className={box} />
          <span className="text-slate-500">–</span>
          <input inputMode="numeric" aria-label={t("最高（可以空着）", "To (optional)")} placeholder={t("最高（可空）", "To (optional)")} value={f.max} onChange={(e) => setF({ ...f, max: e.target.value })} className={box} />
          <select aria-label={t("年薪还是时薪", "Yearly or hourly")} value={f.period} onChange={(e) => setF({ ...f, period: e.target.value as "year" | "hour" })} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm">
            <option value="year">{t("年薪（美元）", "per year (USD)")}</option><option value="hour">{t("时薪（美元）", "per hour (USD)")}</option>
          </select>
          <button disabled={busy || !f.min} className={next}>{t("下一题", "Next")}</button>
        </form>
      )}
    </div>
  );
}

function StartDate({ locale, busy, answer, self }: { locale: Locale; busy: boolean; answer: Act; self: (key: string, words: string) => void }) {
  const t = tFor(locale);
  const [own, setOwn] = useState(false);
  const [d, setD] = useState("");
  const c = (on: boolean) => `min-h-11 rounded-md border px-4 py-2 text-left text-sm ${option(on)}`;
  return (
    <div>
      <h2 id="q-start_date" className="text-lg font-semibold text-slate-900">{t("最早什么时候能到岗？", "When is the earliest you can start?")}</h2>
      <div className="mt-3 grid gap-2 sm:grid-cols-4" role="group" aria-labelledby="q-start_date">
        <button type="button" disabled={busy} data-choice="asap" onClick={() => answer("start_date", { answer: "As soon as possible" }, t("记下了：尽快（As soon as possible）。", "Saved: as soon as possible."))} className={c(false)}><span className="font-medium">{t("尽快", "As soon as possible")}</span></button>
        <button type="button" disabled={busy} data-choice="two_weeks" onClick={() => answer("start_date", { answer: "Two weeks after an offer" }, t("记下了：录用后两周（Two weeks after an offer）。", "Saved: two weeks after an offer."))} className={c(false)}><span className="font-medium">{t("录用后两周", "Two weeks after an offer")}</span></button>
        <button type="button" disabled={busy} aria-pressed={own} data-choice="date" onClick={() => setOwn(true)} className={c(own)}><span className="font-medium">{t("我选个日期", "A date")}</span></button>
        <button type="button" disabled={busy} data-choice="self" onClick={() => self("start_date", t("好，到岗时间每张表上留给你自己答。", "Fine: you answer the start date on each form."))} className={c(false)}><span className="font-medium">{t("每次我自己答", "I answer each time")}</span></button>
      </div>
      {own && (
        <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); const text = dayText(d); if (text) answer("start_date", { answer: text }, t(`记下了：最早 ${text} 到岗。`, `Saved: from ${text}.`)); }}>
          <input type="date" aria-label={t("最早到岗的日期", "Earliest start date")} value={d} onChange={(e) => setD(e.target.value)} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm" />
          <button disabled={busy || !dayText(d)} className="rounded-md bg-blue-700 px-4 py-2 text-sm text-white disabled:opacity-40">{t("下一题", "Next")}</button>
        </form>
      )}
      <p className="mt-2 text-xs text-slate-500">{t("到了那天或 90 天后会请你再确认一次。", "You are asked to confirm it again after that day or 90 days.")}</p>
    </div>
  );
}

/** Nothing left to ask in this step: on to the next one, or (the last step) what was skipped and where it is filled in later. */
function Done({ locale, s, said, onBack, parts, onNext, nextWords }: { locale: Locale; s: WizardState; said: string; onBack?: () => void; parts: readonly SetupPart[]; onNext?: () => void; nextWords?: string }) {
  const t = tFor(locale);
  const mine = new Set(askedIn(parts)), left = setupLeft(asInput(s)).filter((x) => mine.has(x.key));
  return (
    <div data-wizard="done" className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
      {said && <p role="status" data-said-line className="mb-3 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900">✓ {said}</p>}
      <h2 className="text-lg font-semibold text-slate-900">{left.length ? t("这一步问完了", "That is everything in this step") : t("这一步都答完了", "This step is done")}</h2>
      {left.length > 0 && (
        <>
          <p className="mt-1 text-sm text-slate-600">{t("跳过的这几项不会再问你，随时可以去补：", "The ones you skipped are not asked again. Fill them in whenever you like:")}</p>
          <SetupLinks locale={locale} items={left} />
        </>
      )}
      {onNext && <button type="button" data-next-step onClick={onNext} className="mt-4 block rounded-md bg-blue-700 px-4 py-2 text-sm text-white hover:bg-blue-800">{nextWords ?? t("下一步", "Next")}</button>}
      {onBack && <button type="button" onClick={onBack} className="mt-3 text-sm text-slate-600 underline">← {t("上一题", "Back")}</button>}
    </div>
  );
}

/** The open items as links to where each is filled in, grouped by page. */
export function SetupLinks({ locale, items, here }: { locale: Locale; here?: "profile" | "settings"; items: { key: string; to: string; where: "profile" | "settings"; required: boolean; name: { zh: string; en: string } }[] }) {
  const t = tFor(locale);
  // the six voluntary questions are one line: they are answered in the same place
  const vol = items.filter((i) => i.key.startsWith("voluntary."));
  const rows = items.filter((i) => !i.key.startsWith("voluntary."));
  if (vol.length) rows.splice(items.findIndex((i) => i.key.startsWith("voluntary.")), 0,
    { key: "voluntary", to: "/settings#form-answers", where: "settings", required: false, name: {
      zh: `申请表自愿题（还差：${vol.map((v) => v.name.zh.replace(/^自愿题：/, "")).join("、")}）`, en: `Voluntary form questions (left: ${vol.map((v) => v.name.en.replace(/^Voluntary: /, "")).join(", ")})` } });
  return (
    <ul className="mt-2 space-y-1.5 text-sm" data-setup-links>
      {rows.map((i) => (
        // the circle stays beside the first line; a long name wraps under itself, the link right after its last word
        <li key={i.key} data-left-item={i.key} className="flex items-baseline gap-x-2">
          <span aria-hidden className="shrink-0 text-amber-600">○</span>
          <span className="min-w-0">
            <span className={`mr-2 ${i.required ? "font-medium text-slate-900" : "text-slate-700"}`}>{i.name[locale]}</span>
            {/* the experience and the base resume are made on the onboarding page (or by talking to the user's AI) */}
            {i.key === "facts" || i.key === "base_resume" || i.key === "stories"
              ? <Link href="/onboarding" className="whitespace-nowrap text-blue-700 underline">{t("接着建档", "Go on setting up")} →</Link>
              : <Link href={i.to} className="whitespace-nowrap text-blue-700 underline">{i.where === here ? t("去填", "Fill it in") : i.where === "settings" ? t("去设置", "Settings") : t("去我的档案", "Profile")} →</Link>}
          </span>
        </li>
      ))}
    </ul>
  );
}
