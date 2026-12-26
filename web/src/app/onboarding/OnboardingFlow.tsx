"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { NoticeLink } from "@/components/FirstUseNotice";
import { HandToAi } from "@/components/HandToAi";
import { btn } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { send } from "@/lib/labels";
import { missingRequired, REQUIRED } from "@/lib/required";
import type { TalkView } from "@/lib/setup-run";
import { InterviewProgress } from "./InterviewPanel";
import { StoryStep, TalkStatus, useTalk } from "./StoryStep";
import { nextQuestion, Wizard, type WizardState } from "./Wizard";

type Step = 1 | 2 | 3 | 4;
export type Kept = { kind: string; at: string } | null;

// Onboarding (product owner, 2026-12-25): this page alone is enough, and so is talking to the user's own AI; nobody is sent from one to the other. Both work on the
// same record (the facts, the profile, the interview's plan), so a user may change over at any point and nothing is asked twice.
//   1  the old resume: a file (PDF, Word, text) or pasted text, kept in the project's .oj/ (lib/old-resume.ts); or "I have none"
//   2  what they look for, one click each (Wizard.tsx). The user's AI reads the resume meanwhile (lib/setup-run.ts)
//   3  their experience, one question at a time (StoryStep.tsx); then the AI writes the base resume in the background
//   4  what application forms ask, the voluntary questions, what the app may do, and one look at the other settings (Wizard.tsx)
// Any step can be opened at any time.
export function OnboardingFlow({ locale, kept: kept0, state, talk: talk0, zone, folder, lastStep }: {
  locale: Locale; kept: Kept; state: WizardState; talk: TalkView; zone: string | null; folder: string; lastStep: number | null;
}) {
  const t = tFor(locale);
  const [kept, setKept] = useState(kept0);
  const [noResume, setNoResume] = useState(state.profile.onboarding && (state.profile.onboarding as { path?: string }).path === "chat");
  const [s, setS] = useState(state);
  const talk = useTalk(talk0), facts = talk.view.facts;
  const handed = facts > 0 || !!noResume || (!!kept && kept0 !== null);
  const told = talk.view.plan.complete && facts > 0 && !talk.view.ask;
  const left2 = nextQuestion(s, [], ["looking"]) !== null, left4 = nextQuestion(s, [], ["forms", "settings"]) !== null;
  // coming back: where the user was if that is not done, else the first step that is not. Never past a resume nobody handed in, or past what the
  // library and the questions about the experience are sorted by
  const open = [!handed, left2, !told, left4], first = (open.indexOf(true) + 1 || 4) as Step;
  const [step, setStepNow] = useState<Step>(lastStep && open[lastStep - 1] && !open.slice(0, Math.min(2, lastStep - 1)).includes(true) ? (lastStep as Step) : first);
  const names = [t("交旧简历", "Your old resume"), t("你在找什么", "What you look for"), t("聊经历", "Your experience"), t("申请表常问的题", "What forms ask")];
  const short = [t("交简历", "Resume"), t("找什么", "Looking for"), t("聊经历", "Experience"), t("常问题", "Forms")];
  const marks = [handed || !!kept, !left2, told, !left4];
  useEffect(() => { document.cookie = `oj_onboarding_step=${step}; path=/onboarding; max-age=${60 * 60 * 24 * 90}; samesite=lax`; }, [step]);
  // from step 2 on, what the user's AI has to do is done in the background: asked for when a step is opened (nothing is due: nothing happens)
  const { act } = talk;
  const going = useRef(0);
  useEffect(() => { if (step > 1 && going.current !== step) { going.current = step; void act({ action: "go" }); } }, [step, act]);
  const setStep = (n: Step) => { setStepNow(n); window.scrollTo({ top: 0 }); };

  const missing = missingRequired(s.profile), all = marks.every(Boolean);
  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_260px]">
      <div className="min-w-0">
        <nav aria-label={t("建档进度", "Onboarding progress")} className="mb-5">
          <p className="text-sm text-slate-600">{t(`第 ${step} 步，共 4 步：`, `Step ${step} of 4: `)}<b className="text-slate-900">{names[step - 1]}</b></p>
          <ol className="mt-2 flex gap-1.5">
            {names.map((n, i) => (
              <li key={n} className="flex-1">
                <button type="button" onClick={() => setStep((i + 1) as Step)} aria-current={step === i + 1 ? "step" : undefined} data-step={i + 1} className="block w-full text-left">
                  <span className={`block h-1.5 rounded-full ${marks[i] ? "bg-emerald-600" : i + 1 === step ? "bg-blue-700" : "bg-slate-200"}`} />
                  <span className={`mt-1 block text-xs ${step === i + 1 ? "font-semibold text-slate-900" : "text-slate-600 underline"}`}>{marks[i] ? "✓ " : ""}{/* on a phone the tick stands for the number: with both, the English names take two lines */}<span className={marks[i] ? "max-sm:hidden" : ""}>{i + 1} </span><span className="sm:hidden">{short[i]}</span><span className="max-sm:hidden">{n}</span></span>
                </button>
              </li>
            ))}
          </ol>
        </nav>

        {step === 1 && <ResumeStep locale={locale} kept={kept} facts={facts} tool={talk.view.tool?.name ?? null} folder={folder} onKept={setKept}
          onNext={() => setStep(2)} onNone={async () => { const r = await send("/api/profile", { onboarding_path: "chat" }); if (!r.ok) return false; setNoResume(true); setStep(2); return true; }} />}
        {step === 2 && (
          <div className="space-y-4">
            <div>
              <h1 className="text-xl font-semibold">{t("你和你要找的工作", "You and the work you want")}</h1>
              <p className="mt-1 text-sm text-slate-600">{t("点一下就存。答完这几题，岗位库就按你的条件排。", "A click saves it. After these the job library sorts by what you want.")}</p>
            </div>
            <TalkStatus locale={locale} talk={talk} />
            <Wizard key="looking" locale={locale} initial={s} zoneFirst={zone} onState={setS} parts={LOOKING} contact={talk.view.contact} onNext={() => { going.current = 0; setStep(3); }} nextWords={t("下一步：聊聊你的经历", "Next: your experience")} />
          </div>
        )}
        {step === 3 && <StoryStep locale={locale} talk={talk} onNext={() => setStep(4)} />}
        {step === 4 && (
          <div className="space-y-4">
            {all ? <WhatNext locale={locale} base={talk.view.base} /> : (
              <div>
                <h1 className="text-xl font-semibold">{t("申请表常问的题", "What application forms ask")}</h1>
                <p className="mt-1 text-sm text-slate-600">{t("几乎每张申请表都会问这些。在这里答一次，以后替你填好，你核对就行。", "Nearly every application form asks these. Answer them once here and they are filled in for you to check.")}</p>
              </div>
            )}
            <TalkStatus locale={locale} talk={talk} />
            {!all && told && talk.view.base && !talk.view.busy && <p role="status" data-base-ready className="rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-950">{t("✓ 底稿简历写好了。答完这几题再看也行：", "✓ Your base resume is ready. You can finish these first: ")}<Link href="/profile#resume" className="whitespace-nowrap font-medium underline">{t("看我的简历", "open my resume")}</Link></p>}
            <Wizard key="forms" locale={locale} initial={s} zoneFirst={zone} onState={setS} parts={FORMS} onNext={!told ? () => setStep(3) : undefined} nextWords={t("回去把经历聊完", "Go back to your experience")} />
          </div>
        )}
      </div>
      <aside className="space-y-4 text-sm">
        {step === 3 && talk.view.plan.items.length > 0 && <div className="max-lg:hidden"><InterviewProgress locale={locale} plan={talk.view.plan} asked={talk.view.ask?.target} /></div>}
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
        {facts > 0 && <div className="rounded-lg border border-slate-200 p-4">
          <p>{t("记下了 ", "")}<span className="text-2xl font-semibold" data-fact-count>{facts}</span>{t(" 条经历", " things on record")}</p>
          <p className="mt-1 text-slate-500">{t("都来自你的简历和回答，写简历只用这些。在「我的档案」里能看、改、删。", "Recorded from your resume and answers; resumes are written only from them. See, edit or delete them in your profile.")}</p>
          <Link href="/profile#facts" className="mt-2 inline-block text-xs underline">{t("我的档案", "Profile")}</Link>
        </div>}
        <Link href="/library" className="block rounded-md border border-slate-300 px-4 py-2 text-center text-slate-700 hover:bg-slate-50">
          {missing.length ? t("先看岗位库，以后再补", "See the job library first") : t("去岗位库", "Go to the job library")}</Link>
      </aside>
    </div>
  );
}
const LOOKING = ["looking"] as const, FORMS = ["forms", "settings"] as const;

