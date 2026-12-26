"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { btn, field, option } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { send } from "@/lib/labels";
import type { TalkView } from "@/lib/setup-run";
import { InterviewProgress } from "./InterviewPanel";

// Step 3 of onboarding: the user's experience, told on this page, one question at a time (lib/setup-run.ts). The user's own AI writes the questions and
// turns the answers into facts in the background; what the user types is kept at once. The same plan as `node oj.mjs interview` in a chat: what was
// answered there is not asked here. Polled while the page is looked at and something is going on.

const POLL = 3000;
export type Talk = { view: TalkView; /** the last answer held a plan about a visa or going home, which is not kept */ leftOut: boolean; act: (body: Record<string, unknown>) => Promise<string | null>; };

/** Where the talk stands, kept fresh; act sends one step and answers with an error code or null. */
export function useTalk(initial: TalkView): Talk {
  const [view, setView] = useState(initial);
  const [leftOut, setLeftOut] = useState(false);
  const busy = !!view.busy || !!view.waiting || view.recording > 0;
  const seq = useRef(0);
  const read = useCallback(async () => {
    const mine = ++seq.current;
    try {
      const r = await fetch("/api/onboarding/talk", { cache: "no-store" });
      // (an answer sent meanwhile brought a newer one)
      if (r.ok && mine === seq.current) setView((await r.json()) as TalkView);
    } catch { /* the page keeps what it has */ }
  }, []);
  useEffect(() => {
    const id = window.setInterval(() => { if (document.visibilityState === "visible") void read(); }, busy ? POLL : 15_000);
    const on = () => { if (document.visibilityState === "visible") void read(); };
    document.addEventListener("visibilitychange", on);
    return () => { window.clearInterval(id); document.removeEventListener("visibilitychange", on); };
  }, [busy, read]);
  const act = useCallback(async (body: Record<string, unknown>) => {
    const mine = ++seq.current;
    const r = await send<TalkView & { error?: string; left_out?: boolean }>("/api/onboarding/talk", body);
    const next = r.data as (TalkView & { error?: string; left_out?: boolean }) | null;
    if (r.ok && body.action !== "go") setLeftOut(!!next?.left_out);
    if (next && "plan" in next && mine === seq.current) setView(next);
    return r.ok ? null : r.code || "failed";
  }, []);
  return { view, leftOut, act };
}

/** What the user's AI is doing now, or why it stopped, in one line. */
export function TalkStatus({ locale, talk }: { locale: Locale; talk: Talk }) {
  const t = tFor(locale), { view } = talk, who = view.tool?.name ?? "AI";
  if (view.failed) {
    const c = view.failed.code, base = view.failed.job === "base", read = view.failed.job === "read";
    const why = c === "quota" ? t(`${who} 这段时间的额度用完了。你讲的都存着，额度恢复后点「再试一次」。`, `${who} has used up its quota for now. Everything you told is kept: press "Try again" when it is back.`)
      : c === "signed_out" ? t(`${who} 还没登录。在终端里打开它登录一次，再点「再试一次」。`, `${who} is signed out. Open it in a terminal, sign in, then press "Try again".`)
      : c === "not_subscription" ? t(`${who} 现在不是用订阅登录的，为了不让你额外花钱，没有让它做。换成订阅登录后再试。`, `${who} is not signed in with a subscription, so nothing was asked of it, to spare you extra cost. Sign in with your plan and try again.`)
      : c === "stopped" ? t("AI 被停下了。想接着做就点「再试一次」。", "AI was stopped. Press \"Try again\" to go on.")
      : c === "restart_needed" ? t("程序更新过，请重启网页（关掉 npm run dev 再开）后再试。", "The app was updated: restart it (stop npm run dev and start it again), then try again.")
      : read ? t("没能从简历里读出经历。可以再试一次，或者回第 1 步把文字贴进来。", "Your experience could not be read from the resume. Try again, or go back to step 1 and paste the text.")
      : base ? t("底稿没写成。先按你的原话排了一份，可以再试一次让 AI 写。", "The base resume did not come out right. One laid out in your own words is there for now; try again to have your AI write it.")
      : t("这一步没做成，你讲的都存着。", "That step did not work. Everything you told is kept.");
    return <p role="alert" data-talk-failed={c} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-950">
      <span className="min-w-0 flex-1">{why}</span><button type="button" onClick={() => void talk.act({ action: "again" })} className={btn.secondarySm}>{t("再试一次", "Try again")}</button></p>;
  }
  const what = view.busy?.job;
  if (!what || (what === "read" && view.waiting !== "read")) return null;
  return <p role="status" data-talk-busy={what} className="flex items-center gap-2 text-sm text-slate-600"><Dots />
    {what === "read" ? t(`${who} 正在读你的简历，一般一两分钟。你可以接着往下答。`, `${who} is reading your resume, usually a minute or two. You can go on meanwhile.`)
      : what === "questions" ? t(`${who} 正在按你的经历想问题…`, `${who} is working out what to ask you…`)
      : what === "digest" ? t("正在记下你刚才讲的…", "Writing down what you just told…")
      : t(`${who} 正在写你的底稿简历，一般三到五分钟。可以先去答下一步的题。`, `${who} is writing your base resume, usually three to five minutes. You can answer the next step meanwhile.`)}</p>;
}
const Dots = () => <span aria-hidden className="inline-block size-3 shrink-0 animate-spin rounded-full border-2 border-slate-300 border-t-blue-700 motion-reduce:animate-none" />;

