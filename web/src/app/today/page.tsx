import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { decidedToday, toApply, todayCards } from "@/lib/cards";
import { deviceOf, logEvent } from "@/lib/events";
import { getProfile, localDay, makeFeed } from "@/lib/feed";
import { getT } from "@/lib/locale";
import { quotaOf } from "@/lib/quota";
import { waitingCount } from "@/lib/queue";
import { clockOf, track } from "@/lib/track";
import { BigCompanyAsk } from "@/components/BigCompanyAsk";
import { DailyAsk } from "@/components/DailyAsk";
import { refreshView } from "@/lib/refresh";
import { Preview } from "./Preview";
import { RefreshNote } from "./RefreshNote";
import { TodayView } from "./TodayView";

// "今天的岗位" (PRD F10, F11): today's feed as swipe cards or a list. Opening the page makes today's feed when there is
// none yet for this local day. Without a profile it shows the newest jobs instead (on a new install, the samples).
export default async function Today({ searchParams }: PageProps<"/today">) {
  const user = await requireUser();
  const { locale, t } = await getT();
  const p = await getProfile(user.id);
  // "did you apply to these?": asked here first, the page a returning user opens (docs/specs/投递跟进_设计.md section 4),
  // also before a profile exists (jobs added by link can be opened and wanted without one)
  const ask = await clockOf(user.id).then((c) => track.askToday(user.id, c)).catch(() => null);
  if (!p?.onboarded_at) {
    return (
      <div className="mx-auto max-w-5xl px-4 py-5">
        <h1 className="mb-4 text-xl font-semibold">{t("今天的岗位", "Today's jobs")}</h1>
        <DailyAsk locale={locale} ask={ask} />
        <Preview locale={locale} t={t} auto={(await refreshView()).auto} />
      </div>
    );
  }
  const day = localDay(p.timezone);
  const refresh = await refreshView();
  let { pending, today } = await todayCards(user.id, day);
  if (!today) {
    await makeFeed(user.id);
    ({ pending, today } = await todayCards(user.id, day));
  }
  // A job that has closed since it was picked is not offered any more: its posting is gone or about to be, and
  // "want" on it would be refused (job_closed) or would spend one of the day's places on a pack nobody can use.
  pending = pending.filter((c) => !c.job || c.job.status === "open");
  const decided = today ? await decidedToday(user.id, today.id) : [];
  const quota = await quotaOf(user.id);
  const waiting = waitingCount(await toApply(user.id));
  const device = await deviceOf();
  const from = (await searchParams).from;
  await logEvent(user.id, from === "email" ? "open_email" : "open_today", { data: { pending: pending.length } });

  return (
    <div className="mx-auto max-w-6xl px-4 py-5">
      <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold">{t("今天的岗位", "Today's jobs")}</h1>
        <span className="text-sm text-slate-500">{day}</span>
      </div>
      <RefreshNote locale={locale} initial={refresh} />
      {/* one question at a time: "did you apply?" first; the big-company jobs on a later visit when that one is asked */}
      <DailyAsk locale={locale} ask={ask} />
      <BigCompanyAsk locale={locale} companies={refresh.extra.companies}
        show={refresh.extra.can_ask && refresh.extra.companies.length > 0 && !(ask && !ask.closed && ask.cards.length > 0)} />
      {today && today.n === 0 && pending.length === 0 ? (
        <div className="rounded-lg border border-dashed border-slate-300 p-8 text-center text-slate-600">
          <p className="font-medium">{t("今天没有对口的岗位", "No matching jobs today")}</p>
          <p className="mt-2 text-sm">{t("我们不凑数。可以去档案里放宽方向或地点，或者自己搜岗位、贴链接。", "We do not pad the list. Widen your directions or places in your profile, or search and add jobs yourself.")}</p>
          <div className="mt-4 flex justify-center gap-3 text-sm">
            <Link href="/profile" className="underline">{t("改求职条件", "Edit what you look for")}</Link>
            <Link href="/search" className="underline">{t("搜岗位", "Search")}</Link>
          </div>
        </div>
      ) : (
        <TodayView
          key={`${today?.id ?? 0}:${pending.some((c) => c.job?.ats === "sample")}`}
          refresh={{ auto: refresh.auto, status: refresh.status, code: refresh.code }}
          locale={locale}
          initial={pending}
          decided={decided}
          initialView={p.pref_view ?? (device === "mobile" ? "swipe" : "list")}
          fedToday={today?.n ?? 0}
          quota={quota}
          waiting={waiting}
          targets={p.target_places ?? []}
          local
        />
      )}
    </div>
  );
}
