"use client";
import Link from "next/link";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText } from "@/lib/labels";
import type { Auto, Stage } from "@/lib/queue";
import { whyNotMade, type Why } from "./stage-text";
import { StageTag } from "./StageTag";
import { btn, link } from "./ui";

/** True once `on` has lasted a moment, so that a quick answer does not make the button's words flicker. */
function useSlow(on: boolean, ms = 300) {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!on) return;
    const timer = window.setTimeout(() => setSlow(true), ms);
    return () => { window.clearTimeout(timer); setSlow(false); };
  }, [on, ms]);
  return on && slow;
}

/** "定制材料" and what it turns into: in line, being tailored, paused, ready, not finished, applied. Pure display: the state
 *  comes in as stage and auto (lib/queue.ts), and each press goes out through the on… callbacks.
 *  busy: a press is being sent. refused: the code the last press came back with while the job stayed as it was (no AI tool,
 *  no experience yet, no connection): the sentence and the next step appear under the button.
 *  about: company and job, for screen readers. posting: the posting's address. onSave: "save it for now"
 *  after a refusal; only where no SaveButton stands beside this one. made: finished materials are there already, so the
 *  press only puts the job back on the list. */
export function TailorButton({ locale, stage, auto, cardId, sample = false, made = false, busy = false, refused = null, ai = null, about = "", posting = null, size = "sm", tone = "primary", className = "", onTailor, onPause, onResume, onUndo, onSave }: {
  locale: Locale; stage: Stage | null; auto: Auto | null; cardId?: number | null; sample?: boolean; made?: boolean; busy?: boolean; refused?: string | null;
  ai?: string | null; about?: string; posting?: string | null; size?: "sm" | "md"; tone?: "primary" | "secondary"; className?: string;
  onTailor: () => void; onPause: () => void; onResume: () => void; onUndo: () => void; onSave?: () => void;
}) {
  const t = tFor(locale);
  const slow = useSlow(busy);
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

  /** The sentence and the ways on. The first one is a button, the others are links or plain words. */
  const told = (why: Why, rest: React.ReactNode, alert = false) => (
    <div className="flex flex-col gap-1.5 text-sm">
      {/* read out at once only as the answer to a press; a job that failed by itself is announced by the page */}
      <p role={alert ? "alert" : undefined} className="text-slate-700">{why.text}</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {why.next.map((n, i) => n === "retry"
          ? i ? <span key="retry">{small(t("再试一次", "Try again"), onTailor)}</span> : <button key="retry" type="button" aria-label={named(t("再试一次", "Try again"))} aria-busy={busy} onClick={press(onTailor)} className={btn.secondarySm}>{t("再试一次", "Try again")}</button>
          : n.away ? <a key={n.href} href={n.href} target="_blank" rel="noreferrer" className={i ? second : btn.secondarySm}>{n.text}</a>
          : <Link key={n.href} href={n.href} className={i ? second : btn.secondarySm}>{n.text}</Link>)}
        {rest}
      </div>
    </div>
  );

  let body: React.ReactNode;
  if (sample) body = <span data-stage="sample" className="text-sm text-slate-600">{t("样例，不定制", "Sample, not tailored")}</span>;
  else if (stage === "tailoring" || stage === "paused") {
    // paused by the user: nothing to explain. Paused because the whole line stopped (plan used up, signed out): say so
    const why = stage === "paused" ? whyNotMade(t, auto?.error, { ai, posting }) : null;
    body = (
      <>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <StageTag locale={locale} stage={stage} auto={auto} />
          {/* one the user's AI does in a chat cannot be paused from here: only taken back */}
          {stage === "paused" ? small(t("继续", "Resume"), onResume) : auto && small(t("暂停", "Pause"), onPause)}
          {undo}
        </div>
        {why && <p data-why className="text-sm text-slate-600 sm:max-w-xs">{why.text}</p>}
      </>
    );
  } else if (stage === "failed") {
    body = (
      <div className="flex flex-col items-start gap-1.5">
        <StageTag locale={locale} stage={stage} auto={auto} />
        {told(whyNotMade(t, auto?.error, { ai, posting }) ?? whyNotMade(t, "other")!, undo)}
      </div>
    );
  } else if (stage === "ready" || stage === "applied" || stage === "closed") body = <StageTag locale={locale} stage={stage} auto={auto} cardId={cardId} />;
  else {
    const why = refused ? whyNotMade(t, refused, { ai, posting }) : null;
    const look = size === "md" ? (tone === "primary" ? btn.primary : btn.secondary) : tone === "primary" ? btn.primarySm : btn.secondarySm;
    const word = slow ? t("正在加入…", "Adding…") : refused && !why ? t("再试一次", "Try again") : made ? t("放回等待投递", "Back to Ready to apply") : t("定制材料", "Tailor materials");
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
