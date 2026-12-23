"use client";
import Link from "next/link";
import { useMemo, useRef, useState, useSyncExternalStore } from "react";
import { NoticeLink } from "@/components/FirstUseNotice";
import { HandToAi } from "@/components/HandToAi";
import { tFor, type Locale } from "@/lib/i18n";
import type { PlanView } from "@/lib/interview";
import { applyAuth, applyAuthChosen } from "@/lib/apply-auth";
import { ApplyAuthAsk } from "@/components/ApplyAuthChoice";
import { option } from "@/components/ui";
import { defaultSeeking, DEGREE, errorText, FUNCTION, PLACES, SEEKING, send, VISA, zoneName, type Seeking } from "@/lib/labels";
import { headerProblem, headerReady, missingBasics, missingRequired, REQUIRED, timeZones, US_ZONES } from "@/lib/required";
import { codeIn, phoneOnFile, readPhone, type PhoneCode, type PhoneWhy } from "@/lib/phone";
import { ROLE_GROUPS } from "@/lib/role-groups";
import { AnswersList, type AnswersData } from "@/app/settings/AnswersList";
import { VoluntaryFields } from "@/app/settings/StandardAnswers";
import { voluntaryOf } from "@/lib/voluntary";
import type { Profile, ResumeHeader } from "@/lib/types";
import { f1Work } from "@/lib/work-auth";
import { InterviewProgress } from "./InterviewPanel";
import { PhoneField } from "./PhoneField";

type Step = 1 | 2 | 3;
// the three answers to "has your CPT or OPT been approved?" (lib/work-auth.ts); only "approved" lets the forms say Yes to "authorized to work"
const F1_WORK_OPTIONS = [
  { v: "approved", zh: "已批", en: "Approved" },
  { v: "not_yet", zh: "还没批", en: "Not yet" },
  { v: "unsure", zh: "不确定", en: "Not sure" },
] as const;
/** The profile with the answer to "internship, full-time or both" (profiles.seeking, db/parts/70_match.sql). */
export type Asked = Profile & { seeking?: Seeking | null };

