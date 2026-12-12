"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { draftErrorText } from "./prep-text";

// Two notes on a prepared pack, each with one button (QA P1-7, P1-4):
// StaleNote: the profile changed after the pack was prepared; the button prepares it again.
// AnswersNote: the answers to the form's open questions are being written, or could not be; the button writes them
// again. Neither button uses a place in today's application limit: the card is already one of the user's.

const post = (id: number, action: string) =>
  fetch(`/api/cards/${id}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action }) });

/** One press of a note's button: true when the run began (or one is already going, which is watched the same way). */
function useStart(id: number, action: string, locale: Locale) {
  const t = tFor(locale);
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  async function start(e: React.MouseEvent) {
    // the note also sits inside the list's link to the card: the press is the button's alone
    e.preventDefault();
    e.stopPropagation();
    setBusy(true);
    setNote("");
    try {
      const r = await post(id, action);
      const j = await r.json().catch(() => null);
      if (!r.ok && j?.error !== "busy")
        setNote(j?.error === "not_wanted" ? t("这个岗位已经不在「要投的」里了，刷新页面看看。", "This job is no longer in your list. Refresh the page.")
          : j?.error === "not_ready" ? t("这份材料还没准备好，等它做完再点。", "The materials are not ready yet. Wait for them to finish.")
          : t("没能开始，请再点一次。", "Could not start. Please try again."));
      router.refresh();
    } catch {
      setNote(t("网络不通，没能开始。请检查网络后再点一次。", "No connection, so it did not start. Check your network and try again."));
    } finally {
      setBusy(false);
    }
  }
  return { busy, note, start };
}

/** compact: one line for the list on /apply; otherwise the box at the top of the card's own page. */
export function StaleNote({ id, locale, compact = false }: { id: number; locale: Locale; compact?: boolean }) {
  const t = tFor(locale);
  const { busy, note, start } = useStart(id, "retry", locale);
  const said = t("这份材料准备好之后，你的档案改过了。", "Your profile changed after this was prepared.");
  const button = (
    <button onClick={start} disabled={busy} className={compact ? "underline disabled:opacity-40" : "mt-2 rounded-md bg-amber-800 px-3 py-1.5 text-white hover:bg-amber-900 disabled:opacity-40"}>
      {t("重新准备", "Prepare it again")}
    </button>
  );
  const err = note ? <span className="text-rose-700" role="status"> {note}</span> : null;
  if (compact) return <p className="mt-1.5 w-full text-xs text-amber-800 sm:mt-1">{said} {button}{err}</p>;
  return (
    <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="status">
      <p className="font-medium">{said}</p>
      <p className="mt-1">{t("下面的简历和 AI 写的回答还是按改之前的档案写的（表上的姓名、邮箱、电话和链接已经是最新的）。重新准备不占今天的申请名额。",
        "The resume and the AI-written answers below were written from your profile as it was (the name, email, phone and links on the form are already current). Preparing again does not use one of today's applications.")}</p>
      {button}{err}
    </div>
  );
}

/** state: of the run that writes the answers (form_drafts). Nothing is shown once they are written. */
export function AnswersNote({ id, state, error, locale }: { id: number; state: "running" | "done" | "failed"; error: string | null; locale: Locale }) {
  const t = tFor(locale);
  const router = useRouter();
  const { busy, note, start } = useStart(id, "answers", locale);
  useEffect(() => {
    if (state !== "running") return;
    // asks the small card endpoint, and reloads the page's data only when the run has ended
    const h = window.setInterval(async () => {
      try {
        const r = await fetch(`/api/cards/${id}`);
        const j = r.ok ? await r.json() : null;
        if (j && j.answers !== "running") router.refresh();
      } catch {
        // offline for a moment: the next tick asks again
      }
    }, 3000);
    return () => window.clearInterval(h);
  }, [state, id, router]);
  if (state === "running")
    return <p className="mt-2 animate-pulse rounded-md bg-slate-100 p-2 text-xs text-slate-600" role="status">
      {t("AI 正在按你的事实写表上的开放题，一般不到一分钟，写好后这里会自动更新。其余各项已经可以用了。", "The AI is writing the form's open questions from your facts. It usually takes under a minute and this page updates by itself. Everything else is ready to use.")}</p>;
  if (state !== "failed") return null;
  return (
    <div className="mt-2 rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900" role="status">
      <p>{draftErrorText(t, error)}</p>
      <p className="mt-1">{t("简历不受影响。再写一次不占今天的申请名额。", "Your resume is not affected. Writing them again does not use one of today's applications.")}</p>
      <button onClick={start} disabled={busy} className="mt-2 rounded-md bg-rose-800 px-3 py-1.5 text-white hover:bg-rose-900 disabled:opacity-40">{t("再写一次", "Write them again")}</button>
      {note && <p className="mt-1 text-xs" role="status">{note}</p>}
    </div>
  );
}
