"use client";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { LangToggle } from "@/components/LangToggle";
import { useLocale } from "@/components/LocaleProvider";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText, send } from "@/lib/labels";
import { aiStart } from "./stage-text";

// "开始前，30 秒看懂它怎么工作": what runs where, who does the reading and writing, why the AI asks to run
// `node oj.mjs`, where the data goes, what the extension does and does not do. On first use (no
// profiles.onboarding.notice_read_at) the root layout opens it on whatever page the user lands on, and it closes only
// through "I've read this", which records the click. Opened again later (NoticeLink) it is read-only and closes the
// usual ways. The first-use one is rendered by the layout itself (never inside a paragraph); the re-opened one goes
// through a portal to <body>, so a link placed inside running text never nests a dialog in a <p>.

function Points({ locale }: { locale: Locale }) {
  const t = tFor(locale);
  const points: [string, string][] = [
    [t("只在你这台电脑上运行", "Runs only on this computer"),
      t("这个网页只在你这台电脑上打开，别人连不上。你的简历、经历、签证情况都存在你电脑上的项目文件夹里。没有账号，也没有我们的服务器。",
        "This page opens only on your own computer; nobody else can reach it. Your resume, experience and visa details are kept in the project folder on your computer. There is no account and no server of ours.")],
    [t("读和写交给你自己的 AI", "Your own AI does the reading and writing"),
      t("读旧简历、问清经历、改简历、写申请表答案，都由你已经在用的 Claude Code、Codex 或 Antigravity 来做，用的是你自己的订阅额度。不用填任何 API 密钥，也不另外收费。",
        "Reading your old resume, asking about your experience, tailoring resumes and writing answers for application forms are all done by the Claude Code, Codex or Antigravity you already use, on your own plan. There is no key to paste in and nothing extra to pay.")],
    [t("为什么 AI 会问“能不能运行 node oj.mjs”", "Why your AI asks whether it may run “node oj.mjs”"),
      t("这是一条命令，也是 AI 和这个网页说话的唯一方式：用它取你的档案和岗位，再把写好的简历交回来。每次交回，网页都会对照你说过的事实检查一遍，编出来的内容进不来。AI 问的时候点允许就行，它不需要你的任何密码。",
        "It is a command, and the only way your AI talks to this page: it fetches your profile and jobs with it, and hands back the resumes it wrote. Every time, the page checks what comes back against the facts you gave, and anything made up does not get in. When your AI asks, just allow it; it needs none of your passwords.")],
    [t("你的资料会经过你的 AI 工具", "Your information passes through your AI tool"),
      t("AI 读档案时，内容按那个工具自己的条款发给它的服务商。除此之外，不发到任何地方。",
        "When your AI reads your profile, the content goes to that tool's provider under the tool's own terms. Apart from that, it is sent nowhere.")],
    [t("点【定制材料】会发生什么", "What “Tailor materials” does"), aiStart(t)],
    [t("Chrome 插件（可选）", "Chrome extension (optional)"),
      t("在常见的招聘网站申请表上（Greenhouse、Ashby、Lever，很多公司用它们收简历）替你填好姓名、简历和答案。它不会替你点“提交”。按你的档案填的工作许可、担保等题，和 AI 替你选的、写的答案，都标黄请你核对；只有你能答的题标红留给你。遇到验证码、要先注册账号的网站，它不会绕过。",
        "On the application forms of common hiring sites (Greenhouse, Ashby and Lever, which many companies use to collect applications) it fills in your name, resume and answers for you. It never presses Submit for you. Answers filled from your profile, such as work authorization and sponsorship, and answers your AI chose or wrote are marked in yellow for you to check; questions only you can answer are marked in red. It does not get around captchas or sites that make you create an account first.")],
  ];
  return (
    <ul className="mt-3 space-y-3 text-sm leading-relaxed text-slate-700">
      {points.map(([head, body]) => (
        <li key={head} className="flex gap-2">
          <span aria-hidden className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-700" />
          <p><b className="font-semibold text-slate-900">{head}{locale === "en" ? ": " : "："}</b>{body}</p>
        </li>
      ))}
    </ul>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/** The dialog itself. firstUse: only the "I've read this" button closes it (no X, no Esc, no click outside). */
function NoticeDialog({ locale, firstUse, onClose }: { locale: Locale; firstUse: boolean; onClose: () => void }) {
  const t = tFor(locale);
  const router = useRouter();
  const box = useRef<HTMLDivElement>(null);
  const title = useId();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  // Focus goes into the dialog and stays there (Tab wraps, a click on the dimmed page does not take it out), the page
  // behind does not scroll, and focus returns to where it was afterwards. Listened to on the whole document, so a Tab
  // or an Esc pressed while focus is somewhere else still lands here.
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const focusIn = () => box.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    focusIn();
    function onKey(e: KeyboardEvent) {
      const el = box.current;
      if (!el) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        if (!firstUse) closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const items = [...el.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const at = document.activeElement;
      if (!items.length) return e.preventDefault();
      const first = items[0], last = items[items.length - 1];
      if (!el.contains(at)) { e.preventDefault(); (e.shiftKey ? last : first).focus(); }
      else if (e.shiftKey && at === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && at === last) { e.preventDefault(); first.focus(); }
    }
    function onFocus(e: FocusEvent) {
      if (box.current && e.target instanceof Node && !box.current.contains(e.target)) focusIn();
    }
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("focusin", onFocus);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("focusin", onFocus);
      document.body.style.overflow = overflow;
      before?.focus?.();
    };
  }, [firstUse]);

  async function read() {
    setBusy(true);
    setErr("");
    const r = await send("/api/profile", { notice_read: true });
    setBusy(false);
    if (!r.ok) return setErr(errorText(locale, r.code));
    markRead();
    onClose();
    router.refresh();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-3 sm:items-center sm:p-6 print:hidden"
      onMouseDown={(e) => { if (e.target !== e.currentTarget) return; e.preventDefault(); if (!firstUse) onClose(); }} data-first-use-notice={firstUse ? "first" : "reread"}>
      <div ref={box} role="dialog" aria-modal="true" aria-labelledby={title}
        className="flex max-h-[calc(100dvh-1.5rem)] w-full max-w-xl flex-col rounded-xl bg-white shadow-xl sm:max-h-[calc(100dvh-3rem)]">
        <div className="flex items-start gap-3 border-b border-slate-100 px-5 pb-3 pt-4">
          <h2 id={title} className="flex-1 text-lg font-semibold leading-snug">{firstUse
            ? t("开始前，30 秒看懂它怎么工作", "Before you start: how it works, in 30 seconds")
            : t("它怎么工作", "How it works")}</h2>
          {/* the header's language switch is behind the dimmed page: the first-use notice carries its own */}
          {firstUse && <LangToggle />}
          {!firstUse && (
            <button type="button" onClick={onClose} aria-label={t("关闭", "Close")} className="-mr-1 rounded-md px-2 py-0.5 text-xl leading-none text-slate-500 hover:bg-slate-100">×</button>
          )}
        </div>
        <div className="overflow-y-auto px-5 pb-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-300" tabIndex={0} role="region" aria-label={t("说明内容", "What it says")}>
          <Points locale={locale} />
          <p className="mt-3 text-xs text-slate-500">{t("以后想再看：「设置」里的「第一次用的说明」，或建档第 1 步里的「它怎么工作」。", "To read this again: “First-use notes” in Settings, or “How it works” in step 1 of onboarding.")}</p>
        </div>
        <div className="space-y-2 border-t border-slate-100 px-5 py-3">
          {err && <p role="alert" className="rounded-md bg-rose-50 p-2 text-sm text-rose-800">{err}</p>}
          {firstUse ? (
            <div className="flex flex-wrap items-center gap-3">
              <button type="button" data-autofocus disabled={busy} onClick={read}
                className="w-full rounded-md bg-blue-700 px-5 py-2.5 text-white hover:bg-blue-800 disabled:opacity-50 sm:w-auto">
                {busy ? t("正在保存…", "Saving…") : err ? t("再试一次", "Try again") : t("我已阅读", "I've read this")}
              </button>
              {/* only after a failed save, so a broken connection never locks the user out of the page */}
              {err && <button type="button" onClick={onClose} className="text-sm text-slate-600 underline">{t("先关掉，下次再提醒我", "Close for now and remind me next time")}</button>}
            </div>
          ) : (
            <button type="button" data-autofocus onClick={onClose} className="w-full rounded-md border border-slate-300 px-5 py-2 hover:bg-slate-50 sm:w-auto">{t("关闭", "Close")}</button>
          )}
        </div>
      </div>
    </div>
  );
}

