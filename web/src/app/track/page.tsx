import Link from "next/link";
import { DailyAsk } from "@/components/DailyAsk";
import { MailAuto } from "@/components/MailAuto";
import { btn, empty } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getT } from "@/lib/locale";
import { mail } from "@/lib/mail-auto";
import { titled } from "@/lib/page-title";
import { clockOf, track, trackOverview } from "@/lib/track";
import { EmailHelp, TrackRefresh } from "./EmailHelp";
import { Proposals } from "./Proposals";
import { TrackList } from "./TrackList";

// "投递跟进" (docs/specs/投递跟进.md, design: docs/specs/投递跟进_设计.md): every job the user applied to, its stage, what
// needs their eye today; at the top "Sync email" (docs/specs/每天自动看邮件_设计.md), and the emails it would not
// decide alone, for the user to pick.
export const generateMetadata = () => titled("投递跟进", "Applications");
export default async function TrackPage() {
  const user = await requireUser();
  const { locale, t } = await getT();
  const clock = await clockOf(user.id);
  const [o, ask, n, mailState] = await Promise.all([trackOverview(user.id), track.askToday(user.id, clock), track.navCount(user.id), mail.state()]);
  const stageAt = Object.fromEntries(o.items.map((i) => [i.id, i.stage_at]));
  return (
    <div className="mx-auto max-w-5xl px-4 py-5">
      <TrackRefresh n={n} />
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold">{t("投递跟进", "Applications")}</h1>
        {o.counts.all > 0 && <span className="text-sm text-slate-500">{t(`已投 ${o.counts.all} 个 · 进行中 ${o.counts.active} 个`, `${o.counts.all} applied · ${o.counts.active} still open`)}</span>}
      </div>
      <p className="mt-1 mb-4 text-sm text-slate-600">{t("投过的岗位都在这里。收到测评、面试、拒信时，把状态改一下；你填的日期快到了，这里会提醒你。",
        "Every job you applied to is here. When you hear back, change its status; when a date you set is close, this page reminds you.")}</p>
      {/* the page's clock is read once per request (a server component draws it once) */}
      {/* eslint-disable-next-line react-hooks/purity */}
      <MailAuto locale={locale} initial={mailState} now={Date.now()} applied={o.counts.all} pending={o.proposals.length} />
      <DailyAsk locale={locale} ask={ask} />
      <Proposals locale={locale} proposals={o.proposals} today={o.today} stageAt={stageAt} tz={clock.tz} />
      <TrackList locale={locale} items={o.items} counts={o.counts} today={o.today} tz={clock.tz} empty={
        <div className={`mt-5 ${empty.frame} text-slate-600`} data-track-empty>
          <p className="mx-auto max-w-xl">{t("还没有投过的岗位。在「等待投递」里投完一份，点那一行的【我已投】，岗位就会出现在这里。装了浏览器插件的话，提交成功后会自动记。",
            "Nothing applied yet. After you apply, press \"I applied\" on the job in Ready to apply and it shows up here. With the browser extension it is recorded for you once you submit.")}</p>
          <Link href="/apply" className={`mt-4 ${btn.primary}`}>{t("去等待投递", "Go to Ready to apply")}</Link>
        </div>
      } />
      <EmailHelp locale={locale} />
    </div>
  );
}
