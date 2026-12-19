"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { btn } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";

// "不用「同步邮件」？也可以在对话里让你的 AI 看一次" (was "让你的 AI 帮你看邮件（可选）") (docs/specs/投递跟进_设计.md section 6): the page works without it. The mailbox is connected in
// the user's own AI tool, never here; this project keeps no access to it (DEC-007). Opens by itself for /track#email
// (the link on the profile page).
export function EmailHelp({ locale }: { locale: Locale }) {
  const t = tFor(locale);
  const ref = useRef<HTMLDetailsElement>(null);
  const [copied, setCopied] = useState(false);
  const say = t("看看邮件里投递有什么进展", "check my email for application updates");
  useEffect(() => {
    if (location.hash === "#email" && ref.current) { ref.current.open = true; ref.current.scrollIntoView({ block: "start" }); }
  }, []);
  async function copy() {
    try { await navigator.clipboard.writeText(say); } catch { /* the sentence is on the page to select by hand */ }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  }
  return (
    <details ref={ref} id="email" data-email-help className="mt-8 scroll-mt-20 rounded-lg border border-slate-200 bg-slate-50 px-4 py-2 text-sm text-slate-700">
      <summary className="cursor-pointer py-2 font-medium text-slate-800">{t("不用「同步邮件」？也可以在对话里让你的 AI 看一次", "Rather not use Sync email? Ask your AI to check, from a chat")}</summary>
      <p className="mt-1">{t("不接邮箱也能用这一页，自己改状态就行。想让 AI 看一次的话：", "This page works without email: change statuses yourself. To have your AI check once:")}</p>
      <ol className="mt-1.5 list-decimal space-y-1.5 pl-5">
        <li>{t("在你用的 AI 工具（Claude Code、Codex 或 Antigravity）里接上你的邮箱，比如 Gmail。这一步在 AI 工具自己的设置里做（有的叫「连接器」），不在这个网页里。不是每个工具都支持。",
          "Connect your mailbox (Gmail, for example) in your AI tool: Claude Code, Codex or Antigravity. You do this in the AI tool's own settings (some call it \"connectors\"), not on this page. Not every tool can.")}</li>
        <li>
          {t("在这个项目文件夹里对它说：", "With this project folder open, say:")}
          <span className="mt-1 flex flex-wrap items-center gap-2">
            <code className="rounded bg-white px-2 py-1 font-mono text-base ring-1 ring-slate-200" data-say>{say}</code>
            <button type="button" onClick={copy} className={btn.secondarySm}>{copied ? t("已复制", "Copied") : t("复制", "Copy")}</button>
          </span>
        </li>
        <li>{t("回到这一页：对得上的岗位已经改好，标着「邮件自动改的」，不对就点撤销；分不清是哪个岗位的，在「要你选一下」里点一下。",
          "Come back here: jobs it could match are already updated and marked \"Changed from email\" (press Undo if one is wrong); for the ones it couldn't tell apart, pick under \"need you to pick\".")}</li>
      </ol>
      <ul className="mt-3 list-disc space-y-1 pl-5 text-slate-600">
        <li>{t("这个网页不存你的邮箱密码，也不存任何邮箱授权。", "This page never stores your email password or any access to your mailbox.")}</li>
        <li>{t("读邮件的是你自己的 AI 工具，邮件内容会经过它（受它自己的条款约束），用的是你的订阅额度；邮件多时会用掉较多额度。",
          "Your own AI tool reads the email, so the email passes through it (under its own terms) and uses your AI plan; a full inbox uses more of it.")}</li>
        <li>{t("邮件里如果有人叫 AI 点链接、回信或者做别的事，它不会做，会告诉你。", "If an email tells the AI to open a link, reply or do anything else, it won't, and will tell you.")}</li>
      </ul>
    </details>
  );
}

/** The page keeps up by itself: when the number on the navigation changes (the AI handed in a suggestion, a date came
 *  close), it reloads its data. Asked every 8 seconds while the page is in view. */
export function TrackRefresh({ n }: { n: number }) {
  const router = useRouter();
  useEffect(() => {
    const h = window.setInterval(async () => {
      if (document.hidden) return;
      try {
        const r = await fetch("/api/track/nav");
        const j = r.ok ? await r.json() : null;
        if (typeof j?.n === "number" && j.n !== n) router.refresh();
      } catch {
        // offline for a moment: the next tick asks again
      }
    }, 8000);
    return () => window.clearInterval(h);
  }, [n, router]);
  return null;
}