// Onboarding in three steps: the five required answers (a form: they decide what the feed may show), the resume header
// (printed on every resume, so it is asked before the first one exists), then the experience, which is handed to the
// user's own AI (it reads the old resume, asks the questions, records the facts; the page shows the progress). The feed
// starts as soon as steps 1 and 2 are complete; step 3 can wait.
export function Onboarding({ locale, profile, email, factCount: count, hasBase = false, plan, answers }: {
  locale: Locale; profile: Asked; email: string; factCount: number; hasBase?: boolean; plan: PlanView; answers: AnswersData;
}) {
  const t = tFor(locale);
  const [p, setP] = useState(profile);
  const [step, setStep] = useState<Step>(missingBasics(profile).length ? 1 : !headerReady(profile.resume_header) ? 2 : 3);
  // The device's time zone is proposed once, the first time the basics are saved. After that it changes only when the
  // user picks another one.
  const [zoneKept, setZoneKept] = useState(missingBasics(profile).length === 0);
  const missing = missingRequired(p);
  const ready = missing.length === 0;
  const open = (n: number) => n === 1 || (n === 2 && !missingBasics(p).length) || (n >= 3 && ready);
  const names = [t("求职条件", "Basics"), t("简历抬头", "Resume header"), t("你的经历", "Your experience")];
  // While there are no facts yet, going to the jobs is the second choice, not the main one: without facts no resume
  // can be written for a job they want.
  // set up: facts on file and a first base resume (setting up through the AI in a chat writes no onboarding.done)
  const finished = count > 0 && (hasBase || !!profile.onboarding?.done);
  const toToday = step === 3 && count === 0 ? (
    <Link href="/library" className="block rounded-md border border-slate-300 px-4 py-2 text-center text-slate-700 hover:bg-slate-50">{t("以后再补经历，先看岗位库", "Do this later and see the job library first")}</Link>
  ) : (
    <Link href="/library" className="block rounded-md bg-blue-700 px-4 py-2 text-center text-white hover:bg-blue-800">{t("去岗位库", "Go to the job library")}</Link>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_260px]">
      <div className="min-w-0">
        <nav aria-label={t("建档进度", "Onboarding progress")} className="mb-5">
          <p className="text-sm text-slate-600">{t(`第 ${step} 步，共 3 步：`, `Step ${step} of 3: `)}<b className="text-slate-900">{names[step - 1]}</b></p>
          <ol className="mt-2 flex gap-1.5">
            {names.map((s, i) => (
              <li key={s} className="flex-1">
                <button type="button" disabled={!open(i + 1)} onClick={() => setStep((i + 1) as Step)} aria-current={step === i + 1 ? "step" : undefined}
                  className="block w-full text-left disabled:cursor-not-allowed">
                  <span className={`block h-1.5 rounded-full ${i + 1 <= step ? "bg-blue-700" : "bg-slate-200"}`} />
                  <span className={`mt-1 hidden text-xs sm:block ${step === i + 1 ? "font-semibold text-slate-900" : open(i + 1) ? "text-slate-600 underline" : "text-slate-500"}`}>{i + 1} {s}</span>
                </button>
              </li>
            ))}
          </ol>
          {step > 1 && <button type="button" onClick={() => setStep((step - 1) as Step)} className="mt-3 text-sm text-slate-600 underline">← {t(`上一步：${names[step - 2]}`, `Back: ${names[step - 2]}`)}</button>}
        </nav>

        {step === 1 && (
          <Basics locale={locale} p={p} proposeZone={!zoneKept}
            onSaved={(np) => { setP(np); setZoneKept(true); setStep(!headerReady(np.resume_header) ? 2 : 3); }} />
        )}
        {step === 2 && (
          <div className="space-y-4">
            <div>
              <h1 className="text-xl font-semibold">{t("简历最上面印什么？", "What goes at the top of your resume?")}</h1>
              <p className="mt-1 text-sm text-slate-600">{t(
                "这几项印在你下载的每一份简历的最上面，也用来替你填申请表里的姓名、邮箱和电话。现在填好，第一份简历就能直接用；以后可以在「我的档案」里改。",
                "These are printed at the top of every resume you download and are used to fill in your name, email and phone on application forms. Fill them in now and your first resume is ready to use; you can change them later in your profile.")}</p>
            </div>
            <HeaderForm locale={locale} header={p.resume_header ?? {}} email={email}
              onSaved={(h) => { setP({ ...p, resume_header: h }); setStep(3); }} />
          </div>
        )}
        {step === 3 && (
          <div className="space-y-4">
            <div>
              <h1 className="text-xl font-semibold">{t("讲讲你的经历", "Tell us your experience")}</h1>
              <p className="mt-1 text-sm text-slate-600">{t(
                "简历只能用你讲过的经历来写，所以要先把它们记下来：你的 AI 会读你的旧简历（或者从头问你），一段经历一段经历地问清背景、你自己具体做了什么、怎么做的、结果怎样。答得越具体，简历越好写。这一步可以晚点再做：岗位库已经可以看了。",
                "Resumes are written only from the experience you describe, so it has to be recorded first: your own AI reads your old resume (or asks you from scratch), one experience at a time, on the setting, what you did yourself, how you did it and what came of it. The more specific your answers, the better the resume. You may also do this later: the job library is already there to see.")}</p>
              <p className="mt-1 text-sm text-slate-600">{t(
                `每讲清一件事，就记成一条「事实」（现在有 ${count} 条）。简历只用这些事实来写，不会替你编。不用一次讲完：随时可以去看岗位库，回来从停下的地方接着聊。`,
                `Each thing you describe is recorded as a fact (${count} so far). Resumes are written only from these facts and nothing is made up for you. You do not have to finish in one go: look at the job library at any time and pick it up where you stopped.`)}</p>
              <p className="mt-2 text-sm lg:hidden"><Link href="/library" className="font-medium text-blue-700 underline">{t("去岗位库", "Go to the job library")} →</Link></p>
            </div>
            {/* once setup is done, "say: start" would read as starting over: what comes next takes its place (it says how to go on with the interview) */}
            {finished ? <WhatNext locale={locale} complete={plan.complete} /> : <HandToAi locale={locale} phrase={t("开始", "start")}
              why={t("读旧简历、把经历问清楚、写第一份底稿简历，都由你自己的 AI 来做（Claude Code、Codex 或 Antigravity，用你已有的订阅，不用另外付费）。做完后刷新这一页，进度会显示在这一页上。",
                     "Reading your old resume, asking about your experience and writing your first base resume are done by your own AI (Claude Code, Codex or Antigravity, on the plan you already have, at no extra cost). Refresh this page when it is done and the progress shows on this page.")} />}
            {/* asked here, where the user waits for the AI; never by the AI, and nothing waits for the answer */}
            <ApplyAuthAsk locale={locale} value={applyAuth(profile.onboarding)} chosen={applyAuthChosen(profile.onboarding)} />
            <CommonQuestions locale={locale} answers={answers} interns={(p.seeking ?? defaultSeeking(p.grad_date?.slice(0, 7) ?? null)) !== "full_time"} />
            <VoluntaryAsk locale={locale} onboarding={profile.onboarding} />
            <div className="lg:hidden"><InterviewProgress locale={locale} plan={plan} compact /></div>
          </div>
        )}
      </div>
      {/* On a phone this column lands under the form, where the checklist would only repeat the step line and the
          "not answered yet" note above it: there it shows just the fact count (once there can be facts) and the way on. */}
      <aside className="space-y-4 text-sm">
        {step === 3 && <div className="max-lg:hidden"><InterviewProgress locale={locale} plan={plan} /></div>}
        <div className="rounded-lg border border-slate-200 p-4 max-lg:hidden">
          <p className="font-medium">{ready ? t("岗位库已经按你的条件排了", "The job library now sorts by your conditions") : t("岗位库按你的条件排，要先填这些", "Needed before the job library sorts for you")}</p>
          <ul className="mt-2 space-y-1">
            {REQUIRED.map((r) => (
              <li key={r.key} className={missing.some((m) => m.key === r.key) ? "text-slate-500" : "text-emerald-700"}>
                {missing.some((m) => m.key === r.key) ? "○" : "✓"} {r[locale]}
              </li>
            ))}
          </ul>
        </div>
        <div className={`rounded-lg border border-slate-200 p-4 ${step < 3 ? "max-lg:hidden" : ""}`}>
          <p><span className="text-2xl font-semibold">{count}</span> {t("条事实", "facts")}</p>
          <p className="mt-1 text-slate-500">{t("简历只能用这些事实。可以在「我的档案」里看、改、删。", "Resumes may use only these. See, edit or delete them in your profile.")}</p>
          <Link href="/profile" className="mt-2 inline-block text-xs underline">{t("我的档案", "Profile")}</Link>
          {count > 0 && <p className="mt-2 text-slate-500">{t("用这些事实写成的底稿简历在「我的档案」的「简历」里。", "The base resume written from them is under Resume in your profile.")} <Link href="/profile#resume"className="underline">{t("看简历", "Open it")}</Link></p>}
        </div>
        {ready ? toToday : (
          <p className="text-slate-500 max-lg:hidden">{t(`还差：${missing.map((m) => m.zh).join("、")}。填完后岗位库才会按你的条件排。`, `Still needed: ${missing.map((m) => m.en).join(", ")}. Once they're in, the job library sorts by what you look for.`)}</p>
        )}
      </aside>
    </div>
  );
}

