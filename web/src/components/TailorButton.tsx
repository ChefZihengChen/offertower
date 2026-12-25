"use client";
import { useLayoutEffect, useRef } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText } from "@/lib/labels";
import type { Auto, Stage } from "@/lib/queue";
import { starting as startWord, whyNotMade, type Why } from "./stage-text";
import { StageTag } from "./StageTag";
import { StepLink } from "./StepLink";
import { btn, link } from "./ui";

/** "定制材料" and what it turns into: in line, being tailored, paused, ready, not finished, applied. Pure display: the state
 *  comes in as stage and auto (lib/queue.ts), and each press goes out through the on… callbacks.
 *  busy: a press is being sent; starting: it is "定制材料" or "再试一次", and the button says so at once.
 *  refused: the code the last press came back with while the job stayed as it was (no AI tool, no experience yet, no
 *  connection): the sentence and the next step appear under the button.
 *  about: company and job, for screen readers. posting: the posting's address. onSave: "save it for now"
 *  after a refusal; only where no SaveButton stands beside this one. made: finished materials are there already, so the
 *  press only puts the job back on the list. */
export function TailorButton({ locale, stage, auto, cardId, sample = false, made = false, busy = false, starting = false, refused = null, ai = null, about = "", posting = null, size = "sm", tone = "primary", className = "", appliedOn = "", chat = false, chatPaused = false, onTailor, onPause, onResume, onUndo, onSave, onTakeOver }: {
  locale: Locale; stage: Stage | null; auto: Auto | null; cardId?: number | null; sample?: boolean; made?: boolean; busy?: boolean; starting?: boolean; refused?: string | null; appliedOn?: string;
  ai?: string | null; about?: string; posting?: string | null; size?: "sm" | "md"; tone?: "primary" | "secondary"; className?: string;
  /** the user's AI in a chat has this job and has not handed it back (chatPaused: and it is paused): the words say so and "Tailor materials" is "Do it from the web page" (onTakeOver) */
  chat?: boolean; chatPaused?: boolean;
  onTailor: () => void; onPause: () => void; onResume: () => void; onUndo: () => void; onSave?: () => void; onTakeOver?: () => void;
}) {
  const t = tFor(locale);
  const root = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  // The button that was pressed is gone once the state changes: the keyboard goes on from what stands in its place,
  // instead of from the top of the page.
  useLayoutEffect(() => {
    if (busy || !pressed.current) return;
    pressed.current = false;
    if (document.activeElement && document.activeElement !== document.body) return;
    root.current?.querySelector<HTMLElement>("button, a[href]")?.focus({ preventScroll: true });
  }, [busy, stage, auto?.state, refused]);
  const press = (f: () => void) => () => { if (busy) return; pressed.current = true; f(); };
  const named = (word: string) => (about ? t(`${word}：${about}`, `${word}: ${about}`) : undefined);
  const small = (word: string, f: () => void) => (
    <button type="button" aria-label={named(word)} onClick={press(f)} className={`min-h-10 text-sm sm:min-h-8 ${btn.text}`}>{word}</button>
  );
  const second = `inline-flex min-h-10 items-center sm:min-h-8 ${link}`;
  const undo = small(t("撤销", "Undo"), onUndo);
  const again = starting ? startWord(t) : t("再试一次", "Try again");

  /** The sentence and the ways on. The first one is a button, the others are links or plain words. */
  const told = (why: Why, rest: React.ReactNode, alert = false) => (
    <div className="flex flex-col gap-1.5 text-sm">
      {/* read out at once only as the answer to a press; a job that failed by itself is announced by the page */}
      <p role={alert ? "alert" : undefined} className="text-slate-700">{why.text}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {why.next.map((n, i) => n === "retry"
          ? i ? <span key="retry">{small(again, onTailor)}</span> : <button key="retry" type="button" disabled={busy} aria-label={named(again)} aria-busy={busy} onClick={press(onTailor)} className={btn.secondarySm}>{again}</button>
          : <StepLink key={n.href} to={n} look={i ? second : btn.secondarySm} />)}
        {rest}
      </div>
    </div>
  );

  // a tag where the other states have a button: as high as the button (32px on a computer), so whatever stands beside it,
  // and the line of text it is lined up with, meet it on the same middle line
  const tagLine = `inline-flex items-center ${size === "md" ? "sm:min-h-10" : "sm:min-h-8"}`;
  let body: React.ReactNode;
  const takeOver = chat && onTakeOver ? small(t("改由网页来做", "Do it from the web page"), onTakeOver) : null;
  if (sample) body = <span data-stage="sample" className={`${tagLine} text-sm text-slate-600`}>{t("样例，不定制", "Sample, not tailored")}</span>;
  else if (chat && onTakeOver && stage === "idle") {
    // handed to the AI in a chat, nothing back yet: it is not "Not tailored yet", and a second run here would write the same thing twice,
    // so the way on is one press that cancels the chat's task and lets the page do it (lib/tailor-run.ts takeOver)
    const look = size === "md" ? btn.secondary : btn.secondarySm;
    body = (
      // on a card (size sm) from sm up, the block keeps to the right edge like the other states of the buttons' column
      <div className={`flex flex-col gap-1.5 ${size === "md" ? "items-start" : "items-start sm:items-end sm:text-right"}`}>
        {/* as high as the buttons beside it, so its words sit on their middle line */}
        <span data-chat-state={chatPaused ? "paused" : "doing"} className={`inline-flex items-center text-sm font-medium text-slate-800 ${size === "md" ? "min-h-10" : "min-h-10 sm:min-h-8"}`}>{chatPaused ? t("已暂停", "Paused") : t("你的 AI 在做", "Your AI is on it")}</span>
        <button type="button" data-takeover disabled={busy} aria-busy={busy} aria-label={named(t("改由网页来做", "Do it from the web page"))} onClick={press(onTakeOver)} className={`${look} ${size === "md" ? "whitespace-nowrap" : "sm:whitespace-nowrap"} ${className}`}>{busy ? startWord(t) : t("改由网页来做", "Do it from the web page")}</button>
        <p className="max-w-xs text-xs text-slate-600">{t("点了以后，对话里那一份作废，由网页后台来写，不会两边都写。", "After this, the one in the chat is cancelled and the page writes it in the background, so it is not written twice.")}</p>
      </div>
    );
  } else if (stage === "tailoring" || stage === "paused") {
    // paused by the user: nothing to explain. Paused because the whole line stopped (plan used up, signed out): say so
    const why = stage === "paused" ? whyNotMade(t, auto?.error, { ai, posting }) : null;
    body = (
      <>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <StageTag locale={locale} stage={stage} auto={auto} />
          {/* one the user's AI does in a chat cannot be paused from here: only taken back */}
          {stage === "paused" ? small(t("继续", "Resume"), onResume) : auto && small(t("暂停", "Pause"), onPause)}
          {stage === "tailoring" && !auto && takeOver}
          {undo}
        </div>
        {why && <p data-why className="text-sm text-slate-600 sm:max-w-xs">{why.text}{why.next.map((n) => n !== "retry" && <span key={n.href}> <StepLink to={n} /></span>)}</p>}
      </>
    );
  } else if (stage === "failed") {
    body = (
      <div className="flex flex-col items-start gap-1.5">
        <span className={tagLine}><StageTag locale={locale} stage={stage} auto={auto} /></span>
        {told(whyNotMade(t, auto?.error, { ai, posting, page: cardId ? `/apply/${cardId}` : null }) ?? whyNotMade(t, "other")!, undo)}
      </div>
    );
  } else if (stage === "ready" || stage === "applied" || stage === "closed") body = <span className={tagLine}><StageTag locale={locale} stage={stage} auto={auto} cardId={cardId} on={appliedOn} /></span>;
  else {
    const why = refused ? whyNotMade(t, refused, { ai, posting }) : null;
    const look = size === "md" ? (tone === "primary" ? btn.primary : btn.secondary) : tone === "primary" ? btn.primarySm : btn.secondarySm;
    const word = starting ? startWord(t) : refused && !why ? again : made ? t("放回等待投递", "Back to Ready to apply") : t("定制材料", "Tailor materials");
    const save = onSave && small(t("先收藏", "Save it for now"), onSave);
    body = (
      <div className="flex flex-col items-start gap-1.5">
        <button type="button" data-tailor disabled={busy} aria-busy={busy} aria-label={named(word)} onClick={press(onTailor)} className={`${look} whitespace-nowrap ${className}`}>{word}</button>
        {/* the button above is the retry already, so "try again" is not said twice */}
        {why ? told({ ...why, next: why.next.filter((n) => n !== "retry") }, save, true)
          : refused && <p role="alert" className="max-w-xs text-sm text-rose-700">{errorText(locale, refused)}</p>}
      </div>
    );
  }
  return <div ref={root} data-tailor-state={sample ? "sample" : stage ?? "none"} className="min-w-0">{body}</div>;
}
