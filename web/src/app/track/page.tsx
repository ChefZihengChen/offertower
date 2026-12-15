import Link from "next/link";
import { DailyAsk } from "@/components/DailyAsk";
import { requireUser } from "@/lib/auth";
import { getT } from "@/lib/locale";
import { clockOf, track, trackOverview } from "@/lib/track";
import { EmailHelp, TrackRefresh } from "./EmailHelp";
import { Proposals } from "./Proposals";
import { TrackList } from "./TrackList";

// "投递跟进" (docs/specs/投递跟进.md, design: docs/specs/投递跟进_设计.md): every job the user applied to, its stage, what
// needs their eye today, and the suggestions their own AI made from their email, which only the user confirms.
export default async function TrackPage() {
  const user = await requireUser();
  const { locale, t } = await getT();
  const clock = await clockOf(user.id);
  const [o, ask, n] = await Promise.all([trackOverview(user.id), track.askToday(user.id, clock), track.navCount(user.id)]);
  return (
    <div className="mx-auto max-w-5xl px-4 py-5">
      <TrackRefresh n={n} />
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold">{t("投递跟进", "Applications")}</h1>
        {o.counts.all > 0 && <span className="text-sm text-slate-500">{t(`已投 ${o.counts.all} 个 · 进行中 ${o.counts.active} 个`, `${o.counts.all} applied · ${o.counts.active} still open`)}</span>}
      </div>
      <p className="mt-1 mb-4 text-sm text-slate-600">{t("投过的岗位都在这里。收到测评、面试、拒信时，把状态改一下；你填的日期快到了，这里会提醒你。",
        "Every job you applied to is here. When you hear back, change its status; when a date you set is close, this page reminds you.")}</p>
      <DailyAsk locale={locale} ask={ask} />
      <Proposals locale={locale} proposals={o.proposals} today={o.today} />
      {o.items.length === 0 ? (
        <div className="mt-5 rounded-lg border border-dashed border-slate-300 p-8 text-center text-slate-600" data-track-empty>
          <p className="mx-auto max-w-xl">{t("还没有投过的岗位。在「要投的」里投完一份点「已提交，下一个」，或者勾「我已申请」，岗位就会出现在这里。装了浏览器插件的话，提交成功后会自动记。",
            "Nothing applied yet. After you apply, press \"Submitted, next\" or tick \"Applied\" in To apply and the job shows up here. With the browser extension it is recorded for you once you submit.")}</p>
          <Link href="/apply" className="mt-3 inline-block text-sm underline">{t("去要投的 →", "To apply →")}</Link>
        </div>
      ) : (
        <TrackList locale={locale} items={o.items} counts={o.counts} today={o.today} tz={clock.tz} />
      )}
      <EmailHelp locale={locale} />
    </div>
  );
}
