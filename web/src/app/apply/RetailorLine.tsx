"use client";
import { StepLink } from "@/components/StepLink";
import { starting, stepWord, whyNotMade } from "@/components/stage-text";
import { btn, link } from "@/components/ui";
import type { JobState } from "@/components/useStages";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText } from "@/lib/labels";

/** Finished materials that are being written once more, or should be because the profile changed. The earlier version stays
 *  and can be sent all the while, so this is one line under the job, never its state. Nothing when there is nothing to say.
 *  stale: the profile changed since; fits: and all that is written here still matches it. below: on the job's own page, where the
 *  earlier version is under this line. */
export function RetailorLine({ locale, s, stale, fits, ai, about, posting, below = false, className = "mt-1" }: {
  locale: Locale; s: JobState; stale: boolean; fits: boolean; ai: string | null; about: string; posting: string | null; below?: boolean; className?: string;
}) {
  const t = tFor(locale);
  const { auto } = s;
  const kept = below ? t("下面还是上一版", "the earlier version is still below") : t("这里还是上一版", "this is still the earlier version");
  const small = `min-h-10 whitespace-nowrap sm:min-h-8 ${btn.text}`;
  const act = (w: string, f: () => void, look = small) => <button type="button" onClick={f} disabled={s.starting} aria-busy={s.busy} aria-label={t(`${w}：${about}`, `${w}: ${about}`)} className={look}>{w}</button>;
  const start = (w: string) => act(s.starting ? starting(t) : w, () => void s.tailor());
  const undo = act(t("撤销", "Undo"), () => void s.undo());
  const frame = (says: React.ReactNode, acts: React.ReactNode, look = "text-slate-700") => (
    <div data-retailor={auto?.state ?? ""} className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-sm ${className}`}><p className={look}>{says}</p>{acts}</div>
  );
  const refused = s.refused && (whyNotMade(t, s.refused, { ai, posting }) ?? { text: errorText(locale, s.refused), next: [] });
  if (refused) return frame(refused.text, <>
    {refused.next.map((n) => n !== "retry" && <StepLink key={n.href} to={n} look={`inline-flex min-h-10 items-center sm:min-h-8 ${link}`} />)}
    {start(t("再试一次", "Try again"))}</>, "text-rose-700");
  if (auto?.state === "queued" || auto?.state === "running")
    return frame(auto.state === "queued" ? t(`排队重新定制，${kept}。`, `In line to be tailored again; ${kept}.`)
      : t(`正在重新定制${auto.step ? `（${stepWord(t, auto.step)}）` : ""}，${kept}。`, `Tailoring again${auto.step ? ` (${stepWord(t, auto.step)})` : ""}; ${kept}.`),
      <>{act(t("暂停", "Pause"), () => void s.pause())}{undo}</>);
  if (auto?.state === "paused") return frame(`${whyNotMade(t, auto.error, { ai })?.text ?? t("重新定制已暂停。", "Tailoring again is paused.")}${below ? t("下面还是上一版。", " The earlier version is still below.") : t("这里还是上一版。", " This is still the earlier version.")}`, <>{act(t("继续", "Resume"), () => void s.resume())}{undo}{whyNotMade(t, auto.error, { ai })?.next.map((n) => n !== "retry" && <StepLink key={n.href} to={n} look={`inline-flex min-h-10 items-center sm:min-h-8 ${link}`} />)}</>);
  if (auto?.state === "failed") {
    const why = whyNotMade(t, auto.error, { ai, posting }) ?? whyNotMade(t, "other")!;
    return frame(t(`这次没做成：${why.text}${below ? "下面" : "这里"}还是上一版。`, `That did not work: ${why.text} ${below ? "The earlier version is still below." : "This is still the earlier version."}`),
      <>{start(t("再试一次", "Try again"))}{act(t("知道了", "Dismiss"), () => void s.undo())}</>, "text-rose-700");
  }
  if (stale && fits) return frame(t("你的档案改过了。这份还能用，不用重做；想把新内容写进去，再重新定制。", "Your profile changed. This one can still be used as it is; tailor it again only if you want the new parts in it."), start(t("重新定制", "Tailor again")));
  if (stale) return frame(t("你的档案改过了，这份是按改之前写的。", "Your profile changed after this was written."), start(t("重新定制", "Tailor again")), "text-amber-800");
  return null;
}
