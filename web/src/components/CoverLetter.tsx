"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { MAX_COVER } from "@/lib/cover";
import { tFor, type Locale } from "@/lib/i18n";
import { JustKept, StillRight } from "./StillRight";
import { useTyped } from "./still-right-store";
import { reasonWord } from "./stage-text";
import { btn } from "./ui";

// The cover letter of one job (lib/cover.ts): read, changed by hand, downloaded. The greeting, the closing and the name are put around the paragraphs by
// the app. Saving runs the same check as for the AI's; a letter with a problem has no PDF and does not reach the extension until it is put right.
export function CoverLetter({ locale, cardId, body, name, problem, note, now, confirm, agreed, noHeader }: {
  locale: Locale; cardId: number; body: string; name: string; problem?: { zh: string; en: string }; note?: string; now?: string; confirm?: string; agreed?: string; noHeader: boolean }) {
  const t = tFor(locale), router = useRouter(), url = `/api/cards/${cardId}/confirm`;
  const [text, setText] = useState(body), [from, setFrom] = useState(body);
  if (from !== body) { setFrom(body); if (text === from) setText(body); }   // another letter on file: words typed and not saved stay
  const [sending, setSending] = useState(false), [drawing, draw] = useTransition(), busy = sending || drawing;
  const [after, setAfter] = useState<"saved" | "failed" | null>(null), [copied, setCopied] = useState(false);
  const typed = text !== body;
  useTyped(url, typed ? "cover_letter" : "");

  async function save() {
    if (busy) return;
    setSending(true);
    setAfter(null);
    const r = await fetch(`/api/cards/${cardId}/cover`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) }).catch(() => null);
    setSending(false);
    setAfter(r?.ok ? "saved" : "failed");
    if (r?.ok) { setFrom(text); draw(() => router.refresh()); }
  }
  async function copy() {
    try { await navigator.clipboard.writeText(`Dear Hiring Team,\n\n${text.trim()}\n\nSincerely,\n${name}`); setCopied(true); window.setTimeout(() => setCopied(false), 1500); } catch { /* the text can still be selected by hand */ }
  }
  return (
    <section data-cover-letter className="mt-5 rounded-lg border border-slate-200 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-semibold">{t("求职信（cover letter）", "Cover letter")}</h2>
        {body && !problem && !noHeader && !typed && <a href={`/api/cards/${cardId}/cover`} className={btn.secondarySm}>{t("下载 PDF", "Download PDF")}</a>}
        {text.trim() && <button type="button" onClick={() => void copy()} className={btn.secondarySm}>{copied ? t("已复制", "Copied") : t("复制全文", "Copy it all")}</button>}
      </div>
      {body ? note && <p className="mt-1 text-xs text-slate-500">{note}</p>
        : <p className="mt-1 text-slate-600">{t("这份申请还没有求职信。点【重新定制】会写一封，也可以自己在下面写。", "There is no cover letter for this application yet. \"Tailor again\" writes one, or write your own below.")}</p>}
      {problem && (
        <div data-cover-problem className="mt-2 text-rose-700">
          <p>{t("下面这封先不会用（不能下载，插件也不会填），要先改好：", "This letter is not used yet (no download, and the extension leaves it out) until it is put right: ")}{reasonWord(t, problem)}</p>
          {now && <p data-fact-now className="text-slate-700">{now}</p>}
          {confirm && <StillRight locale={locale} url={url} confirm={confirm} about={t("求职信", "The cover letter")} />}
        </div>
      )}
      {agreed && <JustKept locale={locale} url={url} by={agreed} about={t("求职信", "The cover letter")} />}
      <p className="mt-2 text-slate-500">Dear Hiring Team,</p>
      <textarea value={text} readOnly={busy} onChange={(e) => { setText(e.target.value); setAfter(null); }} maxLength={MAX_COVER} rows={12} aria-label={t("求职信正文", "The letter's text")} aria-invalid={!!problem}
        className={`mt-1 w-full rounded-md border p-2 ${problem ? "border-rose-600" : "border-slate-300"}`} />
      <p className="text-slate-500">Sincerely,<br />{name || t("（简历抬头里的英文姓名）", "(the name in your resume header)")}</p>
      <button type="button" disabled={busy || !typed} aria-busy={busy} onClick={() => void save()} className={`mt-2 ${btn.secondarySm} disabled:opacity-40`}>{busy ? t("正在保存并检查…", "Saving and checking…") : t("保存并检查", "Save and check")}</button>
      <div role="status" data-cover-says={busy ? "" : after ?? ""}>
        {!busy && after === "failed" && <p className="mt-2 text-rose-700">{t("没能保存，你写的还在这里，请再点一次。还是不行，先复制下来再刷新页面。", "It was not saved. What you wrote is still here: please press again. If it keeps failing, copy your text, then refresh the page.")}</p>}
        {!busy && after === "saved" && !problem && <p className="mt-2 text-emerald-800">{t("已保存，检查通过。", "Saved and checked.")}</p>}
      </div>
    </section>
  );
}