/** Four questions nearly every form asks, for the time the user waits for their AI. The same list, and the same saved answers, as Settings ›
 *  Your answers. None has to be answered. */
function CommonQuestions({ locale, answers, interns }: { locale: Locale; answers: AnswersData; interns: boolean }) {
  const t = tFor(locale), only = ["salary", "start_date", "relocate", ...(interns ? ["return_school"] : [])];
  return (
    <section data-common-questions aria-labelledby="common-questions" className="rounded-lg border border-slate-200 p-4">
      <h2 id="common-questions" className="font-medium">{t(`申请表常问的 ${only.length} 道题（可以跳过）`, `${only.length} questions most forms ask (optional)`)}</h2>
      <p className="mb-3 mt-1 text-sm text-slate-600">{t("等 AI 的时候可以先答。答一次，以后每张表都照它填，并标黄让你核对；没设的留给你或照默认做法。以后在「设置 › 你的答案」里改。",
        "Answer them while you wait for your AI. Each answer is used on every form and marked in yellow for you to check; one you leave out stays with you or goes the default way. Change them later in Settings › Your answers.")}</p>
      <AnswersList locale={locale} initial={answers} only={only} />
    </section>
  );
}

/** The voluntary questions (race, military status, disability, LGBTQ+ ...), asked once here so the extension can fill them and mark them in yellow. Each one
 *  can stay "Prefer not to say" (what an unanswered one counts as). Users set up before this was asked here find the same list in Settings. */
function VoluntaryAsk({ locale, onboarding }: { locale: Locale; onboarding: unknown }) {
  const t = tFor(locale);
  return (
    <section data-voluntary-ask aria-labelledby="voluntary-ask" className="rounded-lg border border-slate-200 p-4">
      <h2 id="voluntary-ask" className="font-medium">{t("申请表里的自愿题（可以跳过）", "Voluntary questions on forms (optional)")}</h2>
      <p className="mt-1 text-sm text-slate-600">{t("美国的申请表常在最后问种族、服役情况、残障、LGBTQ+ 这类题。在这里选一次，插件以后遇到这些题就照它填。不想答就保持「不愿透露」。以后在「设置 › 申请表固定答案」里改。",
        "US forms often end with questions on race, military service, disability, LGBTQ+ and the like. Choose once here and the extension answers them that way from then on. Keep \"Prefer not to say\" for any you would rather not answer. Change them later in Settings › Standard form answers.")}</p>
      <VoluntaryFields locale={locale} voluntary={voluntaryOf(onboarding)} />
    </section>
  );
}

