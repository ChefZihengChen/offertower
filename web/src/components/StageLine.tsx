"use client";
import Link from "next/link";
import { tFor, type Locale } from "@/lib/i18n";
import { stageCounts, type Auto, type Stage } from "@/lib/queue";
import { focusRing } from "./ui";
import { useLive } from "./useStages";

/** "材料定制中 2 · 等待投递 3 →": one link to the jobs being tailored and the finished ones. What needs the user comes first,
 *  in amber. Nothing at all while there is none of either. rows: where the jobs stood when the page was drawn. */
export function StageLine({ locale, rows: rows0, ai, className = "" }: { locale: Locale; rows: { stage: Stage | null; auto: Auto | null }[]; ai: string | null; className?: string }) {
  const t = tFor(locale);
  const live = useLive();
  const rows = live.known ? live.rows : rows0;
  const n = stageCounts(rows);
  const paused = rows.filter((r) => r.stage === "paused");
  const why = (code: string) => paused.filter((r) => r.auto?.error === code).length;
  const out = why("quota"), login = why("signed_out"), plan = why("not_subscription"), held = n.paused - out - login - plan;
  const x = ai ?? t("你的 AI 工具", "Your AI tool");
  const jobs = (k: number) => t(`${k} 个停下了`, `${k} stopped`);
  const first = [
    out > 0 && t(`额度用完，${jobs(out)}`, `AI plan used up, ${jobs(out)}`),
    login > 0 && t(`${x} 没登录，${jobs(login)}`, `${x} is signed out, ${jobs(login)}`),
    plan > 0 && t(`${x} 用的不是订阅账号，${jobs(plan)}`, `${x} is not on a subscription, ${jobs(plan)}`),
    n.failed > 0 && t(`${n.failed} 个没做成`, `${n.failed} not finished`),
    held > 0 && t(`已暂停 ${held}`, `${held} paused`),
  ].filter(Boolean);
  const then = [n.tailoring > 0 && t(`材料定制中 ${n.tailoring}`, `${n.tailoring} tailoring`), n.ready > 0 && t(`等待投递 ${n.ready}`, `${n.ready} ready to apply`)].filter(Boolean);
  if (!first.length && !then.length) return null;
  return (
    <Link href="/apply" data-stage-line className={`inline-flex min-h-10 items-center rounded-sm text-sm text-blue-700 underline underline-offset-2 hover:text-blue-900 sm:min-h-8 ${focusRing} ${className}`}>
      <span>
        {first.length > 0 && <span className="text-amber-800">{first.join(" · ")}</span>}
        {first.length > 0 && then.length > 0 && " · "}
        {then.join(" · ")}<span aria-hidden>&nbsp;→</span>
      </span>
    </Link>
  );
}
