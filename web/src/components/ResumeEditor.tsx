"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { foreignIn } from "@/lib/resume-text.mjs";
import type { Resume } from "@/lib/types";
import { bulletRows, WRONG_FIRST, type agreedLines, type Marked } from "./bullets";
import { JustKept, StillRight } from "./StillRight";
import { useTyped } from "./still-right-store";
import { nowLine, onlyToLook, quoteOf, reasonWord, whereWord } from "./stage-text";
import { btn } from "./ui";

// Change the wording of a tailored resume by hand. Saving runs the same check as for the AI's resume
// (api/cards/[id]/resume): what the facts do not back is listed on the page, marked on its line here, and the PDF waits
// until it is fixed. The page is drawn again after every save, so what it says above is always about what was saved.
// written: when the resume was written; another time is another resume. agreed: lines called still right (bullets.ts agreedLines).
type Row = ReturnType<typeof bulletRows>[number];
const differ = (a: Row, b: Row) => a.heading !== b.heading || a.text !== b.text;
/** The boxes once what is on file was read again: words typed and not saved stay on their line, also when another line changed. */
function keepTyped(rows: Row[], before: Row[], edits: Row[]): Row[] {
  const typed = edits.flatMap((e) => { const was = before.find((b) => b.key === e.key); return was && differ(e, was) ? [{ e, was }] : []; }), out = [...rows];
  for (const { e, was } of typed) {
    const same = rows.findIndex((r) => r.where === was.where && !differ(r, was)), i = same >= 0 ? same : rows.findIndex((r) => r.where === was.where && r.key === was.key);
    if (i >= 0) out[i] = { ...rows[i], heading: e.heading, text: e.text };
  }
  return out;
}