// Once "I've read this" is saved, this tab never shows the notice again, even if a page rendered before the save
// (a prefetched or cached one) still says it is unread.
const READ_KEY = "oj-notice-read";
let readHere = false;
const listeners = new Set<() => void>();
function markRead() {
  readHere = true;
  try { sessionStorage.setItem(READ_KEY, "1"); } catch { /* private mode: the in-memory flag still holds */ }
  listeners.forEach((f) => f());
}
const subscribe = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
const readSnapshot = () => { if (readHere) return true; try { return sessionStorage.getItem(READ_KEY) === "1"; } catch { return false; } };
const unreadOnServer = () => false;

/** Mounted by the root layout when the notice has not been read yet: open on arrival, closed for good by the click. */
export function FirstUseNotice() {
  const locale = useLocale();
  const [open, setOpen] = useState(true);
  const read = useSyncExternalStore(subscribe, readSnapshot, unreadOnServer);
  return open && !read ? <NoticeDialog locale={locale} firstUse onClose={() => setOpen(false)} /> : null;
}

/** A link-style button that opens the notice again, read-only. */
export function NoticeLink({ label, className }: { label?: string; className?: string }) {
  const locale = useLocale();
  const t = tFor(locale);
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={className ?? "text-sm text-blue-700 underline"} aria-haspopup="dialog">
        {label ?? t("它怎么工作", "How it works")}
      </button>
      {open && createPortal(<NoticeDialog locale={locale} firstUse={false} onClose={() => setOpen(false)} />, document.body)}
    </>
  );
}
