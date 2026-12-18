"use client";
import { useEffect } from "react";
import { useT } from "@/components/LocaleProvider";
import { btn } from "@/components/ui";

// Shown in place of a page that failed (review P1-4): the header and footer stay, the user gets a plain sentence and a
// way forward. The error itself is never shown: only its reference number, which matches the server log.
export default function PageError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  const t = useT();
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="mx-auto max-w-xl px-4 py-16">
      <h1 className="text-xl font-semibold">{t("这个页面没能打开", "This page could not be shown")}</h1>
      {/* the app runs on the user's own computer: no "we", and the way out is restarting it (设计规范 6.2 rule 3) */}
      <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-700">
        {t("你保存的档案、岗位和简历都还在。先点「再试一次」。",
           "Your saved profile, jobs and resumes are safe. Press “Try again” first.")}
      </p>
      <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-700">
        {t("还是打不开的话，重启一下网页：回到你运行 npm run dev 的那个终端窗口，按 Ctrl+C 停掉，再运行一次 npm run dev，然后刷新这一页。如果网页是你的 AI 帮你启动的，跟它说「帮我重启网页」。",
           "If it still does not open, restart the app: in the terminal window where you ran npm run dev, press Ctrl+C, run npm run dev again, then reload this page. If your AI started the app for you, ask it to restart the app.")}
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => retry()} className={btn.primary}>
          {t("再试一次", "Try again")}
        </button>
        {/* a full page load on purpose: it also clears whatever state the failed page left behind */}
        <a href="/library" className={btn.secondary}>{t("回到岗位库", "Go to the job library")}</a>
      </div>
      {error.digest && (
        <p className="mt-8 text-xs text-slate-500">{t(`想报告这个问题：到本项目的 GitHub 页面提一个 Issue，附上这个编号：${error.digest}`, `To report this, open an issue on this project's GitHub page and include this reference: ${error.digest}`)}</p>
      )}
    </div>
  );
}
