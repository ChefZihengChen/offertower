"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { option } from "@/components/ui";
import { tell } from "@/app/apply/batch-store";
import { tFor, type Locale } from "@/lib/i18n";
import { APPLY_AUTH, APPLY_AUTH_UPLOAD_NOTE, defaultSeeking, errorText, FUNCTION, PLACES, SEEKING, send, VISA, type Seeking } from "@/lib/labels";
import { applyAuth } from "@/lib/apply-auth";
import { ROLE_GROUPS } from "@/lib/role-groups";
import { SETUP, setupLeft, setupMarks, settled, type SetupInput, type SetupProfile } from "@/lib/setup";
import { VOLUNTARY, type VoluntaryKey } from "@/lib/voluntary";
import type { ResumeHeader } from "@/lib/types";
import { HeaderForm } from "./Onboarding";

// The questions only the user can answer, one at a time (Zane, 12-25: "一次一道题，能点一下进行选择的就点着选"). Most are one click: the answer is saved
// at once and the next question comes. Before each question the page reads what is answered now, so one the user's AI just asked in the chat (or
// that was answered in another window) is not asked again. "Skip" marks it (profiles.onboarding.setup = skip): it is not asked again, here or by the
// AI, and the profile and settings pages remind of it with a link. Nothing here makes anything up: every value is one the user clicked or typed.

/** The questions this page asks, in order (lib/setup.ts SETUP, without the experience and the base resume, which are the AI's). */
export const ASKED = SETUP.map((s) => s.key).filter((k) => k !== "facts" && k !== "base_resume");

export type WizardState = { profile: SetupProfile; facts: number; base: boolean; interns: boolean; grad_hint?: string | null;
  answers: { key: string; set: boolean; version: number }[] };

const asInput = (s: WizardState): SetupInput => ({ profile: s.profile, facts: s.facts, base: s.base, interns: s.interns,
  answers: Object.fromEntries(s.answers.map((a) => [a.key, a.set])) });

/** The next question to ask: the first one that is neither settled nor passed by (on this visit or before). */
export function nextQuestion(s: WizardState, passed: string[] = []): string | null {
  const i = asInput(s), marks = setupMarks(s.profile.onboarding);
  return ASKED.find((k) => !settled(k, i) && marks[k] !== "skip" && !passed.includes(k)) ?? null;
}

const isVoluntaryKey = (k: string) => k.startsWith("voluntary.");

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** A day typed in the date box (2027-06-01) as forms read it: "June 1, 2027". */
const dayText = (d: string) => { const [y, m, dd] = d.split("-").map(Number); return y && m && dd ? `${MONTHS[m - 1]} ${dd}, ${y}` : ""; };

