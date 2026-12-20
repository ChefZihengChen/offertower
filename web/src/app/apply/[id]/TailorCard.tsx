"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { SaveButton } from "@/components/SaveButton";
import { StageTag } from "@/components/StageTag";
import { StepLink } from "@/components/StepLink";
import { addWhat, canAdd, costLine, quoteOf, reasonWord, starting, whereWord, whyNotMade, type Refused } from "@/components/stage-text";
import { announce, toast } from "@/components/Toast";
import { btn } from "@/components/ui";
import { press, useJob, type Job } from "@/components/useStages";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText } from "@/lib/labels";
import type { Quota } from "@/lib/types";
import { toastApplied } from "../applied-undo";
import { tellMark } from "../batch-store";

const STEPS = ["prepare", "write", "review", "fix"] as const;

/** The state card of a job whose materials are not finished: being tailored (with its four steps), paused, not finished, or
 *  not asked for yet. It stands where the resume will be, so that nothing unfinished looks like something to send. */
export function TailorCard({ locale, job, quota, ai, sample, problems }: {
  locale: Locale; job: Job & { cardId: number; posting: string | null }; quota: Quota; ai: string | null; sample: boolean;
  /** what the last draft was refused for, when that is why it was not finished */
  problems: Refused[];
}) {
  const t = tFor(locale);
  const router = useRouter();
  const s = useJob(job, { locale, quota, view: "apply" });
  const { stage, auto } = s;
  const undo = <button type="button" onClick={() => void s.undo()} className={`min-h-10 text-sm ${btn.text}`}>{t("撤销", "Undo")}</button>;
  const words = { prepare: t("读岗位", "Read the job"), write: t("写", "Write"), review: t("检查", "Check"), fix: t("改", "Fix") };
  const post = job.posting && <a data-posting href={job.posting} target="_blank" rel="noreferrer" onClick={() => void press({ cardId: job.cardId }, "apply_click")} className={btn.secondary}>{t("打开链接 ↗", "Open link ↗")}</a>;

  async function remove() {
    const r = await press({ cardId: job.cardId }, job.saved ? "unsave" : "remove");
    if (!r.ok) return toast({ bad: true, text: errorText(locale, r.code) });
    toast({ text: t(`已移除「${job.company || job.title}」`, `${job.company || job.title} removed`) });
    router.push(job.saved ? "/saved" : "/apply");
  }

  let title: React.ReactNode, body: React.ReactNode = null, acts: React.ReactNode = null;
  if (stage === "closed") {
    title = t("岗位已下架，没有生成材料", "This job has closed, so no materials were made");
    acts = job.stage ? <button type="button" onClick={() => void remove()} className={btn.secondary}>{t("移除", "Remove")}</button> : null;
  } else if (stage === "ready") title = t("✓ 写好了，正在打开…", "✓ Done, opening it…");
  else if (stage === "tailoring" || stage === "paused") {
    title = <StageTag locale={locale} stage={stage} auto={auto} plain />;
    body = (
      <>
        {auto && (
          <ol data-steps className="mt-3 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-sm text-slate-600">
            {STEPS.map((k, i) => {
              const on = auto.step === k && auto.state !== "queued";
              return <li key={k} aria-current={on ? "step" : undefined} className="flex items-center gap-2">{i > 0 && <span aria-hidden className="text-slate-500">→</span>}<span className={on ? `font-semibold text-slate-900 ${stage === "tailoring" ? "animate-pulse motion-reduce:animate-none" : ""}` : ""}>{words[k]}</span></li>;
            })}
          </ol>
        )}
        <p className="mx-auto mt-2 max-w-xl text-sm text-slate-600">{stage === "paused" ? (whyNotMade(t, auto?.error, { ai })?.text ?? t("停在这里了，写到一半的不会丢。", "It stopped here; unfinished work is kept."))
          : t("一般一两分钟，可以先去看别的，写好后这里会自动更新。", "Usually a minute or two. Feel free to look at something else; this page updates by itself.")}</p>
      </>
    );
    acts = <>{stage === "paused" ? <button type="button" onClick={() => void s.resume()} aria-busy={s.busy} className={btn.primary}>{t("继续", "Resume")}</button>
      : auto ? <button type="button" onClick={() => void s.pause()} aria-busy={s.busy} className={btn.secondary}>{t("暂停", "Pause")}</button>
      : s.chat && <button type="button" data-takeover disabled={s.busy} aria-busy={s.busy} onClick={() => void s.takeOver()} className={btn.secondary}>{t("改由网页来做", "Do it from the web page")}</button>}{undo}
      {stage === "paused" && whyNotMade(t, auto?.error, { ai })?.next.map((n) => n !== "retry" && <StepLink key={n.href} to={n} />)}</>;
  } else if (stage === "failed") {
    // adding experience does not help a resume that was too long, or could not be read
    const listed = auto?.error === "check_failed" && problems.length > 0, add = !listed || canAdd(problems);
    const why = whyNotMade(t, auto?.error, { ai, posting: job.posting, whole: !add }) ?? whyNotMade(t, "other")!;
    title = <StageTag locale={locale} stage={stage} auto={auto} plain />;
    body = (
      <>
        <p className="mx-auto mt-2 max-w-xl text-sm text-slate-700">{why.text}</p>
        {listed && (
          <>
            <ul data-problems className="mx-auto mt-2 w-fit max-w-xl list-disc space-y-1 pl-5 text-left text-sm text-slate-900">
              {problems.map((x, i) => <li key={i} className="break-words"><b className="font-medium">{whereWord(t, x.where)}</b>{t("：", ": ")}{reasonWord(t, x.problem)}{x.text && <span data-said className="block text-slate-600">{quoteOf(t, x)}</span>}</li>)}
            </ul>
            {add && <p data-add-what className="mx-auto mt-2 max-w-xl text-sm text-slate-600">{addWhat(t)}</p>}
          </>
        )}
      </>
    );
    acts = <>{why.next.filter((n) => n === "retry" || add || n.href !== "/profile#facts").map((n, i) => n === "retry" ? <button key="retry" type="button" onClick={() => void s.tailor()} disabled={s.busy} aria-busy={s.busy} className={i ? btn.secondary : btn.primary}>{s.starting ? starting(t) : t("再试一次", "Try again")}</button>
      : <StepLink key={n.href} to={n} look={btn.secondary} />)}{undo}</>;
  } else {
    const why = s.refused ? whyNotMade(t, s.refused, { ai, posting: job.posting }) : null;
    // handed to the user's AI in a chat and not handed back: say so, and offer to do it from here instead (the chat's task is then void)
    title = s.chat ? <span data-chat-state={s.chatPaused ? "paused" : "doing"}>{s.chatPaused ? t("已暂停", "Paused") : t("你的 AI 在做", "Your AI is on it")}</span> : t("还没定制", "Not tailored yet");
    body = sample ? <p className="mt-2 text-sm text-slate-600">{t("这是样例岗位，只用来熟悉操作，不会生成简历。", "This is a sample job, only for practice: no resume is made for it.")}</p>
      : s.chat ? <p className="mt-2 text-sm text-slate-600">{t("这个岗位交给了你对话里的 AI。点【改由网页来做】后，对话里那一份作废，由网页后台来写，不会两边都写。", "This job was given to your AI in a chat. Press \"Do it from the web page\": the one in the chat is cancelled and the page writes it in the background, so it is not written twice.")}</p>
      : <p className="mt-2 text-sm text-slate-600">{costLine(t, ai)}</p>;
    acts = <>
      {!sample && s.chat && <button type="button" data-takeover disabled={s.busy} aria-busy={s.busy} onClick={() => void s.takeOver()} className={btn.primary}>{s.busy ? starting(t) : t("改由网页来做", "Do it from the web page")}</button>}
      {!sample && !s.chat && <button type="button" data-tailor disabled={s.busy} aria-busy={s.busy} onClick={() => void s.tailor()} className={btn.primary}>{s.starting ? starting(t) : t("定制材料", "Tailor materials")}</button>}
      <SaveButton locale={locale} saved={s.saved} busy={s.busy} size="md" onToggle={() => void (s.saved ? s.unsave() : s.save())} />
      {s.refused && (
        <div role="alert" className="flex w-full flex-wrap items-center justify-center gap-x-3 gap-y-1 text-sm text-rose-700"><span>{why?.text ?? errorText(locale, s.refused)}</span>
          {why?.next.map((n) => n !== "retry" && <StepLink key={n.href} to={n} />)}</div>
      )}
    </>;
  }
  return (
    <div data-tailor-card={stage ?? "none"} className="mt-4 rounded-lg border border-slate-200 px-4 py-6 text-center">
      <h2 className="text-base font-semibold">{title}</h2>
      {body}
      {(acts || post) && <div className="mt-4 flex flex-wrap items-center justify-center gap-3">{acts}{stage !== "closed" && post}</div>}
    </div>
  );
}

