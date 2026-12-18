import Link from "next/link";
import { tFor, type Locale } from "@/lib/i18n";
import type { Auto, Stage } from "@/lib/queue";
import { stageWord } from "./stage-text";
import { focusRing, tag } from "./ui";

const LOOK: Partial<Record<Stage, string>> = { paused: tag.neutral, ready: tag.good, failed: tag.bad, applied: tag.neutral, closed: tag.neutral };

/** Where a job stands, as a label. Ready and applied lead to the job's row on its page; plain: never a link (on that page
 *  itself). Nothing for a job that is only saved, or not decided: its buttons say it. */
export function StageTag({ locale, stage, auto, cardId, plain = false, on = "" }: { locale: Locale; stage: Stage | null; auto: Auto | null; cardId?: number | null; plain?: boolean; on?: string }) {
  // on: the day it was applied to, said after "已投" ("已投 · 12月15日")
  const said = stageWord(tFor(locale), stage, auto);
  const word = said && stage === "applied" && on ? `${said} · ${on}` : said;
  if (!word || !stage) return null;
  const look = stage === "tailoring" ? (auto?.state === "queued" ? tag.neutral : tag.info) : LOOK[stage] ?? tag.neutral;
  const href = plain || !cardId ? null : stage === "ready" ? `/apply#job-${cardId}` : stage === "applied" ? `/track#job-${cardId}` : null;
  if (!href) return <span data-stage={stage} className={look}>{word}</span>;
  return (
    <Link href={href} data-stage={stage} className={`inline-flex min-h-10 items-center sm:min-h-8 ${focusRing} rounded-sm`}>
      <span className={`${look} hover:underline`}>{word}<span aria-hidden>&nbsp;→</span></span>
    </Link>
  );
}