const KIND_NAME: Record<string, string> = { pdf: "PDF", docx: "Word", txt: "TXT", md: "Markdown", pasted: "" };

/** Step 1: a file (picked or dropped), or pasted text, or "I have none". */
function ResumeStep({ locale, kept, facts, tool, folder, onKept, onNext, onNone }: { locale: Locale; kept: Kept; facts: number; tool: string | null; folder: string; onKept: (k: Kept) => void; onNext: () => void; onNone: () => Promise<boolean> }) {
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
        <h1 className="text-xl font-semibold">{t("先交一份你现有的简历", "First, hand in the resume you have")}</h1>
        <p className="mt-1 text-sm text-slate-600">{t(`旧的、没写完的都行。${tool ? `你电脑上的 ${tool} 会读它（用你自己的订阅额度），` : ""}后面只问简历上没有的。文件只存在这台电脑上。`,
          `An old or unfinished one is fine. ${tool ? `${tool} on your computer reads it (on your own plan), and ` : ""}later you are asked only what it does not say. The file stays on this computer.`)}{" "}
          <NoticeLink className="text-blue-700 underline" /></p>
      </div>
      {kept ? (
        <div role="status" data-resume-kept className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
          <p className="font-medium">✓ {kept.kind === "pasted" ? t("收到了你贴的简历文字。", "Got the resume text you pasted.") : t(`收到了：${name || t("你的简历", "your resume")}（${KIND_NAME[kept.kind] ?? kept.kind}）。`, `Got it: ${name || "your resume"} (${KIND_NAME[kept.kind] ?? kept.kind}).`)}</p>
          {!read && <p className="mt-1 text-amber-800" data-resume-unread>{t("但这台电脑读不出里面的文字（可能是扫描件）。点「换一份」，把文字贴进来就行。", "But this computer cannot read the text in it (it may be a scan). Press \"Use another one\" and paste the text instead.")}</p>}
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={onNext} className="rounded-md bg-blue-700 px-4 py-2 text-white hover:bg-blue-800">{t("下一步：你在找什么", "Next: what you look for")}</button>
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
              <button type="button" data-no-resume onClick={async () => { setErr(""); if (!(await onNone())) setErr(why("")); }} className="text-slate-600 underline">{facts > 0 ? t("不用交了，经历已经记下了", "Not needed: your experience is recorded") : t("我没有简历，一段一段讲", "I have no resume: I'll tell you my experience")}</button>
            </div>
          )}
        </>
      )}
      {err && <p role="alert" className="rounded-md bg-rose-50 p-3 text-sm text-rose-800">{err}</p>}
      <details data-by-chat className="border-t border-slate-100 pt-3 text-sm text-slate-700">
        <summary className="cursor-pointer select-none">{t("更喜欢聊天？在 AI 对话里也能建完整份档案", "Rather chat? You can set all of it up by talking to your AI")}</summary>
        <div className="mt-3"><HandToAi locale={locale} phrase={t("开始", "start")} folder={folder} live
          why={t("问的是同一套问题，存在同一个地方。中途换到另一边，会从停下的地方接着来。", "The same questions, kept in the same place. Change over at any point and it goes on where you stopped.")} /></div>
      </details>
    </div>
  );
}