export function Wizard({ locale, initial, zoneFirst, onState }: { locale: Locale; initial: WizardState; zoneFirst: string | null; onState?: (s: WizardState) => void }) {
  const t = tFor(locale);
  const [s, setS] = useState(initial);
  const [passed, setPassed] = useState<string[]>([]);          // skipped on this visit (marked on the server too)
  const [back, setBack] = useState<string[]>([]);              // the questions shown before this one, for "Back"
  const [shown, setShown] = useState<string | null>(() => nextQuestion(initial));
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
  const catchUp = useCallback(() => void fresh().then((n) => { if (!revisit.current) setShown((k) => (k && settled(k, asInput(n)) ? nextQuestion(n, passed) : k)); }), [fresh, passed]);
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
    setShown(nextQuestion(n, p));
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
  async function mark(key: string, v: "skip" | "self", words: string) {
    setBusy(true);
    setErr("");
    const r = await send("/api/profile", { setup: { [key]: v } });
    setBusy(false);
    if (!r.ok) return setErr(errorText(locale, r.code));
    await go(key, words, v === "skip" ? [key] : []);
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
  const left = ASKED.filter((k) => !settled(k, i) && marks[k] !== "skip" && !passed.includes(k)).length;
  const def = SETUP.find((x) => x.key === shown);

  if (!shown || !def) return <Done locale={locale} s={s} said={said} onBack={back.length ? goBack : undefined} />;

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
function Question({ k, locale, s, busy, profile, answer, self, header }: { k: string; locale: Locale; s: WizardState; busy: boolean;
  profile: Act; answer: Act; self: (key: string, words: string) => void; header: (h: ResumeHeader) => void }) {
  const t = tFor(locale);
  const p = s.profile;
  const h2 = "text-lg font-semibold text-slate-900";
  const note = "mt-2 text-xs text-slate-500";
  const title = (zh: string, en: string) => <h2 id={`q-${k}`} className={h2}>{t(zh, en)}</h2>;

  if (k === "needs_sponsor") return (
    <div>
      {title("以后需要公司为你办工作签证担保（比如 H-1B）吗？", "Will you need an employer to sponsor a work visa (such as H-1B)?")}
      <Choices k={k} busy={busy} items={[
        { label: t("需要", "Yes"), data: "yes", on: p.needs_sponsor === true, line: t("岗位库会去掉写明不担保和只招公民的岗位", "Jobs that say no or are citizens-only are left out"), pick: () => profile(k, { needs_sponsor: true }, t("记下了：需要担保。", "Saved: you need sponsorship.")) },
        { label: t("不需要", "No"), data: "no", on: p.needs_sponsor === false, line: t("不按担保筛选", "Sponsorship does not filter anything"), pick: () => profile(k, { needs_sponsor: false }, t("记下了：不需要担保。", "Saved: no sponsorship needed.")) },
        { label: t("不确定", "Not sure"), data: "unsure", line: t("先按「需要」记，申请表上也会答需要", "Recorded as Yes for now; forms say Yes too"), pick: () => profile(k, { needs_sponsor: true }, t("先按「需要」记了，申请表上也会答需要。弄清楚了在「我的档案」里改；拿不准可以问学校的国际学生办公室。", "Recorded as Yes for now, and forms will say Yes. Change it in your profile once you know; your school's international student office can help.")) },
      ]} />
      <p className={note}>{t("多数 F-1 学生毕业后靠 OPT 工作，这段时间不用担保；OPT 用完想留下来通常要 H-1B。", "Most F-1 students work on OPT after graduating without sponsorship; staying on after OPT usually takes an H-1B.")}</p>
    </div>
  );
  if (k === "visa_status") return (
    <div>
      {title("你现在是什么身份？", "What is your current status?")}
      <Choices k={k} busy={busy} cols="grid-cols-2 sm:grid-cols-4" items={Object.entries(VISA).map(([v, l]) => ({ label: l[locale], data: v, on: p.visa_status === v,
        pick: () => profile(k, { visa_status: v }, t(`记下了：${l.zh}。`, `Saved: ${l.en}.`)) }))} />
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
      <p className="text-sm text-slate-600">{t("印在你下载的每一份简历的最上面，也用来替你填申请表里的姓名、邮箱和电话。只有姓名和邮箱必填。", "Printed at the top of every resume you download, and used to fill in your name, email and phone on forms. Only the name and email are required.")}</p>
      <HeaderForm locale={locale} header={(p.resume_header ?? {}) as ResumeHeader} onSaved={header} />
    </div>
  );
  if (k === "salary") return <Salary locale={locale} busy={busy} answer={answer} />;
  if (k === "start_date") return <StartDate locale={locale} busy={busy} answer={answer} self={self} />;
  if (k === "relocate" || k === "return_school") {
    const q = k === "relocate" ? ["愿意为工作搬家吗？", "Are you willing to relocate for work?"] : ["实习结束后，你会回学校继续读书吗？", "Will you go back to school after the internship?"];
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
      </div>
    );
  }
  if (k.startsWith("voluntary.")) {
    const v = k.slice("voluntary.".length) as VoluntaryKey, q = VOLUNTARY[v];
    const asks: Record<VoluntaryKey, [string, string]> = {
      gender: ["申请表问性别时，填什么？", "What should forms say for gender?"], race: ["申请表问种族时，填什么？", "What should forms say for race?"],
      hispanic: ["申请表问你是不是西班牙裔或拉丁裔（Hispanic or Latino）时，填什么？", "Hispanic or Latino?"],
      veteran: ["申请表问退伍军人身份时，填什么？", "What should forms say for veteran status?"],
      disability: ["申请表问是否有残障时，填什么？", "What should forms say about disability?"], lgbtq: ["申请表问是否属于 LGBTQ+ 时，填什么？", "Part of the LGBTQ+ community?"] };
    return (
      <div>
        <p className="mb-1 text-xs font-medium text-slate-500">{t("自愿题 · 美国申请表最后常问，答不答都不影响录用", "Voluntary · US forms often ask these at the end; answering never counts for or against you")}</p>
        {title(...asks[v])}
        <Choices k={k} busy={busy} cols="sm:grid-cols-2" items={Object.entries(q.values).map(([val, l]) => ({ label: l[locale], data: val,
          pick: () => profile(k, { voluntary_answers: { [v]: val } }, t(`记下了：${q.label.zh}填「${l.zh}」。`, `Saved: ${q.label.en}: ${l.en}.`)) }))} />
        <p className={note}>{t("只在选项里正好有这一项时才填，并标黄让你核对。这些答案只存在这台电脑上，你的 AI 看不到。同一件事表上换了种问法（比如种族和是否拉丁裔合成一题），从你在这里的答案推出来，不会再问你。",
          "Filled in only when a form has exactly this option, marked in yellow for you to check. Kept on this computer only; your AI never sees them. When a form asks the same thing another way (race and Hispanic or Latino in one question, say), it is answered from what you say here, not asked again.")}</p>
      </div>
    );
  }
  if (k === "apply_auth") return (
    <div>
      {title("你允许我们替你做到哪一步？", "How far may we go for you?")}
      <Choices k={k} busy={busy} cols="sm:grid-cols-2" items={(["materials", "fill"] as const).map((v) => ({ label: APPLY_AUTH[v][locale], data: v,
        // what happens while it is not chosen, as the settings page says it
        line: APPLY_AUTH[v].short[locale] + (v === applyAuth(p.onboarding) ? t("（还没选，先按这个）", " (not chosen yet; used for now)") : ""),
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
      <div className="mt-4 flex items-center gap-3">
        <button type="button" disabled={busy || !v.length} onClick={() => save(v)} className="rounded-md bg-blue-700 px-4 py-2 text-sm text-white disabled:opacity-40">{t("下一题", "Next")}</button>
        {!v.length && <span className="text-xs text-slate-500">{t("至少选一个", "Pick at least one")}</span>}
      </div>
    </div>
  );
}

function Salary({ locale, busy, answer }: { locale: Locale; busy: boolean; answer: Act }) {
  const t = tFor(locale);
  const [own, setOwn] = useState(false);
  const [f, setF] = useState({ min: "", max: "", period: "year" as "year" | "hour" });
  const box = "w-32 rounded-md border border-slate-300 px-3 py-2 text-sm";
  return (
    <div>
      <h2 id="q-salary" className="text-lg font-semibold text-slate-900">{t("申请表问期望薪资时，怎么填？", "When a form asks for your expected pay, what should it say?")}</h2>
      <div className="mt-3 grid gap-2 sm:grid-cols-3" role="group" aria-labelledby="q-salary">
        <button type="button" disabled={busy} data-choice="default" onClick={() => answer("salary", { mode: "default" }, t("记下了：按原帖的薪资范围填（填范围里偏低的那一档，原帖没写就留给你）。", "Saved: from the posted range (its lower quarter; left to you when the posting gives none)."))} className={`min-h-11 rounded-md border px-4 py-2 text-left text-sm ${option(false)}`}>
          <span className="font-medium">{t("按原帖范围填", "Use the posted range")}</span><span className="mt-0.5 block text-xs text-slate-600">{t("填范围里偏低的那一档；原帖没写范围就留给你", "Its lower quarter; left to you when none is given")}</span></button>
        <button type="button" disabled={busy} aria-pressed={own} data-choice="fixed" onClick={() => setOwn(true)} className={`min-h-11 rounded-md border px-4 py-2 text-left text-sm ${option(own)}`}>
          <span className="font-medium">{t("我自己定一个数", "My own figure")}</span></button>
        <button type="button" disabled={busy} data-choice="self" onClick={() => answer("salary", { mode: "self" }, t("好，期望薪资每次留给你自己填。", "Fine: you fill in the expected pay yourself each time."))} className={`min-h-11 rounded-md border px-4 py-2 text-left text-sm ${option(false)}`}>
          <span className="font-medium">{t("每次我自己填", "I fill it in each time")}</span></button>
      </div>
      {own && (
        <form className="mt-3 flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); answer("salary", { mode: "fixed", min: f.min, max: f.max || f.min, period: f.period }, t("记下了你的期望薪资。", "Saved your expected pay.")); }}>
          <input inputMode="numeric" aria-label={t("最低", "From")} placeholder={t("最低，如 90000", "From, e.g. 90000")} value={f.min} onChange={(e) => setF({ ...f, min: e.target.value })} className={box} />
          <span className="text-slate-500">–</span>
          <input inputMode="numeric" aria-label={t("最高（可以空着）", "To (optional)")} placeholder={t("最高（可空）", "To (optional)")} value={f.max} onChange={(e) => setF({ ...f, max: e.target.value })} className={box} />
          <select aria-label={t("年薪还是时薪", "Yearly or hourly")} value={f.period} onChange={(e) => setF({ ...f, period: e.target.value as "year" | "hour" })} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-sm">
            <option value="year">{t("年薪（美元）", "per year (USD)")}</option><option value="hour">{t("时薪（美元）", "per hour (USD)")}</option>
          </select>
          <button disabled={busy || !f.min} className="rounded-md bg-blue-700 px-4 py-2 text-sm text-white disabled:opacity-40">{t("下一题", "Next")}</button>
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

/** Nothing left to ask here: what was skipped, and where each is filled in later (the same list the profile and settings pages remind of). */
function Done({ locale, s, said, onBack }: { locale: Locale; s: WizardState; said: string; onBack?: () => void }) {
  const t = tFor(locale);
  const left = setupLeft(asInput(s)).filter((x) => x.key !== "facts" && x.key !== "base_resume");
  return (
    <div data-wizard="done" className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5">
      {said && <p role="status" data-said-line className="mb-3 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900">✓ {said}</p>}
      <h2 className="text-lg font-semibold text-slate-900">{left.length ? t("这里能问的都问过了", "That is every question for this page") : t("这里的题都答完了", "Every question here is answered")}</h2>
      {left.length > 0 ? (
        <>
          <p className="mt-1 text-sm text-slate-600">{t("跳过的这几项不会再问你，随时可以去补：", "The ones you skipped are not asked again. Fill them in whenever you like:")}</p>
          <SetupLinks locale={locale} items={left} />
        </>
      ) : <p className="mt-1 text-sm text-slate-600">{t("都存好了，以后在「我的档案」和「设置」里随时能改。", "All saved. Change any of it later in your profile and settings.")}</p>}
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
            {/* the experience and the base resume are the AI's to do: the link goes to where the page says how */}
            {i.key === "facts" || i.key === "base_resume"
              ? <Link href="/onboarding" className="whitespace-nowrap text-blue-700 underline">{t("交给你的 AI", "Hand it to your AI")} →</Link>
              : <Link href={i.to} className="whitespace-nowrap text-blue-700 underline">{i.where === here ? t("去填", "Fill it in") : i.where === "settings" ? t("去设置", "Settings") : t("去我的档案", "Profile")} →</Link>}
          </span>
        </li>
      ))}
    </ul>
  );
}