function Chips({ options, value, onChange, locale }: { options: Record<string, { zh: string; en: string }>; value: string[]; onChange: (v: string[]) => void; locale: Locale }) {
  return (
    <div className="flex flex-wrap gap-2">
      {Object.entries(options).map(([k, v]) => {
        const on = value.includes(k);
        return (
          <button type="button" key={k} aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== k) : [...value, k])}
            className={`rounded-full border px-3 py-1 text-sm ${option(on)}`}>
            {v[locale]}
          </button>
        );
      })}
    </div>
  );
}

/** One failed request: what happened, in one sentence. The form under it keeps what was typed; its button retries. */
function Failed({ text }: { text: string }) {
  return text ? <p role="alert" className="rounded-md bg-rose-50 p-3 text-sm text-rose-800">{text}</p> : null;
}

// The device's time zone is known only in the browser: null while the server renders, then the real one.
const never = () => () => {};
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || null;
const noZone = () => null;

/** The five required answers, school and major, and the time zone. Also the "what you look for" form of the profile
 *  page (compact). proposeZone: show and save the device's time zone (first run only); without it the stored zone is
 *  shown and is sent only when the user picked another one. */
export function Basics({ locale, p, onSaved, compact, proposeZone }: { locale: Locale; p: Asked; onSaved: (p: Asked) => void; compact?: boolean; proposeZone?: boolean }) {
  const t = tFor(locale);
  const [f, setF] = useState({
    needs_sponsor: p.needs_sponsor, show_no_sponsor: p.show_no_sponsor === true, visa_status: p.visa_status ?? "", grad_date: p.grad_date?.slice(0, 7) ?? "",
    target_roles: p.target_roles ?? [], target_places: p.target_places ?? [], school: p.school ?? "", degree: p.degree ?? "", major: p.major ?? "",
  });
  // "不确定": stored as "needed" (what the note under the buttons says), so it is known only while this form is open
  const [unsure, setUnsure] = useState(false);
  // DEC-016: only for "F-1 student": is the CPT or OPT approved? ("" = not answered; any other status voids the answer)
  const [f1, setF1] = useState<string>(f1Work(p.onboarding) ?? "");
  // Internship, full-time or both. Until the user picks, the answer follows the graduation date typed above it
  // (lib/labels.ts defaultSeeking); what is shown when the form is saved is what is stored.
  const [chosen, setChosen] = useState<Seeking | null>(p.seeking ?? null);
  const seeking = chosen ?? defaultSeeking(f.grad_date || null);
  const device = useSyncExternalStore(never, deviceZone, noZone);
  const [picked, setPicked] = useState<string | null>(null);
  const tz = picked ?? (proposeZone ? device : null) ?? p.timezone;
  const zones = useMemo(() => (device ? timeZones(tz) : [...new Set([...US_ZONES, tz])]), [device, tz]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const miss = missingBasics({ ...f, grad_date: f.grad_date || null, visa_status: f.visa_status || null });
  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErr("");
    // The language the user is reading now goes with the answers, so emails and AI text come in it.
    const f1Sent = f.visa_status === "f1_student" && f1 ? f1 : null;
    const r = await send<{ timezone?: string }>("/api/profile", { ...f, f1_work: f1Sent, seeking, locale, ...(picked !== null || proposeZone ? { timezone: tz } : {}) });
    setBusy(false);
    if (!r.ok) return setErr(errorText(locale, r.code));
    setPicked(null);
    setChosen(seeking);
    onSaved({ ...p, ...f, seeking, school: f.school || null, degree: f.degree || null, major: f.major || null,
      grad_date: f.grad_date ? `${f.grad_date}-01` : null, visa_status: f.visa_status || null, locale, timezone: r.data.timezone ?? tz,
      onboarding: { ...p.onboarding, f1_work: f1Sent ?? undefined } });
  }
  const label = "mb-1.5 block text-sm font-medium";
  return (
    <form onSubmit={save} className="space-y-6">
      {!compact && (
        <div>
          <h1 className="text-xl font-semibold">{t("先回答六个问题", "Six questions first")}</h1>
          <p className="mt-1 text-sm text-slate-600">{t("岗位库按这些回答筛选和排序。大约 1 分钟，之后随时能改。", "The job library filters and sorts by these answers. It takes about a minute and you can change them any time.")}{" "}
            <NoticeLink className="text-blue-700 underline" /></p>
        </div>
      )}
      <div>
        <span className={label}>{t("1. 以后需要公司为你办工作签证担保（比如 H-1B）吗？", "1. Will you need an employer to sponsor a work visa (such as H-1B)?")}</span>
        <div className="flex gap-2">
          {([["yes", t("需要", "Yes")], ["no", t("不需要", "No")], ["unsure", t("不确定", "Not sure")]] as const).map(([k, words]) => {
            const on = k === "unsure" ? unsure : !unsure && f.needs_sponsor === (k === "yes");
            return (
              <button type="button" key={k} data-sponsor={k} aria-pressed={on} onClick={() => { setUnsure(k === "unsure"); setF({ ...f, needs_sponsor: k !== "no" }); }}
                className={`rounded-md border px-4 py-1.5 text-sm ${option(on)}`}>
                {words}
              </button>
            );
          })}
        </div>
        {unsure && <p role="status" data-sponsor-unsure className="mt-1 text-xs text-amber-800">{t("先按「需要」记，申请表上也会答需要。弄清楚了随时能改；拿不准可以问学校的国际学生办公室。", "Recorded as Yes for now, and forms will say Yes too. Change it any time; your school's international student office can help you find out.")}</p>}
        <p className="mt-1 text-xs text-slate-500">{t("选「需要」：岗位库会去掉写明不担保和只招公民的岗位，有 H-1B 记录或写明欢迎 OPT/CPT 的排在前面，没查到担保记录的排在后面。选「不需要」就不按担保筛选。", "With Yes, jobs that say no or are citizens-only are left out, jobs with H-1B records or that welcome OPT/CPT come first, and jobs with no record come last. With No, sponsorship does not filter anything.")}</p>
        {f.needs_sponsor === true && (
          <label className="mt-2 flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" className="mt-0.5" checked={f.show_no_sponsor} onChange={(e) => setF({ ...f, show_no_sponsor: e.target.checked })} />
            <span>{t("也给我看写明不担保的岗位（排在最后；用 OPT 也能先去工作）。只招公民或要安全许可的仍然不显示。", "Also show jobs whose posting says no sponsorship, at the end (you could still work there on OPT). Citizens-only and clearance jobs stay hidden.")}</span>
          </label>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <span className={label} id="q-visa">{t("2. 现在的身份", "2. Current status")}</span>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" role="group" aria-labelledby="q-visa">
            {Object.entries(VISA).map(([k, v]) => (
              <button type="button" key={k} data-visa={k} aria-pressed={f.visa_status === k} onClick={() => setF({ ...f, visa_status: k })}
                className={`min-h-11 rounded-md border px-3 py-2 text-left text-sm ${option(f.visa_status === k)}`}>
                {v[locale]}
              </button>
            ))}
          </div>
        </div>
        {f.visa_status === "f1_student" && (
          <div id="f1-work" data-f1-work className="scroll-mt-28 sm:col-span-2 md:scroll-mt-20">
            <span className={label} id="q-f1-work">{t("你的 CPT 或 OPT 已经批下来了吗？", "Has your CPT or OPT been approved?")}</span>
            <div className="flex flex-wrap gap-2" role="group" aria-labelledby="q-f1-work">
              {F1_WORK_OPTIONS.map((o) => (
                <button type="button" key={o.v} aria-pressed={f1 === o.v} onClick={() => setF1(o.v)}
                  className={`rounded-md border px-4 py-1.5 text-sm ${option(f1 === o.v)}`}>
                  {o[locale]}
                </button>
              ))}
            </div>
            <p className="mt-1 text-xs text-slate-500">{t("CPT 由学校批，OPT 要等 USCIS 批下来、到 EAD 上的开始日期才算。拿不准就选不确定，并问学校的国际学生办公室。", "CPT is approved by your school; OPT counts only once USCIS has approved it and the start date on your EAD has come. If you are not sure, choose Not sure and ask your school's international student office.")}</p>
            {!f1 && <p data-f1-missing className="mt-1 text-xs text-amber-700">{t("没答之前，申请表上「现在能合法在美国工作吗」会留给你自己填。", "Until you answer, the form question \"legally authorized to work\" is left for you to fill in.")}</p>}
          </div>
        )}
        <label><span className={label}>{t("3. 毕业时间（预计的或已经毕业的年月）", "3. Graduation (expected or past, year and month)")}</span>
          <input type="month" value={f.grad_date} onChange={(e) => setF({ ...f, grad_date: e.target.value })} placeholder="2027-05" pattern="\d{4}-\d{2}"
            className="w-full rounded-md border border-slate-300 bg-white px-3 py-2" />
        </label>
      </div>
      <div>
        <span className={label}>{t("4. 你在找实习，还是全职工作？", "4. Are you looking for an internship or a full-time job?")}</span>
        <div className="flex flex-wrap gap-2" role="group" aria-label={t("在找哪一类岗位", "The kind of job you want")}>
          {(Object.keys(SEEKING) as Seeking[]).map((k) => (
            <button type="button" key={k} aria-pressed={seeking === k} onClick={() => setChosen(k)}
              className={`rounded-md border px-4 py-1.5 text-sm ${option(seeking === k)}`}>
              {SEEKING[k][locale]}
            </button>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-500">
          {chosen === null && f.grad_date && t("已按你的毕业时间先选了一项，不对可以改。", "Chosen from your graduation date; change it if it is wrong. ")}
          {t("岗位库默认只放你选的这一类。实习只放在你毕业之前开始的；全职只放应届和入门级，不放要求的工作年限比你多的。","Only the kind you choose is shown. Internships must start before you graduate; full-time jobs are new-graduate and entry-level ones, not ones that ask for more experience than you have.")}
        </p>
      </div>
      <div>
        <span className={label}>{t("5. 想做的方向（可多选）", "5. Directions you want (pick any)")}</span>
        <div className="space-y-3">
          {ROLE_GROUPS.map((g) => (
            <div key={g.key} role="group" aria-labelledby={`roles-${g.key}`} data-role-group={g.key}>
              <p id={`roles-${g.key}`} className="mb-1 text-xs text-slate-600">{g[locale]}</p>
              <Chips options={Object.fromEntries(g.roles.map((k) => [k, FUNCTION[k]]))} value={f.target_roles} onChange={(v) => setF({ ...f, target_roles: v })} locale={locale} />
            </div>
          ))}
        </div>
      </div>
      <div>
        <span className={label}>{t("6. 想去的地方（可多选）", "6. Places you want (pick any)")}</span>
        <Chips options={PLACES} value={f.target_places} onChange={(v) => setF({ ...f, target_places: v })} locale={locale} />
      </div>
      <fieldset>
        <legend className={label}>{t("学校、学位和专业（可以先空着）", "School, degree and major (optional)")}</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          <input aria-label={t("学校", "School")} placeholder={t("学校", "School")} value={f.school} onChange={(e) => setF({ ...f, school: e.target.value })} maxLength={120} className="min-w-0 rounded-md border border-slate-300 px-3 py-2" />
          <select aria-label={t("学位", "Degree")} value={f.degree} onChange={(e) => setF({ ...f, degree: e.target.value })} className="min-w-0 rounded-md border border-slate-300 bg-white px-3 py-2">
            <option value="">{t("学位", "Degree")}</option>
            {["bachelor", "master", "phd", "other"].map((k) => <option key={k} value={k}>{DEGREE[k][locale]}</option>)}
          </select>
          <input aria-label={t("专业（用英文写）", "Major")} placeholder={t("专业（用英文写）", "Major")} value={f.major} onChange={(e) => setF({ ...f, major: e.target.value })} maxLength={120} className="min-w-0 rounded-md border border-slate-300 px-3 py-2" />
        </div>
        <p className="mt-1 text-xs text-slate-500">{t(
          "岗位写明只招某个学位或点名专业时，用它来判断适不适合你（比如只招博士生的实习，硕士生的岗位库里默认不放）。你的 AI 读完旧简历后，会根据你的事实帮你填好。",
          "Used when a posting is for one degree only or names majors (an internship for PhD students is not shown to a master's student, for example). Your AI fills it in from your facts once it has read your old resume.")}</p>
      </fieldset>
      <label className="block">
        <span className={label}>{t("你的时区", "Your time zone")}</span>
        <select value={tz} onChange={(e) => setPicked(e.target.value)} className="w-full max-w-sm rounded-md border border-slate-300 bg-white px-3 py-2">
          {zones.map((z) => <option key={z} value={z}>{zoneName(locale, z)}</option>)}
        </select>
        <span className="mt-1 block text-xs text-slate-500">
          {proposeZone && t("已按这台设备选好，不对可以改。", "Chosen from this device; change it if it is wrong. ")}
          {compact
            ? t("回答申请表里关于时区和地点的问题时用它。只有你自己在这里改了，它才会变。", "Used to answer time zone and location questions on application forms. It changes only when you change it here.")
            : t("回答申请表里关于时区和地点的问题时用它。以后只有你自己在这里或「我的档案」里改，它才会变。", "Used to answer time zone and location questions on application forms. Afterwards it changes only when you change it here or in your profile.")}
        </span>
      </label>
      <Failed text={err} />
      <button disabled={busy || miss.length > 0} className="rounded-md bg-blue-700 px-5 py-2 text-white disabled:opacity-40">
        {busy ? t("正在保存…", "Saving…") : err ? t("再试一次", "Try again") : compact ? t("保存", "Save") : t("保存，下一步", "Save and continue")}
      </button>
      {miss.length > 0 && <p className="!mt-2 text-sm text-slate-500">{t(`还没答：${miss.map((m) => m.zh).join("、")}`, `Not answered yet: ${miss.map((m) => m.en).join(", ")}`)}</p>}
    </form>
  );
}

/** The resume header: asked in onboarding (step 2) and editable on the profile page (compact, with the website). */
export function HeaderForm({ locale, header, email, onSaved, compact }: { locale: Locale; header: ResumeHeader; email?: string; onSaved: (h: ResumeHeader) => void; compact?: boolean }) {
  const t = tFor(locale);
  const [h, setH] = useState<ResumeHeader>({ ...header, email: header.email || email || "" });
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const form = useRef<HTMLFormElement>(null);
  // the phone: the country code beside the box, what is wrong with the number, and the number that is saved now (one from before the
  // check stays as it is while something else is changed)
  const [dial, setDial] = useState<PhoneCode>(() => {
    // an old number without a code that can only be a Chinese one shows under +86
    const on = phoneOnFile(header.phone);
    return codeIn(header.phone) ?? (on.state === "fix" ? codeIn(on.value) : null) ?? "1";
  });
  const [phoneWhy, setPhoneWhy] = useState<PhoneWhy | null>(null);
  const [phoneSaved, setPhoneSaved] = useState(header.phone ?? "");
  // A problem with the name, the email or the phone is shown under that field, and the field is brought into view: on a phone
  // it is a screen above the button that was just pressed.
  const fieldOf = (c: string) => (c.startsWith("name_") ? "name" : c === "email_invalid" ? "email" : c === "phone_invalid" ? "phone" : "");
  const at = fieldOf(code);
  const err = code ? errorText(locale, code) : "";
  function fail(c: string) {
    setCode(c);
    const k = fieldOf(c);
    if (k) form.current?.querySelector(`[data-field="${k}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const typed = (h.phone ?? "").trim(), read = typed && typed !== phoneSaved.trim() ? readPhone(typed, dial) : null;
    const out = read?.ok ? { ...h, phone: read.value } : h;
    const problem = headerProblem(out, phoneSaved);
    if (read && !read.ok) setPhoneWhy(read.why);
    if (problem ?? (read && !read.ok)) return fail(problem ?? "phone_invalid");
    setBusy(true);
    setCode("");
    const r = await send("/api/profile", { resume_header: out, ...(compact ? {} : { locale }) });
    setBusy(false);
    if (!r.ok) return fail(r.code);
    setH(out);
    if (read?.ok) setDial(read.code);
    setPhoneSaved(out.phone ?? "");
    onSaved(out);
  }
  /** "Change to +1 ...": on the profile page the phone alone is saved at once (what else is being typed waits for Save); in onboarding it goes into the box. */
  async function fixPhone(value: string) {
    if (compact) {
      setBusy(true);
      setCode("");
      const r = await send("/api/profile", { resume_header: { phone: value } });
      setBusy(false);
      if (!r.ok) return fail(r.code);
      setPhoneSaved(value);
      onSaved({ ...header, phone: value });
    }
    setH((x) => ({ ...x, phone: value }));
    setDial(codeIn(value) ?? "1");
  }
  const field = (k: keyof ResumeHeader, label: string, hint: string, props: React.InputHTMLAttributes<HTMLInputElement>) => (
    <label key={k} data-field={k} className="block text-sm">
      <span className="mb-1 block font-medium text-slate-700">{label}</span>
      <input value={h[k] ?? ""} onChange={(e) => { setH({ ...h, [k]: e.target.value }); setCode(""); }} aria-invalid={at === k || undefined}
        className={`w-full rounded-md border px-3 py-2 ${at === k ? "border-rose-500" : "border-slate-300"}`} {...props} />
      {at === k && <span role="alert" className="mt-1 block rounded-md bg-rose-50 p-2 text-sm text-rose-800">{err}</span>}
      {hint && at !== k && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
  return (
    <form ref={form} onSubmit={save} noValidate className="grid gap-4 rounded-lg border border-slate-200 p-4 sm:grid-cols-2">
      {field("name", t("姓名（必填，用拼音或英文名）", "Name (required, in Latin letters)"),
        t("写成英文简历上要显示的样子，例如 Lin Zhou。不要写汉字：简历是英文的，汉字印不出来。", "As it should appear on an English resume, for example Lin Zhou. Latin letters only: other characters cannot be printed."),
        { autoComplete: "name", placeholder: "Lin Zhou", maxLength: 80 })}
      {field("email", t("邮箱（必填）", "Email (required)"),
        t("招聘方用这个邮箱联系你。", "Recruiters will write to this address."),
        { type: "email", autoComplete: "email", placeholder: "lin.zhou@example.edu", maxLength: 200 })}
      <PhoneField locale={locale} value={h.phone ?? ""} code={dial} onFile={phoneSaved} why={phoneWhy} busy={busy} saves={compact}
        onChange={(v, c) => { setH({ ...h, phone: v }); setDial(c); setCode(""); }} onProblem={setPhoneWhy} onFix={(v) => void fixPhone(v)} />
      {field("linkedin", t("LinkedIn 主页（没有可以空着）", "LinkedIn profile (optional)"), "", { placeholder: "linkedin.com/in/your-name", maxLength: 200, autoCapitalize: "none" })}
      {field("location", t("所在城市（用英文写）", "City and state"), t("例如 Boston, MA。", "For example Boston, MA."), { placeholder: "Boston, MA", maxLength: 80 })}
      {field("website", t("个人网站、GitHub 或作品集（没有可以空着）", "Website, GitHub or portfolio (optional)"), "", { placeholder: "github.com/your-name", maxLength: 200, autoCapitalize: "none" })}
      <div className="space-y-3 sm:col-span-2">
        <Failed text={at ? "" : err} />
        <button disabled={busy} className={`rounded-md px-5 py-2 text-white disabled:opacity-40 ${compact ? "bg-slate-900 text-sm" : "bg-blue-700"}`}>
          {busy ? t("正在保存…", "Saving…") : compact ? t("保存抬头", "Save header") : t("保存，下一步", "Save and continue")}
        </button>
      </div>
    </form>
  );
}

/** The interview is over, or the user stopped it for now (`complete` false): what happens next and where things are.
 *  It stays on the page when the user comes back, because profiles.onboarding.done is stored. */
function WhatNext({ locale, complete }: { locale: Locale; complete: boolean }) {
  const t = tFor(locale);
  return (
    <div role="status" className="rounded-md border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
      <p className="font-semibold">{complete
        ? t("访谈完成了。接下来是这样：", "The interview is finished. What happens now:")
        : t("先到这儿，已经讲的都保存了。接下来是这样：", "Paused here. Everything so far is saved. What happens now:")}</p>
      <ol className="mt-1.5 list-decimal space-y-1.5 pl-5">
        <li>
          {t("你的底稿简历在「我的档案」的「简历」里：它只用刚才记下的事实写成，在那里可以重新生成、存成 PDF。", "Your base resume is under Resume in your profile. It is written only from the facts just recorded; there you can rebuild it and save it as a PDF.")}{" "}
          <Link href="/profile#resume"className="font-medium underline">{t("看我的简历", "Open my resume")}</Link>
        </li>
        <li>
          {t("岗位库按你的条件，把最对口的排在最前面。", "The job library puts the jobs that fit you best first.")}{" "}
          <Link href="/library" className="font-medium underline">{t("去岗位库", "Go to the job library")}</Link>
        </li>
        <li>{t("看到合适的岗位，点【定制材料】：你的 AI 按这个岗位改写简历、备好申请表的答案，写好后出现在「等待投递」。你检查之后自己提交。还没想好的先点【收藏】。", "Press \"Tailor materials\" on a job you like: your AI tailors your resume to it and prepares the form answers, and the job shows up in Ready to apply. You check them and submit yourself. Not sure yet? Press \"Save\".")}</li>
      </ol>
      <p className="mt-1.5">{complete
        ? t("还想补充经历，随时接着跟你的 AI 说，或者到「我的档案」里加。", "To add more experience, tell your AI at any time or add it in your profile.")
        : t("访谈还没问完：随时回到你的 AI 那里接着答，会从停下的地方继续。经历讲得越全，定制简历越有内容可写。", "The interview is not finished: go back to your AI and answer at any time and it continues where it stopped. The more of your experience is on file, the more a tailored resume has to work with.")}</p>
    </div>
  );
}
