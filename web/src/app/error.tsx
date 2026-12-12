"use client";
import { useEffect } from "react";
import { useT } from "@/components/LocaleProvider";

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
      <p className="mt-3 text-sm leading-6 text-slate-700">
        {t("是我们这边出了问题，不是你的操作造成的。你已经保存的档案、岗位和简历都还在。请先点「再试一次」；如果还是不行，过几分钟再来，或者先回到今天的岗位。",
           "Something went wrong on our side; it was not caused by anything you did. Your saved profile, jobs and resumes are safe. Please press \"Try again\" first. If that does not help, come back in a few minutes, or go to today's jobs.")}
      </p>
      <div className="mt-6 flex flex-wrap items-center gap-4">
        <button type="button" onClick={() => retry()} className="rounded-lg bg-blue-700 px-4 py-2 text-sm font-medium text-white hover:bg-blue-800">
          {t("再试一次", "Try again")}
        </button>
        {/* a full page load on purpose: it also clears whatever state the failed page left behind */}
        <a href="/today" className="text-sm text-blue-700 underline">{t("回到今天的岗位", "Go to today's jobs")}</a>
      </div>
      {error.digest && (
        <p className="mt-8 text-xs text-slate-400">{t(`如果你向我们反馈这个问题，请附上这个编号：${error.digest}`, `If you report this problem, please include this reference: ${error.digest}`)}</p>
      )}
    </div>
  );
}