export function ResumeEditor({ locale, cardId, resume, written, problems, agreed }: { locale: Locale; cardId: number; resume: Resume; written: string; problems: Marked[]; agreed: ReturnType<typeof agreedLines> }) {
  const t = tFor(locale);
  const router = useRouter();
  const url = `/api/cards/${cardId}/confirm`;
  const rows = bulletRows(resume);   // what is kept: the marks and the hint on the language are about that, not about words still being typed
  const [edits, setEdits] = useState(rows);
  // a hint, never a refusal: the user may write what they like. An employer's own name may stand.
  const foreign = rows.map((e) => foreignIn(`${e.heading} ${e.text}`, [e.where]));
  const told = foreign.some((w) => w.length > 0) || problems.some((x) => x.at);
  const [open, setOpen] = useState(told);
  const [sending, setSending] = useState(false);
  const [drawing, draw] = useTransition();
  const busy = sending || drawing;   // until the page shows what was saved
  const [after, setAfter] = useState<"saved" | "failed" | null>(null);
  // another resume than the one the boxes were filled from: what was typed stays, unless it was just saved or all of it was written again
  const sig = JSON.stringify(rows), [from, setFrom] = useState({ sig, rows, written }), [saved, setSaved] = useState(false);
  const fresh = saved && !busy, other = from.sig !== sig || from.written !== written;
  const now = fresh || from.written !== written ? rows : other ? keepTyped(rows, from.rows, edits) : edits;
  if (fresh) setSaved(false);
  if (fresh || other) { setFrom({ sig, rows, written }); setEdits(now); if (other && told) setOpen(true); }
  useTyped(url, now.filter((e, i) => rows[i] && differ(e, rows[i])).map((e) => e.key).join("\n"));
  if (!rows.length) return null;

  async function save() {
    if (busy) return;
    setSending(true);
    setAfter(null);
    const r = await fetch(`/api/cards/${cardId}/resume`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ edits }) }).catch(() => null);
    setSending(false);
    setAfter(r?.ok ? "saved" : "failed");
    if (r?.ok) { setSaved(true); draw(() => router.refresh()); }
  }
  const change = (i: number, x: { heading?: string; text?: string }) => setEdits(now.map((e, k) => (k === i ? { ...e, ...x } : e)));
  const n = problems.length, firstWrong = now.find((e) => problems.some((x) => x.at === e.key))?.key;
  return (
    <details className="mt-4 rounded-lg border border-slate-200 p-3 text-sm" data-resume-editor open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer font-medium">{t("自己改措辞", "Edit the wording yourself")}</summary>
      <p className="mt-1 text-slate-600">{t("保存后会按你的事实重新检查一遍，和 AI 写的一样。", "Saving checks it against your facts again, the same as the AI's version.")}</p>
      <div className="mt-2 space-y-3">
        {now.map((e, i) => {
          const wrong = problems.filter((x) => x.at === e.key), says = [wrong.length && `wrong-${i}`, foreign[i].length && `lang-${i}`].filter(Boolean).join(" ");
          const frame = wrong.length ? "border-rose-600" : "border-slate-300";
          return (
            <div key={e.key} id={e.key === firstWrong ? WRONG_FIRST : undefined} className="scroll-mt-20">
              <p className="text-xs text-slate-500">{e.where}</p>
              <input value={e.heading} readOnly={busy} onChange={(ev) => change(i, { heading: ev.target.value })} aria-label={t(`${e.where}：小标题`, `${e.where}: heading`)}
                className={`mt-0.5 w-full rounded border px-2 py-1 font-medium ${frame}`} maxLength={80} />
              <textarea value={e.text} readOnly={busy} onChange={(ev) => change(i, { text: ev.target.value })} aria-label={t(`${e.where}：内容`, `${e.where}: text`)} aria-invalid={wrong.length > 0}
                className={`mt-1 w-full rounded border px-2 py-1 ${frame}`} rows={2} maxLength={600} aria-describedby={says || undefined} />
              {wrong.length > 0 && <div id={`wrong-${i}`} data-wrong className="mt-1 text-xs text-rose-700">{wrong.map((x, k) => <p key={k}>{!x.confirm && t("这一句对不上：", "This line does not match: ")}{reasonWord(t, x.problem)}{x.now && <span data-fact-now className="block">{nowLine(t, x.now)}</span>}</p>)}</div>}
              {wrong.map((x) => x.confirm && <StillRight key={x.line} locale={locale} url={url} confirm={x.confirm} about={rows[i].text} />)}
              {agreed.map((x) => x.at === e.key && <JustKept key={x.by} locale={locale} url={url} by={x.by} about={x.text} />)}
              {foreign[i].length > 0 && (
                <p id={`lang-${i}`} data-language-hint className="mt-1 text-xs text-amber-800">
                  {/\p{Script=Han}/u.test(foreign[i].join(""))
                    ? t("这一行有中文，简历和申请表一般要用英文", "This line has Chinese in it. Resumes and application forms are usually in English.")
                    : t("这一行有不是英文的字，简历和申请表一般要用英文", "This line has words in it that are not English. Resumes and application forms are usually in English.")}
                </p>
              )}
            </div>
          );
        })}
      </div>
      <button type="button" disabled={busy} aria-busy={busy} onClick={() => void save()} className={`mt-3 ${btn.secondarySm}`}>{busy ? t("正在保存并检查…", "Saving and checking…") : t("保存并检查", "Save and check")}</button>
      <div role="status" data-editor-says={busy ? "" : after ?? ""}>
        {!busy && after === "failed" && <p className="mt-2 text-rose-700">{t("没能保存，你写的还在这里，请再点一次。还是不行，先复制下来再刷新页面。", "It was not saved. What you wrote is still here: please press again. If it keeps failing, copy your text, then refresh the page.")}</p>}
        {!busy && after === "saved" && (n === 0 ? <p className="mt-2 text-emerald-800">{t("已保存，检查通过。", "Saved and checked.")}</p> : (
          <div className="mt-2 text-rose-700">
            <p>{onlyToLook(problems) ? t(`已保存。还有 ${n} 处要核对，核对完 PDF 才能下载：`, `Saved. ${n === 1 ? "1 place is" : `${n} places are`} left to check before the PDF can be downloaded:`) : t(`已保存，但有 ${n} 处对不上你的事实，PDF 要等改好才能下载：`, `Saved, but ${n === 1 ? "1 place does" : `${n} places do`} not match your facts; the PDF waits until ${n === 1 ? "it is" : "they are"} fixed:`)}</p>
            <ul className="mt-1 list-disc space-y-1 pl-5">{problems.map((x, i) => <li key={i} className="break-words">{x.text ? quoteOf(t, x) : `${whereWord(t, x.where)}${t("：", ": ")}${x.where ? reasonWord(t, x.problem) : t(x.problem.zh, x.problem.en)}`}</li>)}</ul>
          </div>
        ))}
      </div>
    </details>
  );
}
