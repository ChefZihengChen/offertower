import type { Metadata } from "next";
import Link from "next/link";
import { apiSwitchLive, MAIL_GUARDED } from "@/components/guard-flags";
import { box, link, page } from "@/components/ui";
import { apiDoc } from "@/lib/guard";
import { getT } from "@/lib/locale";
import { Markdown, titleOf } from "./Markdown";

export const metadata: Metadata = { title: "API" };

// /help/api: the API billing notice (docs/api-billing.zh-CN.md, docs/api-billing.md) in the page's language, the same
// files the profile's dialog links to (docs/specs/AI底线_设计.md 3.6). Not in the navigation.
export default async function ApiHelp() {
  const { locale, t } = await getT();
  const doc = apiDoc(locale === "en" ? "en" : "zh");
  const live = apiSwitchLive();
  const mailLive = MAIL_GUARDED;                       // the daily email check goes through the guard (guard-flags.ts)
  if (!doc) return (
    <div className={page.read}>
      <h1 className="text-xl font-semibold">{t("用 API 付费之前", "Before paying by API")}</h1>
      <p className="mt-2 text-sm text-slate-600">{t("这份说明没找到。它在项目的 docs 文件夹里，名字是 api-billing。", "The guide was not found. It is the api-billing file in the project's docs folder.")}</p>
    </div>
  );
  return (
    <div className={page.read}>
      <h1 className="text-xl font-semibold">{titleOf(doc.markdown)}</h1>
      <p className="mt-1 text-sm text-slate-600" data-doc-version>
        {t(`说明版本：${doc.version}`, `Guide version: ${doc.version}`)}
        {live && <> · <Link href="/profile#billing" className={link}>{t("在「我的档案」打开 →", "Turn it on in Profile →")}</Link></>}
      </p>
      {(!live || !mailLive) && (
        <div className={`mt-3 max-w-2xl ${box.attention}`} data-api-not-yet>
          {!live && <>
            <p className="font-semibold">{t("现在还不能用 API，开关还没放开，先不用照下面做。", "API billing can't be used yet: the switch is not open, so don't follow the steps below for now.")}</p>
            <p className="mt-1">{mailLive
              ? t("这个网页现在自己启动的 AI 只有「同步邮件」（你点的同步和后台定时看），它只走订阅、不走 API，所以「我的档案」里没有这个开关，你的 AI 工具照旧走订阅。下面是开关放开以后要看的说明，命令先不要运行。",
                "The only AI this app starts by itself today is email sync (the syncs you press and the background check), and it runs on your plan only, never the API. So there is no switch in Profile, and your AI tool keeps using your plan. Below is the guide for when the switch opens; don't run its commands now.")
              : t("这个网页现在还不会自己启动 AI，所以「我的档案」里没有这个开关，你的 AI 工具照旧走订阅。下面是开关放开以后要看的说明，命令先不要运行。",
                "This app does not start an AI by itself yet, so there is no switch in Profile, and your AI tool keeps using your plan. Below is the guide for when the switch opens; don't run its commands now.")}</p>
          </>}
          {!mailLive && <p className={live ? "" : "mt-1"}>{t("说明里提到的「每天看邮件」也还没上线，那是以后的事。", "The daily email check the guide mentions is not here yet either; that part is for later.")}</p>}
        </div>
      )}
      <Markdown text={doc.markdown} copyLabel={t("复制", "Copy")} copiedLabel={t("已复制", "Copied")} copy={live} />
      <p className="mt-8 text-sm"><Link href="/profile#billing" className={link}>{t("回到我的档案 →", "Back to Profile →")}</Link></p>
    </div>
  );
}
