"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { NoticeLink } from "@/components/FirstUseNotice";
import { HandToAi } from "@/components/HandToAi";
import { tFor, type Locale } from "@/lib/i18n";
import type { PlanView } from "@/lib/interview";
import { send } from "@/lib/labels";
import { missingRequired, REQUIRED } from "@/lib/required";
import { InterviewProgress } from "./InterviewPanel";
import { nextQuestion, Wizard, type WizardState } from "./Wizard";

type Step = 1 | 2 | 3;
export type Kept = { kind: string; at: string } | null;

// Onboarding (Zane, 12-25): the user hands in the old resume, their own AI reads it and asks what only the user knows, one question at a time,
// with choices to click wherever there are choices; what is left over is reminded of on the profile and settings pages.
//   1  the old resume: a file (PDF, Word, text) or pasted text, kept in the project's .oj/ for the AI (lib/old-resume.ts); or "I have none"
//   2  "say start" to the AI: it reads the resume, records the experience, asks the questions one by one and writes the first base resume. The page
//      shows how far it is, by itself, every few seconds
//   3  the questions on the page, one at a time (Wizard.tsx): the ones the AI asked already are not asked again, and the voluntary questions and
//      what the user lets the app do are asked only here, because the AI may not see or set them
// Nothing waits on step 3, and step 3 does not wait on the AI: the user may answer on the page while the AI works.
export function OnboardingFlow({ locale, kept: kept0, state, plan, hasBase, done, zone, folder, lastStep }: {
  locale: Locale; kept: Kept; state: WizardState; plan: PlanView; hasBase: boolean; done: boolean; zone: string | null; folder: string; lastStep: number | null;
}) {
  const t = tFor(locale);
  const router = useRouter();
  const [kept, setKept] = useState(kept0);
  const [noResume, setNoResume] = useState(state.profile.onboarding && (state.profile.onboarding as { path?: string }).path === "chat");
  const [s, setS] = useState(state);
  const facts = Math.max(state.facts, s.facts);
  const handed = !!kept || facts > 0 || !!noResume;
  const finished = facts > 0 && (hasBase || done);
  // coming back: the questions, if that is where the user was and some are left; else the first step not done
  const [step, setStep] = useState<Step>(!handed ? 1 : lastStep === 3 && nextQuestion(state) !== null ? 3 : !finished ? 2 : 3);
  const names = [t("交旧简历", "Your old resume"), t("交给你的 AI", "Hand it to your AI"), t("只有你能答的题", "Questions only you can answer")];
  const short = [t("交简历", "Resume"), t("交给 AI", "Your AI"), t("你来答", "Your answers")];
  const left = nextQuestion(s) !== null;
  // the step shown, kept in a cookie of this browser: coming back, the page opens where the user left off (page.tsx)
  useEffect(() => { document.cookie = `oj_onboarding_step=${step}; path=/onboarding; max-age=${60 * 60 * 24 * 90}; samesite=lax`; }, [step]);
  const marks = [handed, finished, !left];

  // while the AI works (step 2), the progress beside it comes in by itself
  useEffect(() => {
    if (step !== 2 || finished) return;
    const id = window.setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, 8000);
    return () => window.clearInterval(id);
  }, [step, finished, router]);

  const missing = missingRequired(s.profile);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_260px]">
      <div className="min-w-0">
        <nav aria-label={t("建档进度", "Onboarding progress")} className="mb-5">
          <p className="text-sm text-slate-600">{t(`第 ${step} 步，共 3 步：`, `Step ${step} of 3: `)}<b className="text-slate-900">{names[step - 1]}</b></p>
          <ol className="mt-2 flex gap-1.5">
            {names.map((n, i) => (
              <li key={n} className="flex-1">
                <button type="button" onClick={() => setStep((i + 1) as Step)} aria-current={step === i + 1 ? "step" : undefined} data-step={i + 1} className="block w-full text-left">
                  <span className={`block h-1.5 rounded-full ${marks[i] ? "bg-emerald-600" : i + 1 === step ? "bg-blue-700" : "bg-slate-200"}`} />
                  <span className={`mt-1 block text-xs ${step === i + 1 ? "font-semibold text-slate-900" : "text-slate-600 underline"}`}>{marks[i] ? "✓ " : ""}{i + 1} <span className="sm:hidden">{short[i]}</span><span className="max-sm:hidden">{n}</span></span>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        {step === 1 && <ResumeStep locale={locale} kept={kept} facts={facts} onKept={setKept}
          onNext={() => setStep(2)} onNone={async () => { const r = await send("/api/profile", { onboarding_path: "chat" }); if (!r.ok) return false; setNoResume(true); setStep(2); return true; }} />}
        {step === 2 && (
          <div className="space-y-4">
            <div>
              <h1 className="text-xl font-semibold">{finished ? t("你的 AI 已经建好档了", "Your AI has set up your profile") : t("现在交给你的 AI", "Now hand it to your AI")}</h1>
              {!finished && <p className="mt-1 text-sm text-slate-600">{kept
                ? t("它会读你刚交的简历，把经历一段段记成「事实」，再一道一道问你只有你知道的事（能点选的出选项让你点），最后写出第一份底稿简历。答过的不会再问。",
                    "It reads the resume you just handed in, records your experience as facts, asks you what only you know one question at a time (with choices to click where there are choices) and writes your first base resume. Nothing you answered is asked again.")
                : t("你没有交简历：它会一段一段问你的学校、工作、项目和技能，记成「事实」，再一道一道问只有你知道的事，最后写出第一份底稿简历。",
                    "No resume handed in: it asks about your school, jobs, projects and skills one at a time, records them as facts, asks what only you know and writes your first base resume.")}</p>}
            </div>
            {finished ? <WhatNext locale={locale} complete={plan.complete} /> : <HandToAi locale={locale} phrase={t("开始", "start")} folder={folder} live
              why={t("读简历、把经历问清楚、写底稿简历，都由你自己电脑上的 AI 来做（Claude Code、Codex 或 Antigravity，用你已有的订阅，不用另外付费）。这一页会自己显示它做到哪了。",
                     "Reading the resume, asking about your experience and writing the base resume are done by the AI on your own computer (Claude Code, Codex or Antigravity, on the plan you already have, at no extra cost). This page shows its progress as it goes.")} />}
            <div className="lg:hidden"><InterviewProgress locale={locale} plan={plan} compact /></div>
            <p className="rounded-md border border-slate-200 bg-slate-50 p-3 text-sm text-slate-700" data-to-step3>
              {left ? t("AI 问完后，还有几题只能你在网页上点（申请表里的自愿题、投递授权）。等它的时候也可以先去点：在这里答过的，它就不再问。", "After the AI, a few questions are answered only here on the page (the voluntary form questions, what you let it do). You can do them while you wait: whatever you answer here, it does not ask again.")
                : t("网页上的题你都答完了。", "You have answered every question on the page.")}{" "}
              <button type="button" onClick={() => setStep(3)} className="font-medium text-blue-700 underline">{left ? t("去答题 →", "Answer them →") : t("看一眼 →", "Have a look →")}</button>
            </p>
          </div>
        )}
        {step === 3 && (
          <div className="space-y-4">
            <div>
              <h1 className="text-xl font-semibold">{t("只有你能答的题", "Questions only you can answer")}</h1>
              <p className="mt-1 text-sm text-slate-600">{t("一次一题，点一下就存。你的 AI 在对话里问过的，这里不再问；跳过的也不再问，之后在「我的档案」和「设置」里补。", "One at a time; a click saves it. Whatever your AI asked in the chat is not asked here, nor anything you skip: fill those in later in your profile and settings.")}</p>
            </div>
            <Wizard locale={locale} initial={s} zoneFirst={zone} onState={setS} />
            {!finished && <p className="text-sm text-slate-600">{t("经历和底稿简历由你的 AI 来做：", "Your experience and the base resume are your AI's part: ")}<button type="button" onClick={() => setStep(2)} className="text-blue-700 underline">{t("看它做到哪了", "see how far it is")}</button></p>}
          </div>
        )}
      </div>
      <aside className="space-y-4 text-sm">
        {step === 2 && <div className="max-lg:hidden"><InterviewProgress locale={locale} plan={plan} /></div>}
        <div className="rounded-lg border border-slate-200 p-4 max-lg:hidden">
          <p className="font-medium">{missing.length ? t("岗位库按你的条件排，要先有这些", "Needed before the job library sorts for you") : t("岗位库已经按你的条件排了", "The job library now sorts by your conditions")}</p>
          <ul className="mt-2 space-y-1">
            {REQUIRED.map((r) => (
              <li key={r.key} className={missing.some((m) => m.key === r.key) ? "text-slate-500" : "text-emerald-700"}>
                {missing.some((m) => m.key === r.key) ? "○" : "✓"} {r[locale]}
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-lg border border-slate-200 p-4">
          <p><span className="text-2xl font-semibold" data-fact-count>{facts}</span> {t("条事实", "facts")}</p>
          <p className="mt-1 text-slate-500">{t("简历只能用这些事实。可以在「我的档案」里看、改、删。", "Resumes may use only these. See, edit or delete them in your profile.")}</p>
          <Link href="/profile" className="mt-2 inline-block text-xs underline">{t("我的档案", "Profile")}</Link>
        </div>
        <Link href="/library" className={`block rounded-md px-4 py-2 text-center ${missing.length ? "border border-slate-300 text-slate-700 hover:bg-slate-50" : "bg-blue-700 text-white hover:bg-blue-800"}`}>
          {missing.length ? t("先看岗位库，以后再补", "See the job library first") : t("去岗位库", "Go to the job library")}</Link>
      </aside>
    </div>
  );
}

const KIND_NAME: Record<string, string> = { pdf: "PDF", docx: "Word", txt: "TXT", md: "Markdown", pasted: "" };

/** Step 1: a file (picked or dropped), or pasted text, or "I have none". */
function ResumeStep({ locale, kept, facts, onKept, onNext, onNone }: { locale: Locale; kept: Kept; facts: number; onKept: (k: Kept) => void; onNext: () => void; onNone: () => Promise<boolean> }) {
  const t = tFor(locale);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [name, setName] = useState("");
  const [read, setRead] = useState(true);
  const [paste, setPaste] = useState(false);
  const [text, setText] = useState("");
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const why = (code: string) => code === "too_big" ? t("文件太大了，最多 5 MB。", "The file is too big: 5 MB at most.")
    : code === "bad_kind" ? t("只收 PDF、Word（.docx）、.txt 或 .md。别的格式请另存成 PDF，或者把文字贴进来。", "Only PDF, Word (.docx), .txt or .md. Save other kinds as a PDF, or paste the text.")
    : code === "empty" ? t("里面是空的。", "It is empty.") : t("没存上，请再试一次。", "That did not save. Please try again.");
  async function upload(f: File) {
    setBusy(true);
    setErr("");
    const form = new FormData();
    form.append("file", f);
    const r = await send<{ resume: { kind: string; at: string }; read: boolean }>("/api/onboarding/resume", form);
    setBusy(false);
    if (!r.ok) return setErr(why(r.code));
    setName(f.name);
    setRead(r.data.read);
    onKept({ kind: r.data.resume.kind, at: r.data.resume.at });
  }
  async function savePaste() {
    setBusy(true);
    setErr("");
    const r = await send<{ resume: { kind: string; at: string } }>("/api/onboarding/resume", { text });
    setBusy(false);
    if (!r.ok) return setErr(why(r.code));
    setName("");
    setRead(true);
    setPaste(false);
    onKept({ kind: "pasted", at: r.data.resume.at });
  }
  async function remove() {
    setBusy(true);
    await send("/api/onboarding/resume", undefined, "DELETE");
    setBusy(false);
    setName("");
    onKept(null);
  }
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-semibold">{t("先把你的旧简历交给我们", "First, hand in your old resume")}</h1>
        <p className="mt-1 text-sm text-slate-600">{t("你的 AI 会读它，把经历记下来，再只问简历上没有、只有你知道的事。文件只存在这台电脑上（项目里的 .oj 文件夹），不上传到任何地方。",
          "Your AI reads it, records your experience, and then asks only what the resume does not say. The file stays on this computer (the project's .oj folder) and is uploaded nowhere.")}{" "}
          <NoticeLink className="text-blue-700 underline" /></p>
      </div>
      {kept ? (
        <div role="status" data-resume-kept className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <p className="font-medium">✓ {kept.kind === "pasted" ? t("收到了你贴的简历文字。", "Got the resume text you pasted.") : t(`收到了：${name || t("你的简历", "your resume")}（${KIND_NAME[kept.kind] ?? kept.kind}）。`, `Got it: ${name || "your resume"} (${KIND_NAME[kept.kind] ?? kept.kind}).`)}</p>
          {!read && <p className="mt-1 text-amber-800" data-resume-unread>{t("这台电脑读不出这个 PDF 里的文字（可能是扫描件）。Claude Code 能直接读图；用 Codex 或 Antigravity 的话，最好把文字贴进来。", "This computer cannot read the text in this PDF (it may be a scan). Claude Code can read it as an image; with Codex or Antigravity, pasting the text works better.")}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={onNext} className="rounded-md bg-blue-700 px-4 py-2 text-white hover:bg-blue-800">{t("下一步：交给你的 AI", "Next: hand it to your AI")}</button>
            <button type="button" disabled={busy} onClick={() => void remove()} className="rounded-md border border-slate-300 bg-white px-3 py-2 text-slate-700 hover:bg-slate-50">{t("换一份", "Use another one")}</button>
          </div>
        </div>
      ) : (
        <>
          <label data-resume-drop onDragOver={(e) => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
            onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files?.[0]; if (f) void upload(f); }}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed px-4 py-8 text-center ${over ? "border-blue-500 bg-blue-50" : "border-slate-300 bg-white hover:bg-slate-50"}`}>
            <span className="text-base font-medium text-slate-900">{busy ? t("正在存…", "Saving…") : t("点这里选文件，或者把文件拖进来", "Click to choose a file, or drop it here")}</span>
            <span className="mt-1 text-xs text-slate-500">{t("PDF、Word（.docx）、.txt 或 .md，最多 5 MB", "PDF, Word (.docx), .txt or .md, up to 5 MB")}</span>
            <input ref={input} type="file" accept=".pdf,.docx,.txt,.md,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown"
              className="sr-only" disabled={busy} onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); e.target.value = ""; }} />
          </label>
          {paste ? (
            <div className="space-y-2">
              <textarea aria-label={t("简历文字", "Resume text")} value={text} onChange={(e) => setText(e.target.value)} rows={10} maxLength={60000}
                placeholder={t("打开你的简历，全选、复制，粘贴到这里", "Open your resume, select all, copy, and paste it here")} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
              <button type="button" disabled={busy || !text.trim()} onClick={() => void savePaste()} className="rounded-md bg-blue-700 px-4 py-2 text-sm text-white disabled:opacity-40">{t("保存", "Save")}</button>
            </div>
          ) : (
            <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
              <button type="button" onClick={() => setPaste(true)} className="text-blue-700 underline">{t("改成贴文字", "Paste the text instead")}</button>
              <button type="button" data-no-resume onClick={async () => { setErr(""); if (!(await onNone())) setErr(why("")); }} className="text-slate-600 underline">{facts > 0 ? t("不用交了，经历已经记下了", "Not needed: your experience is recorded") : t("我没有简历，跟 AI 聊着建", "I have no resume: build it by talking to my AI")}</button>
            </div>
          )}
        </>
      )}
      {err && <p role="alert" className="rounded-md bg-rose-50 p-3 text-sm text-rose-800">{err}</p>}
    </div>
  );
}

/** The interview is over, or the user stopped it for now (`complete` false): what happens next and where things are. */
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
          <Link href="/profile#resume" className="font-medium underline">{t("看我的简历", "Open my resume")}</Link>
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