/** Everything is asked: what happens next and where things are. */
function WhatNext({ locale, base }: { locale: Locale; base: boolean }) {
  const t = tFor(locale);
  return (
    <div role="status" data-all-done className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950">
      <h1 className="text-xl font-semibold">{t("建档完成", "You are set up")}</h1>
      <ol className="mt-2 list-decimal space-y-1.5 pl-5">
        <li>{base ? t("底稿简历写好了，先看一眼有没有要改的。", "Your base resume is ready: have a look and change what you like.") : t("底稿简历还在写，写好会出现在「我的档案」的「简历」里。", "Your base resume is still being written. It will be under Resume in your profile.")}{" "}
          <Link href="/profile#resume" className="whitespace-nowrap font-medium underline">{t("看我的简历", "Open my resume")}</Link></li>
        <li>{t("去岗位库挑岗位，点【定制材料】：按这个岗位改写简历、备好申请表的答案。你检查之后自己提交。", "Pick a job in the library and press \"Tailor materials\": your resume is tailored to it and the form answers are prepared. You check them and submit yourself.")}</li>
        <li>{t("以后想补经历或改答案，在「我的档案」「设置」里改，或者直接告诉你的 AI。", "To add experience or change an answer later, use your profile and settings, or just tell your AI.")}</li>
      </ol>
      <Link href="/library" className={`mt-3 ${btn.primary}`}>{t("去岗位库", "Go to the job library")}</Link>
    </div>
  );
}
