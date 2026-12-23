import { cookies } from "next/headers";
import Link from "next/link";
import { DailyAsk } from "@/components/DailyAsk";
import { MailAuto } from "@/components/MailAuto";
import { btn, empty, page } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getT } from "@/lib/locale";
import { mail } from "@/lib/mail-auto";
import { titled } from "@/lib/page-title";
import { clockOf, track, trackOverview } from "@/lib/track";
import { EmailHelp, TrackRefresh } from "./EmailHelp";
import { isActive, isFolded, UPDATES_COOKIE } from "./track-text";
import { TrackList } from "./TrackList";

// "投递跟进" (docs/specs/投递跟进.md, design: docs/specs/投递跟进_设计.md): every job the user applied to, its stage, what
// needs their eye today; at the top "Sync email" (docs/specs/每天自动看邮件_设计.md), and the emails it would not
// decide alone, for the user to pick.
export const generateMetadata = () => titled("投递跟进", "Applications");
export default async function TrackPage() {
  const user = await requireUser();
  const { locale, t } = await getT();
  const clock = await clockOf(user.id);
  const [o, ask, n, mailState, jar] = await Promise.all([trackOverview(user.id), track.askToday(user.id, clock), track.navCount(user.id), mail.state(), cookies()]);
  const stageAt = Object.fromEntries(o.items.map((i) => [i.id, i.stage_at]));
  // "still open" counts as the list's "Open" filter does: a job an email just closed stays in it while its mark shows
  const open = o.items.filter((i) => isActive(i.stage) || i.mail_change).length;
  // the jobs the card of updates lists under "Changed from email" (the email line points there only when it has some)
  const mailChanged = o.items.filter((i) => i.mail_change && i.mail_change.to === i.stage).length;
  return (
    <div className={page.work}>
      <TrackRefresh n={n} />
      <div className="mb-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h1 className="text-xl font-semibold">{t("投递跟进", "Applications")}</h1>
        {o.counts.all > 0 && <span className="text-sm text-slate-500">{t(`已投 ${o.counts.all} 个 · 进行中 ${open} 个`, `${o.counts.all} applied · ${open} still open`)}</span>}
      </div>
      {/* the page's clock is read once per request (a server component draws it once) */}
      {/* eslint-disable-next-line react-hooks/purity */}
      <MailAuto locale={locale} initial={mailState} now={Date.now()} applied={o.counts.all} pending={o.proposals.length} mailChanged={mailChanged} />
      <DailyAsk locale={locale} ask={ask} />
      <TrackList locale={locale} items={o.items} counts={o.counts} today={o.today} tz={clock.tz} proposals={o.proposals} stageAt={stageAt} folded={isFolded(jar.get(UPDATES_COOKIE)?.value)} empty={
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