/** Sent with the version that was not tailored, or by hand on the company's site: the user can say so here too. */
export function AppliedAnyway({ locale, id, applied, name }: { locale: Locale; id: number; applied: boolean; name: string }) {
  const t = tFor(locale);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  // the value of `applied` when the press went through: the button stays off until the page shows the new state (a refresh takes a moment), so a second press cannot land
  const [sentAt, setSentAt] = useState<boolean | null>(null);
  if (sentAt !== null && applied !== sentAt) setSentAt(null);   // the page showed the new state: the button is free again (for the Undo, or the next press)
  async function run() {
    setBusy(true);
    // "Undo Applied" is the note's own undo (the job is as it was before the mark: a saved job stays saved, no AI task is opened)
    const r = await press({ cardId: id }, applied ? "undo_applied" : "applied");
    setBusy(false);
    if (!r.ok) return toast({ bad: true, text: errorText(locale, r.code) });
    if (applied) { toast(null); announce(t(`${name}：已撤销「已投」`, `${name}: "Applied" undone`)); }
    setSentAt(applied);
    tellMark(id, !applied);
    if (!applied) toastApplied(t, locale, { name, cardId: id, after: () => router.refresh() });   // 5 seconds, Undo puts it all back
    router.refresh();
  }
  return <button type="button" data-applied disabled={busy || sentAt === applied} onClick={() => void run()} className={`min-h-10 text-sm sm:min-h-8 ${btn.text}`}>{applied ? t("撤销「已投」", "Undo \"Applied\"") : t("我已投", "I applied")}</button>;
}
