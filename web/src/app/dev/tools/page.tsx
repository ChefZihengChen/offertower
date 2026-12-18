import Link from "next/link";
import { notFound } from "next/navigation";
import { devToolsOn } from "@/lib/dev-tools";
import { requireUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { getProfile, localDay } from "@/lib/feed";
import { getT } from "@/lib/locale";
import { quotaOf } from "@/lib/quota";
import { ToolButtons } from "./ToolButtons";

// Test tools (lib/testing.ts): the state of the local account, and buttons that skip the waiting.
export default async function Tools() {
  if (!devToolsOn()) notFound();
  const user = await requireUser();
  const { locale, t } = await getT();
  const p = await getProfile(user.id);
  const day = localDay(p?.timezone);
  const s = await one<{ facts: number; cards: number; wanted: number; feed: number | null }>(
    `select (select count(*)::int from facts where user_id = $1) as facts,
            (select count(*)::int from cards where user_id = $1) as cards,
            (select count(*)::int from cards where user_id = $1 and decision = 'want') as wanted,
            (select n from feeds where user_id = $1 and day = $2) as feed`, [user.id, day]);
  const quota = await quotaOf(user.id);
  const rows: [string, string][] = [
    [t("建档", "Onboarding"), p?.onboarded_at ? t("已完成", "done") : t("没完成", "not done")],
    [t("事实", "Facts"), String(s?.facts ?? 0)],
    [t(`今天（${day}）的推送`, `Today's feed (${day})`), s?.feed == null ? t("还没出", "not made yet") : t(`${s.feed} 个`, `${s.feed} jobs`)],
    [t("卡片 / 定制过材料", "Cards / sent to tailoring"), `${s?.cards ?? 0} / ${s?.wanted ?? 0}`],
    [t("今天的份数", "Today's limit"), t(`用了 ${quota.used}，上限 ${quota.limit}`, `${quota.used} used of ${quota.limit}`)],
  ];
  return (
    <div className="mx-auto max-w-3xl px-4 py-5">
      <h1 className="text-xl font-semibold">{t("测试工具", "Test tools")}</h1>
      <p className="mt-1 text-sm text-slate-600">
        {t("每个按钮只动你自己的本地数据，点完马上生效，不用等第二天。",
           "Each button changes your own local data, at once: no waiting for tomorrow.")}
      </p>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 rounded-lg border border-slate-200 p-4 text-sm">
        {rows.map(([k, v]) => [<dt key={`k${k}`} className="text-slate-500">{k}</dt>, <dd key={`v${k}`}>{v}</dd>])}
      </dl>
      <ToolButtons locale={locale} />
      <div className="mt-6 flex flex-wrap gap-4 text-sm">
        <Link href="/today" className="text-blue-700 underline">{t("去今天的岗位", "Go to today's jobs")}</Link>
        <Link href="/apply" className="text-blue-700 underline">{t("去等待投递", "Go to Ready to apply")}</Link>
      </div>
    </div>
  );
}