export function StoryStep({ locale, talk, onNext }: { locale: Locale; talk: Talk; onNext: () => void }) {
  const t = tFor(locale), { view } = talk;
  const [adding, setAdding] = useState(false);
  // what is on the screen stays until it is answered, also when an earlier answer brings up another question meanwhile
  const [shown, setShown] = useState(view.ask?.id);
  const now = view.before && view.before.ask.id === shown ? view.before : view.ask && { ask: view.ask, about: view.about };
  if (now && now.ask.id !== shown) setShown(now.ask.id);
  const done = !view.ask && !view.waiting && view.plan.complete;
  const none = !view.tool && !view.facts;
  return (
    <div className="space-y-4" data-story-step>
      <div>
        <h1 className="text-xl font-semibold">{done ? t("经历都聊完了", "That is your whole experience") : t("聊聊你的经历", "Tell us about your experience")}</h1>
        {!done && <p className="mt-1 text-sm text-slate-600">{t("简历和求职信都从这里写。随便讲，用中文、想到哪说到哪都行，写成英文是后面的事。", "Your resume and letters are written from this. Just tell it, in any language and any order; putting it into resume English comes later.")}</p>}
      </div>
      {!view.tool && <NoTool locale={locale} unread={view.unreadable || !view.facts} />}
      {talk.leftOut && <p role="status" data-left-out className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-700">{t("你说的签证、回国或只待多久的打算没有记下来，也不会出现在简历、求职信和申请表里，公司看不到。", "What you said about a visa, going home or how long you mean to stay was not saved. It will not be in your resume, letters or forms, and no employer sees it.")}</p>}
      <TalkStatus locale={locale} talk={talk} />
      {done ? (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-950" data-story-done>
          <p className="font-medium">{view.failed ? t("你讲的都记下了，接着往下走就行。", "Everything you told is recorded: you can go on.") : view.base ? t("你的底稿简历写好了，在「我的档案」的「简历」里。", "Your base resume is ready, under Resume in your profile.") : t("你讲的都记下了，接下来写底稿简历。不用在这里等。", "Everything you told is recorded, and the base resume comes next. No need to wait here.")}</p>
          <button type="button" data-next-step onClick={onNext} className={`mt-3 ${btn.primary}`}>{t("下一步：申请表常问的题", "Next: what forms ask")}</button>
        </div>
      ) : view.waiting ? (
        <div className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-600" data-story-waiting={view.waiting}>
          {view.busy || !view.failed ? (view.waiting === "read" ? t("简历读完，这里就会出现第一个问题。", "The first question shows up here once the resume is read.") : t("下一个问题马上来。", "The next question is on its way.")) : t("点上面的「再试一次」，或者先去答下一步。", "Press \"Try again\" above, or go on with the next step.")}
          <button type="button" onClick={onNext} className="ml-2 text-blue-700 underline">{t("先去答下一步", "Do the next step first")}</button>
        </div>
      ) : now && (none && adding ? null : <Question key={now.ask.id} locale={locale} talk={talk} ask={now.ask} about={now.about} />)}
      {!done && !view.waiting && (adding ? <AddOwn locale={locale} talk={talk} onDone={() => setAdding(false)} />
        : <button type="button" data-add-own onClick={() => setAdding(true)} className="text-sm text-blue-700 underline">{t("＋ 自己填一段经历", "+ Type in an experience yourself")}</button>)}
      <div className="lg:hidden"><InterviewProgress locale={locale} plan={view.plan} asked={now?.ask.target} compact /></div>
    </div>
  );
}

/** No Claude Code or Codex on this computer: what the page can and cannot do then, plainly. */
function NoTool({ locale, unread }: { locale: Locale; unread: boolean }) {
  const t = tFor(locale);
  return (
    <div data-no-tool className="rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
      <p>{t("这台电脑上没找到 Claude Code 或 Codex。没有它们，网页只能问固定的几个问题，你的回答按原话存下来", "Claude Code and Codex were not found on this computer. Without them this page can only ask a few fixed questions and keeps your answers as you typed them")}
        {unread ? t("，也读不了简历，请一段一段填。", ", and it cannot read a resume: please type in your experience one by one.") : t("。", ".")}
        {" "}{t("装好其中一个并登录后刷新这一页，就能读简历、按你的经历追问。用 Antigravity 的话，在它的对话里说「开始」，效果和这里一样。", "Install one of them, sign in and refresh this page, and it reads your resume and asks about what you did. If you use Antigravity, say \"start\" in its chat: it does the same there.")}</p>
    </div>
  );
}

function Question({ locale, talk, ask: a, about }: { locale: Locale; talk: Talk; ask: NonNullable<TalkView["ask"]>; about: TalkView["about"] }) {
  const t = tFor(locale);
  const [text, setText] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const words = [picked.join(locale === "zh" ? "、" : ", "), text.trim()].filter(Boolean).join(locale === "zh" ? "。" : ". ");
  async function go(body: Record<string, unknown>) {
    setBusy(true);
    setErr("");
    const e = await talk.act(body);
    setBusy(false);
    if (e && e !== "gone") setErr(e === "empty" ? t("写一两句，或者点「记不清了」。", "Write a sentence or two, or press \"I don't remember\".") : t("没存上，请再试一次。", "That did not save. Please try again."));
  }
  const item = a.target.includes(":");
  const nothing = a.points.length ? (a.points.includes("actions") ? t("记不清了", "I don't remember") : t("记不清了，或前面说过了", "I don't remember, or I said it already")) : a.target === "motivation" ? t("先不说", "Not now") : t("没有", "None");
  return (
    <form data-ask={a.id} className="rounded-lg border border-slate-200 bg-white p-4 sm:p-5" onSubmit={(e) => { e.preventDefault(); if (words) void go({ action: "say", id: a.id, text: words }); }}>
      {about && <p className="mb-2 text-xs font-medium text-slate-500" data-about>{a.more && t("再问一句：", "One more on ")}{about.org}{about.role ? ` · ${about.role}` : ""}{!a.more && about.of > 1 && about.n > 0 ? t(`（${about.of} 段里的第 ${about.n} 段）`, ` (${about.n} of ${about.of})`) : ""}</p>}
      <label htmlFor="story-answer" className="block text-lg font-semibold leading-snug text-slate-900">{a.ask}</label>
      {!!a.options?.length && <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label={t("可以点选", "Click to choose")}>
        {a.options.map((o) => <button type="button" key={o} aria-pressed={picked.includes(o)} data-option onClick={() => setPicked(picked.includes(o) ? picked.filter((x) => x !== o) : [...picked, o])} className={`min-h-10 rounded-full border px-4 py-1.5 text-sm ${option(picked.includes(o))}`}>{o}</button>)}
      </div>}
      <textarea id="story-answer" value={text} onChange={(e) => setText(e.target.value)} rows={4} maxLength={6000} className={`mt-3 ${field}`}
        placeholder={a.target === "languages" ? t("各到什么程度？没列出来的也写在这里", "How well? Add others here") : a.options?.length ? t("勾了的在哪用过？没勾的可以在这里补", "Where did you use them? Add others here") : t("想到什么写什么", "Whatever comes to mind")} />
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <button disabled={busy || !words} data-say className={btn.primary}>{busy ? t("正在存…", "Saving…") : t("下一题", "Next")}</button>
        <button type="button" data-none disabled={busy} onClick={() => void go({ action: "say", id: a.id, none: true })} className={`text-sm ${btn.text}`}>{nothing}</button>
        {item && <button type="button" data-enough-one disabled={busy} onClick={() => void go({ action: "enough", what: a.target })} className={`text-sm ${btn.text}`}>{t("这段没更多了", "Nothing more on this one")}</button>}
        <button type="button" data-enough-all disabled={busy} onClick={() => void go({ action: "enough", what: "all" })} className={`text-sm sm:ml-auto ${btn.text}`}>{t("够了，直接写简历", "That's enough, write my resume")}</button>
      </div>
      {err && <p role="alert" className="mt-3 rounded-md bg-rose-50 p-3 text-sm text-rose-800">{err}</p>}
    </form>
  );
}

/** One experience typed in by hand: where, what, when, and what was done there. */
function AddOwn({ locale, talk, onDone }: { locale: Locale; talk: Talk; onDone: () => void }) {
  const t = tFor(locale);
  const [f, setF] = useState({ kind: "experience", org: "", role: "", start: "", end: "", present: false, did: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const label = "block text-sm font-medium text-slate-800";
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  return (
    <form data-own-form className="space-y-3 rounded-lg border border-slate-200 bg-white p-4" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      const no = await talk.act({ action: "add", ...f });
      setBusy(false);
      if (no) setErr(no === "nothing_saved" ? t("这一段已经有了。", "That one is on file already.") : t("没存上，请再试一次。", "That did not save. Please try again."));
      else onDone();
    }}>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t("哪一类", "What kind")}>
        {([["experience", t("工作、实习、科研、社团、志愿", "Job, internship, research, club, volunteering")], ["project", t("项目、比赛", "Project, competition")], ["education", t("学校", "School")]] as const).map(([k, w]) =>
          <button type="button" key={k} aria-pressed={f.kind === k} onClick={() => setF({ ...f, kind: k })} className={`min-h-10 rounded-md border px-3 py-1.5 text-sm ${option(f.kind === k)}`}>{w}</button>)}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className={label}>{f.kind === "education" ? t("学校", "School") : f.kind === "project" ? t("名字", "Name") : t("公司或机构", "Company or organization")}<input required value={f.org} onChange={set("org")} maxLength={200} className={`mt-1 font-normal ${field}`} /></label>
        <label className={label}>{f.kind === "education" ? t("学位和专业", "Degree and major") : t("你的职位或角色", "Your title or role")}<input value={f.role} onChange={set("role")} maxLength={200} className={`mt-1 font-normal ${field}`} /></label>
        <label className={label}>{t("开始", "From")}<input type="month" value={f.start} onChange={set("start")} placeholder="2024-06" className={`mt-1 font-normal ${field}`} /></label>
        <div><label className={label}>{t("结束", "To")}<input type="month" value={f.end} disabled={f.present} onChange={set("end")} placeholder="2024-09" className={`mt-1 font-normal ${field}`} /></label>
          <label className="mt-1 flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={f.present} onChange={(e) => setF({ ...f, present: e.target.checked })} />{t("还在进行", "Still going on")}</label></div>
      </div>
      <label className={label}>{f.kind === "education" ? t("课程、GPA、奖学金（一行一条，可以空着）", "Courses, GPA, scholarships (one per line, optional)") : t("做了什么（一行一件，可以空着，下面会接着问）", "What you did (one thing per line, optional: you are asked about it next)")}
        <textarea value={f.did} onChange={set("did")} rows={3} maxLength={3000} className={`mt-1 font-normal ${field}`} /></label>
      <div className="flex gap-4"><button disabled={busy || !f.org.trim()} className={btn.primary}>{t("存下这一段", "Save this one")}</button><button type="button" onClick={onDone} className={btn.text}>{t("不填了", "Cancel")}</button></div>
      {err && <p role="alert" className="rounded-md bg-rose-50 p-3 text-sm text-rose-800">{err}</p>}
    </form>
  );
}
