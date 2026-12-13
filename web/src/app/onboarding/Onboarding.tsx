"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { HandToAi } from "@/components/HandToAi";
import { aiLimitText, parseAiLimit } from "@/lib/ai-limit-text";
import { tFor, type Locale } from "@/lib/i18n";
import type { PlanView } from "@/lib/interview";
import { defaultSeeking, DEGREE, errorText, FUNCTION, PLACES, SEEKING, send, VISA, zoneName, type Seeking } from "@/lib/labels";
import { headerProblem, headerReady, missingBasics, missingRequired, REQUIRED, timeZones, US_ZONES } from "@/lib/required";
import type { Profile, ResumeHeader } from "@/lib/types";
import { InterviewProgress, QuickReplies } from "./InterviewPanel";

type Turn = { role: "user" | "assistant"; kind: string; content: string };
type Step = 1 | 2 | 3 | 4;
/** The profile with the answer to "internship, full-time or both" (profiles.seeking, db/parts/70_match.sql). */
export type Asked = Profile & { seeking?: Seeking | null };

// Onboarding in four steps: the five required answers (a form: they decide what the feed may show), the resume header
// (printed on every resume, so it is asked before the first one exists), then the path (an old resume, or talking it
// through), then the conversation. The feed starts as soon as steps 1 and 2 are complete; steps 3 and 4 can wait.
export function Onboarding({ locale, profile, email, turns: turns0, factCount: count0, hasAi, opener, plan: plan0 }: {
  locale: Locale; profile: Asked; email: string; turns: Turn[]; factCount: number; hasAi: boolean; opener: string; plan: PlanView;
}) {
  const t = tFor(locale);
  const [p, setP] = useState(profile);
  const [step, setStep] = useState<Step>(missingBasics(profile).length ? 1 : !headerReady(profile.resume_header) ? 2 : turns0.length ? 4 : 3);
  const [path, setPath] = useState<"resume" | "chat" | null>(profile.onboarding?.path === "resume" ? "resume" : turns0.length ? "chat" : null);
  const [count, setCount] = useState(count0);
  // the interview plan (lib/interview.ts): every answer returns the new one; after a refresh the server's wins
  const [plan, setPlan] = useState(plan0);
  const [planSeen, setPlanSeen] = useState(plan0);
  if (planSeen !== plan0) { setPlanSeen(plan0); setPlan(plan0); }
  // The device's time zone is proposed once, the first time the basics are saved. After that it changes only when the
  // user picks another one.
  const [zoneKept, setZoneKept] = useState(missingBasics(profile).length === 0);
  const missing = missingRequired(p);
  const ready = missing.length === 0;
  const open = (n: number) => n === 1 || (n === 2 && !missingBasics(p).length) || (n >= 3 && ready);
  const names = [t("求职条件", "Basics"), t("简历抬头", "Resume header"), t("建档方式", "How to start"), t("你的经历", "Your experience")];
  const uploaded = turns0.some((x) => x.kind === "resume");
  // While the user is still choosing how to give their experience, going to the jobs is the second choice, not the
  // main one: without facts no resume can be written for a job they want.
  const toToday = step === 3 && count === 0 ? (
    <Link href="/today" className="block rounded-md border border-slate-300 px-4 py-2 text-center text-slate-700 hover:bg-slate-50">{t("以后再补经历，先看今天的岗位", "Do this later and see today's jobs first")}</Link>
  ) : (
    <Link href="/today" className="block rounded-md bg-blue-700 px-4 py-2 text-center text-white hover:bg-blue-800">{t("去看今天的岗位", "See today's jobs")}</Link>
  );

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_260px]">
      <div className="min-w-0">
        <nav aria-label={t("建档进度", "Onboarding progress")} className="mb-5">
          <p className="text-sm text-slate-600">{t(`第 ${step} 步，共 4 步：`, `Step ${step} of 4: `)}<b className="text-slate-900">{names[step - 1]}</b></p>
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
            onSaved={(np) => { setP(np); setZoneKept(true); setStep(!headerReady(np.resume_header) ? 2 : turns0.length ? 4 : 3); }} />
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
              onSaved={(h) => { setP({ ...p, resume_header: h }); setStep(turns0.length ? 4 : 3); }} />
          </div>
        )}
        {step === 3 && (
          <div className="space-y-3">
            <h1 className="text-xl font-semibold">{t("怎么把你的经历告诉我们？", "How do you want to tell us your experience?")}</h1>
            <p className="text-sm text-slate-600">{t(
              "简历只能用你讲过的经历来写，所以需要先把它们记下来。两种方式选一种，之后还可以随时补充。这一步可以晚点再做：今天的岗位已经可以看了。",
              "Resumes are written only from the experience you give us, so it has to be recorded first. Pick one of the two ways; you can add more at any time. You may also do this later: today's jobs are already there to see.")}</p>
            {!hasAi && (
              <HandToAi locale={locale} phrase={t("开始", "start")}
                why={t("读旧简历、把经历问清楚、写第一份底稿简历，都由你自己的 AI 来做（用你已有的 Claude 或 ChatGPT 订阅，网页不需要 Key）。下面三项先在这里填好也行，你的 AI 也会问。",
                       "Reading your old resume, asking about your experience and writing your first base resume are done by your own AI (with the Claude or ChatGPT plan you already have; the app needs no key). You can fill in the basics here first, or your AI will ask.")} />
            )}
            <button type="button" disabled={!hasAi} onClick={() => { setPath("resume"); setStep(4); }} className="block w-full rounded-lg border border-slate-300 p-4 text-left hover:border-blue-600 disabled:opacity-50">
              <b>{t("上传旧简历，再补几个问题", "Upload an old resume, then answer a few questions")}</b>
              <p className="mt-1 text-sm text-slate-600">{t("PDF 或者直接粘贴文字，中文英文都可以。读出的每一条都能看到原文出处，之后只问缺的。大约 1 分钟。", "A PDF or pasted text, in Chinese or English. Every fact read shows the line it came from; then only what is missing is asked. About 1 minute.")}</p>
            </button>
            <button type="button" disabled={!hasAi} onClick={() => { setPath("chat"); setStep(4); }} className="block w-full rounded-lg border border-slate-300 p-4 text-left hover:border-blue-600 disabled:opacity-50">
              <b>{t("没有简历，对话从头说", "No resume: talk it through")}</b>
              <p className="mt-1 text-sm text-slate-600">{t("一次一个问题，从最近的经历问起，用中文或英文回答都可以。大约 10 分钟；中途离开，回来能接着聊。", "One question at a time, starting with your latest experience; answer in Chinese or English. About 10 minutes; leave at any time and pick up later.")}</p>
            </button>
          </div>
        )}
        {step === 4 && (
          <div className="space-y-4">
            <div>
              <h1 className="text-xl font-semibold">{t("讲讲你的经历", "Tell us your experience")}</h1>
              <p className="mt-1 text-sm text-slate-600">{t(
                "这一步像简历顾问的第一次访谈：一段经历一段经历地问，每段问清背景、你自己具体做了什么、怎么做的、结果怎样。答得越具体，简历越好写。",
                "This step works like a first session with a resume coach: one experience at a time, with questions on the setting, what you did yourself, how you did it and what came of it. The more specific your answers, the better the resume.")}</p>
              <p className="mt-1 text-sm text-slate-600">{t(
                `每讲清一件事，就记成一条「事实」（现在有 ${count} 条）。简历只用这些事实来写，不会替你编。不用一次讲完：随时可以去看今天的岗位，回来从停下的地方接着聊。`,
                `Each thing you describe is recorded as a fact (${count} so far). Resumes are written only from these facts and nothing is made up for you. You do not have to finish in one go: see today's jobs at any time and pick it up where you stopped.`)}</p>
              <p className="mt-2 text-sm lg:hidden"><Link href="/today" className="font-medium text-blue-700 underline">{t("去看今天的岗位", "See today's jobs")} →</Link></p>
            </div>
            {path === "resume" && !uploaded ? (
              <>
                <ResumeUpload locale={locale} onDone={(n) => setCount((c) => c + n)} />
                <button type="button" onClick={() => setPath("chat")} className="text-sm text-slate-600 underline">{t("没有简历？改用对话", "No resume? Talk it through instead")}</button>
              </>
            ) : (
              <>
                {!hasAi && (
                  <HandToAi locale={locale} phrase={t("开始", "start")}
                    why={t("这一步的对话交给你自己的 AI：它会读你的旧简历、一次问一个问题，把你说的记成事实，再写好底稿简历。", "This conversation is handed to your own AI: it reads your old resume, asks one question at a time, records what you say as facts, and writes your base resume.")} />
                )}
                <div className="lg:hidden"><InterviewProgress locale={locale} plan={plan} compact /></div>
                <Chat locale={locale} initial={turns0} opener={opener} hasAi={hasAi} done0={!!profile.onboarding?.done && count0 > 0} plan={plan} onPlan={setPlan} onFacts={(n) => setCount((c) => c + n)} />
              </>
            )}
          </div>
        )}
      </div>
      {/* On a phone this column lands under the form, where the checklist would only repeat the step line and the
          "not answered yet" note above it: there it shows just the fact count (once there can be facts) and the way on. */}
      <aside className="space-y-4 text-sm">
        {step === 4 && !(path === "resume" && !uploaded) && <div className="max-lg:hidden"><InterviewProgress locale={locale} plan={plan} /></div>}
        <div className="rounded-lg border border-slate-200 p-4 max-lg:hidden">
          <p className="font-medium">{t("开始推送前要填的", "Needed before the feed starts")}</p>
          <ul className="mt-2 space-y-1">
            {REQUIRED.map((r) => (
              <li key={r.key} className={missing.some((m) => m.key === r.key) ? "text-slate-500" : "text-emerald-700"}>
                {missing.some((m) => m.key === r.key) ? "○" : "✓"} {r[locale]}
              </li>
            ))}
          </ul>
        </div>
        <div className={`rounded-lg border border-slate-200 p-4 ${step < 4 ? "max-lg:hidden" : ""}`}>
          <p><span className="text-2xl font-semibold">{count}</span> {t("条事实", "facts")}</p>
          <p className="mt-1 text-slate-500">{t("简历只能用这些事实。可以在「我的档案」里看、改、删。", "Resumes may use only these. See, edit or delete them in your profile.")}</p>
          <Link href="/profile" className="mt-2 inline-block text-xs underline">{t("我的档案", "Profile")}</Link>
          {count > 0 && <p className="mt-2 text-slate-500">{t("用这些事实写成的底稿简历在导航栏的「简历」里。", "The base resume written from them is under Resume in the navigation.")} <Link href="/resume" className="underline">{t("看简历", "Open it")}</Link></p>}
        </div>
        {ready ? toToday : (
          <p className="text-slate-500 max-lg:hidden">{t(`还差：${missing.map((m) => m.zh).join("、")}。填完就开始推送。`, `Still needed: ${missing.map((m) => m.en).join(", ")}. The feed starts once they are done.`)}</p>
        )}
      </aside>
    </div>
  );
}

function Chips({ options, value, onChange, locale }: { options: Record<string, { zh: string; en: string }>; value: string[]; onChange: (v: string[]) => void; locale: Locale }) {
  return (
    <div className="flex flex-wrap gap-2">
      {Object.entries(options).map(([k, v]) => {
        const on = value.includes(k);
        return (
          <button type="button" key={k} aria-pressed={on} onClick={() => onChange(on ? value.filter((x) => x !== k) : [...value, k])}
            className={`rounded-full border px-3 py-1 text-sm ${on ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300 text-slate-700 hover:border-slate-500"}`}>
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
    const r = await send<{ timezone?: string }>("/api/profile", { ...f, seeking, locale, ...(picked !== null || proposeZone ? { timezone: tz } : {}) });
    setBusy(false);
    if (!r.ok) return setErr(errorText(locale, r.code));
    setPicked(null);
    setChosen(seeking);
    onSaved({ ...p, ...f, seeking, school: f.school || null, degree: f.degree || null, major: f.major || null,
      grad_date: f.grad_date ? `${f.grad_date}-01` : null, visa_status: f.visa_status || null, locale, timezone: r.data.timezone ?? tz });
  }
  const label = "mb-1.5 block text-sm font-medium";
  return (
    <form onSubmit={save} className="space-y-6">
      {!compact && (
        <div>
          <h1 className="text-xl font-semibold">{t("先回答六个问题", "Six questions first")}</h1>
          <p className="mt-1 text-sm text-slate-600">{t("我们按这些回答每天给你挑岗位。大约 1 分钟，之后随时能改。", "We pick your jobs each day from these answers. It takes about a minute and you can change them at any time.")}</p>
        </div>
      )}
      <div>
        <span className={label}>{t("1. 以后需要公司为你办工作签证担保（比如 H-1B）吗？", "1. Will you need an employer to sponsor a work visa (such as H-1B)?")}</span>
        <div className="flex gap-2">
          {[true, false].map((v) => (
            <button type="button" key={String(v)} aria-pressed={f.needs_sponsor === v} onClick={() => setF({ ...f, needs_sponsor: v })}
              className={`rounded-md border px-4 py-1.5 text-sm ${f.needs_sponsor === v ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300"}`}>
              {v ? t("需要", "Yes") : t("不需要", "No")}
            </button>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-500">{t("不确定就选「需要」：我们会去掉写明不担保和只招公民的岗位，有 H-1B 记录或写明欢迎 OPT/CPT 的排在前面，没查到担保记录的排在后面。选「不需要」就不按担保筛选。", "Not sure? Choose Yes: jobs that say no or are citizens-only are left out, jobs with H-1B records or that welcome OPT/CPT come first, and jobs with no record come last. With No, sponsorship does not filter anything.")}</p>
        {f.needs_sponsor === true && (
          <label className="mt-2 flex items-start gap-2 text-sm text-slate-700">
            <input type="checkbox" className="mt-0.5" checked={f.show_no_sponsor} onChange={(e) => setF({ ...f, show_no_sponsor: e.target.checked })} />
            <span>{t("也给我看写明不担保的岗位（排在最后；用 OPT 也能先去工作）。只招公民或要安全许可的仍然不显示。", "Also show jobs whose posting says no sponsorship, at the end (you could still work there on OPT). Citizens-only and clearance jobs stay hidden.")}</span>
          </label>
        )}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <label><span className={label}>{t("2. 现在的身份", "2. Current status")}</span>
          <select value={f.visa_status} onChange={(e) => setF({ ...f, visa_status: e.target.value })} className="w-full rounded-md border border-slate-300 bg-white px-3 py-2">
            <option value="">{t("请选择", "Choose")}</option>
            {Object.entries(VISA).map(([k, v]) => <option key={k} value={k}>{v[locale]}</option>)}
          </select>
        </label>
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
              className={`rounded-md border px-4 py-1.5 text-sm ${seeking === k ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300"}`}>
              {SEEKING[k][locale]}
            </button>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-500">
          {chosen === null && f.grad_date && t("已按你的毕业时间先选了一项，不对可以改。", "Chosen from your graduation date; change it if it is wrong. ")}
          {t("我们只推你选的这一类。实习只推在你毕业之前开始的；全职只推应届和入门级，不推要求的工作年限比你多的。", "Only the kind you choose is shown. Internships must start before you graduate; full-time jobs are new-graduate and entry-level ones, not ones that ask for more experience than you have.")}
        </p>
      </div>
      <div>
        <span className={label}>{t("5. 想做的方向（可多选）", "5. Directions you want (pick any)")}</span>
        <Chips options={Object.fromEntries(Object.entries(FUNCTION).filter(([k]) => k !== "other"))} value={f.target_roles} onChange={(v) => setF({ ...f, target_roles: v })} locale={locale} />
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
          "岗位写明只招某个学位或点名专业时，用它来判断适不适合你（比如只招博士生的实习不会推给硕士生）。上传旧简历时会自动读出来。",
          "Used when a posting is for one degree only or names majors (an internship for PhD students is not shown to a master's student, for example). It is read from your resume if you upload one.")}</p>
      </fieldset>
      <label className="block">
        <span className={label}>{t("你的时区", "Your time zone")}</span>
        <select value={tz} onChange={(e) => setPicked(e.target.value)} className="w-full max-w-sm rounded-md border border-slate-300 bg-white px-3 py-2">
          {zones.map((z) => <option key={z} value={z}>{zoneName(locale, z)}</option>)}
        </select>
        <span className="mt-1 block text-xs text-slate-500">
          {proposeZone && t("已按这台设备选好，不对可以改。", "Chosen from this device; change it if it is wrong. ")}
          {t("回答申请表里关于时区和地点的问题时用它。以后只有你自己在这里或「我的档案」里改，它才会变。", "Used to answer time zone and location questions on application forms. Afterwards it changes only when you change it here or in your profile.")}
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
  // A problem with the name or the email is shown under that field, and the field is brought into view: on a phone
  // it is a screen above the button that was just pressed.
  const at = code.startsWith("name_") ? "name" : code === "email_invalid" ? "email" : "";
  const err = code ? errorText(locale, code) : "";
  function fail(c: string) {
    setCode(c);
    const k = c.startsWith("name_") ? "name" : c === "email_invalid" ? "email" : "";
    if (k) form.current?.querySelector(`[data-field="${k}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" });
  }
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const problem = headerProblem(h);
    if (problem) return fail(problem);
    setBusy(true);
    setCode("");
    const r = await send("/api/profile", { resume_header: h, ...(compact ? {} : { locale }) });
    setBusy(false);
    if (!r.ok) return fail(r.code);
    onSaved(h);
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
      {field("phone", t("电话（建议填美国号码）", "Phone (a US number if you have one)"), t("没有可以先空着。", "Leave it empty if you have none yet."),
        { type: "tel", autoComplete: "tel", placeholder: "+1 617 555 0123", maxLength: 40 })}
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

function ResumeUpload({ locale, onDone }: { locale: Locale; onDone: (n: number) => void }) {
  const t = tFor(locale);
  const router = useRouter();
  const [text, setText] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function go() {
    setBusy(true);
    setErr("");
    const fd = new FormData();
    if (file) fd.set("file", file);
    else fd.set("text", text);
    const r = await send<{ added: number }>("/api/onboarding/resume", fd);
    setBusy(false);
    if (!r.ok) {
      const lim = parseAiLimit(r.data);
      return setErr(lim ? aiLimitText(t, lim) : errorText(locale, r.code));
    }
    onDone(Number(r.data.added) || 0);
    router.refresh(); // the page now has the resume turn and the first question
  }
  return (
    <div className="rounded-lg border border-slate-200 p-4">
      <p className="font-medium">{t("上传旧简历", "Upload your resume")}</p>
      <p className="mt-1 text-sm text-slate-600">{t("你上传或粘贴的简历会原样交给 AI 读取，包括上面的姓名和联系方式。不想让 AI 看到的内容，请先删掉再上传。", "The resume you upload or paste is read by the AI as it is, including the name and contact details on it. Remove anything you do not want the AI to see before you upload.")}</p>
      <input type="file" accept="application/pdf" disabled={busy} onChange={(e) => { setFile(e.target.files?.[0] ?? null); setErr(""); }} className="mt-3 block w-full text-sm" />
      <p className="mt-1 text-xs text-slate-500">{t("PDF，最大 5 MB。", "PDF, at most 5 MB.")}</p>
      <p className="my-2 text-center text-xs text-slate-500">{t("或者粘贴文字", "or paste the text")}</p>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} disabled={!!file || busy}
        className="w-full rounded-md border border-slate-300 p-2 text-sm" placeholder={t("把简历全文粘贴到这里（至少 80 个字符）", "Paste the whole resume here (at least 80 characters)")} />
      <div className="mt-2 space-y-2">
        <Failed text={err} />
        {busy && <p role="status" className="text-sm text-slate-600">{t("AI 正在读你的简历，通常要 30 到 60 秒。请不要关闭或刷新这个页面。", "The AI is reading your resume. This usually takes 30 to 60 seconds; please keep this page open.")}</p>}
        <button type="button" onClick={go} disabled={busy || (!file && text.trim().length < 80)} className="rounded-md bg-blue-700 px-4 py-2 text-sm text-white disabled:opacity-40">
          {busy ? t("正在读…", "Reading…") : err ? t("再试一次", "Try again") : t("读取", "Read it")}
        </button>
      </div>
    </div>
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
          {t("你的底稿简历在导航栏的「简历」里：它只用刚才记下的事实写成，在那一页可以重新生成、存成 PDF。", "Your base resume is under Resume in the navigation. It is written only from the facts just recorded; on that page you can rebuild it and save it as a PDF.")}{" "}
          <Link href="/resume" className="font-medium underline">{t("看我的简历", "Open my resume")}</Link>
        </li>
        <li>
          {t("每天按你的条件挑一批新岗位，放在「今天的岗位」。", "Each day a new set of jobs picked for your answers is on Today.")}{" "}
          <Link href="/today" className="font-medium underline">{t("去看今天的岗位", "See today's jobs")}</Link>
        </li>
        <li>{t("看到想投的岗位就点「想投」：我们按这个岗位改写简历、备好申请表的答案，你检查之后自己去公司网站提交。", "Press Want on a job you like: we tailor your resume to it and prepare the answers for its application form. You check them and submit on the company's site yourself.")}</li>
      </ol>
      <p className="mt-1.5">{complete
        ? t("还想补充经历，随时在下面接着说，或者到「我的档案」里加。", "To add more experience, keep answering below at any time or add it in your profile.")
        : t("访谈还没问完：随时回到这里接着答，会从停下的地方继续。经历讲得越全，定制简历越有内容可写。", "The interview is not finished: come back and answer at any time and it continues where it stopped. The more of your experience is on file, the more a tailored resume has to work with.")}</p>
    </div>
  );
}

function Chat({ locale, initial, opener, hasAi, done0, plan, onPlan, onFacts }: {
  locale: Locale; initial: Turn[]; opener: string; hasAi: boolean; done0: boolean; plan: PlanView; onPlan: (p: PlanView) => void; onFacts: (n: number) => void;
}) {
  const t = tFor(locale);
  const fromServer = (ts: Turn[]): Turn[] => (ts.length ? ts : [{ role: "assistant", kind: "chat", content: opener }]);
  const [turns, setTurns] = useState<Turn[]>(fromServer(initial));
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) { setSeen(initial); setTurns(fromServer(initial)); } // after a refresh the stored conversation wins
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [done, setDone] = useState(done0);
  const box = useRef<HTMLDivElement>(null);
  // keep the latest turn in view by scrolling the conversation itself, never the page (on a phone the page would jump)
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [turns, busy]);
  // `quick`: one of the one-press answers (InterviewPanel QuickReplies); what is being typed in the box stays there
  async function sendMsg(e?: React.FormEvent, quick?: string) {
    e?.preventDefault();
    const text = (quick ?? msg).trim();
    if (!text || busy) return;
    const before = turns;
    setTurns([...before, { role: "user", kind: "chat", content: text }]);
    if (!quick) setMsg("");
    setErr("");
    setBusy(true);
    const r = await send<{ reply: string; added: number; dropped: number; full: boolean; done: boolean; plan?: PlanView }>("/api/onboarding", { message: text });
    setBusy(false);
    if (!r.ok) {
      // back to how it was: the answer returns to the box, ready to be sent again (the server keeps one copy of a
      // message that is sent twice in a row)
      setTurns(before);
      if (!quick) setMsg(text);
      const lim = parseAiLimit(r.data);
      return setErr(lim ? aiLimitText(t, lim) : errorText(locale, r.code));
    }
    const j = r.data;
    const notes: Turn[] = [];
    if (j.added > 0) notes.push({ role: "assistant", kind: "note", content: t(`已记下 ${j.added} 条事实。`, j.added === 1 ? "1 fact recorded." : `${j.added} facts recorded.`) });
    if (j.dropped > 0) notes.push({ role: "assistant", kind: "note", content: t("有内容没有记下：在你的原话里找不到依据。如果确实是你的经历，请用自己的话再讲一遍。", "Something was not recorded because it could not be traced to your own words. If it is your experience, please describe it again in your own words.") });
    if (j.full) notes.push({ role: "assistant", kind: "note", content: errorText(locale, "facts_full") });
    setTurns([...before, { role: "user", kind: "chat", content: text }, ...notes, { role: "assistant", kind: "chat", content: String(j.reply ?? "") }]);
    if (j.added) onFacts(j.added);
    if (j.plan) onPlan(j.plan);
    setDone((was) => was || !!j.done); // once finished it stays finished: adding more later does not reopen onboarding
  }
  return (
    <div className="rounded-lg border border-slate-200">
      <div ref={box} className="max-h-[50vh] space-y-3 overflow-y-auto p-4" aria-live="polite">
        {turns.map((x, i) => x.kind === "note" ? (
          <p key={i} className="text-xs text-emerald-700">{x.content}</p>
        ) : (
          <div key={i} className={x.role === "user" ? "text-right" : ""}>
            <div className={`inline-block max-w-[85%] whitespace-pre-wrap break-words rounded-lg px-3 py-2 text-left text-sm ${x.role === "user" ? "bg-blue-700 text-white" : "bg-slate-100 text-slate-800"}`}>
              {x.kind === "resume" ? t("（已上传简历）", "(Resume shared)") : x.content}
            </div>
          </div>
        ))}
        {busy && <p role="status" className="text-sm text-slate-500">{t("AI 正在看你的回答，通常要 5 到 20 秒…", "The AI is reading your answer. This usually takes 5 to 20 seconds…")}</p>}
      </div>
      {(err || done) && (
        <div className="space-y-2 border-t border-slate-200 p-3">
          {err && (
            <div role="alert" className="flex flex-wrap items-center gap-2 rounded-md bg-rose-50 p-3 text-sm text-rose-800">
              <span className="min-w-0 flex-1">{err}</span>
              <button type="button" onClick={() => sendMsg()} disabled={busy || !msg.trim()} className="shrink-0 rounded-md border border-rose-300 bg-white px-3 py-1 disabled:opacity-40">{t("再试一次", "Try again")}</button>
            </div>
          )}
          {done && <WhatNext locale={locale} complete={plan.complete} />}
        </div>
      )}
      {hasAi && <QuickReplies locale={locale} plan={plan} disabled={busy} onPick={(text) => sendMsg(undefined, text)} />}
      <form onSubmit={sendMsg} className="flex gap-2 p-3">
        <textarea value={msg} onChange={(e) => setMsg(e.target.value)} rows={2} disabled={!hasAi} maxLength={12000}
          aria-label={t("你的回答", "Your answer")}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); sendMsg(); } }}
          className="min-w-0 flex-1 resize-none rounded-md border border-slate-300 p-2 text-sm"
          placeholder={hasAi ? t("在这里回答，中文英文都可以", "Your answer, in Chinese or English") : t("这一步交给你的 AI（见上方）", "Handed to your AI (see above)")} />
        <button disabled={busy || !hasAi || !msg.trim()} className="shrink-0 rounded-md bg-blue-700 px-4 text-sm text-white disabled:opacity-40">{busy ? "…" : t("发送", "Send")}</button>
      </form>
    </div>
  );
}
