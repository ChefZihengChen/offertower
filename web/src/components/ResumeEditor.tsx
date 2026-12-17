"use client";
import { useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { foreignIn } from "@/lib/resume-text.mjs";
import type { Resume } from "@/lib/types";

// Change the wording of a tailored resume by hand. Saving runs the same check as for the AI's resume
// (api/cards/[id]/resume): what the facts do not back is listed on the page and the PDF waits until it is fixed.
export function ResumeEditor({ locale, cardId, resume }: { locale: Locale; cardId: number; resume: Resume }) {
  const t = tFor(locale);
  const rows = (["experience", "projects"] as const).flatMap((group) => resume[group].flatMap((g, gi) =>
    g.bullets.map((b, bi) => ({ group, g: gi, b: bi, where: "org" in g ? g.org : g.name, heading: b.heading, text: b.text }))));
  const [edits, setEdits] = useState(rows);
  const [saved, setSaved] = useState(rows);   // what is kept: the hint on the language is about that, not about words still being typed
  // a hint, never a refusal: the user may write what they like. An employer's own name may stand.
  const foreign = saved.map((e) => foreignIn(`${e.heading} ${e.text}`, [e.where]));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  if (!rows.length) return null;
  async function save() {
    setBusy(true);
    setMsg("");
    const r = await fetch(`/api/cards/${cardId}/resume`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ edits }) }).catch(() => null);
    const b = r ? await r.json().catch(() => null) : null;
    setBusy(false);
    if (!r?.ok) return setMsg(t("没能保存，请刷新再试。", "Could not save. Refresh and try again."));
    setSaved(edits);
    if (b?.issues?.length) setMsg(t(`已保存，但有 ${b.issues.length} 处对不上你的事实，PDF 要等改好才能下载。刷新页面看是哪里。`, `Saved, but ${b.issues.length} place(s) do not match your facts; the PDF waits until they are fixed. Refresh to see where.`));
    else { setMsg(t("已保存，检查通过。", "Saved and checked.")); window.location.reload(); }
  }
  return (
    <details className="mt-4 rounded-lg border border-slate-200 p-3 text-sm" data-resume-editor open={foreign.some((w) => w.length > 0) || undefined}>
      <summary className="cursor-pointer font-medium">{t("自己改措辞", "Edit the wording yourself")}</summary>
      <p className="mt-1 text-slate-600">{t("保存后会按你的事实重新检查一遍，和 AI 写的一样。", "Saving checks it against your facts again, the same as the AI's version.")}</p>
      <div className="mt-2 space-y-3">
        {edits.map((e, i) => (
          <div key={`${e.group}-${e.g}-${e.b}`}>
            <p className="text-xs text-slate-500">{e.where}</p>
            <input value={e.heading} onChange={(ev) => setEdits(edits.map((x, k) => (k === i ? { ...x, heading: ev.target.value } : x)))}
              className="mt-0.5 w-full rounded border border-slate-300 px-2 py-1 font-medium" maxLength={80} />
            <textarea value={e.text} onChange={(ev) => setEdits(edits.map((x, k) => (k === i ? { ...x, text: ev.target.value } : x)))}
              className="mt-1 w-full rounded border border-slate-300 px-2 py-1" rows={2} maxLength={600} aria-describedby={foreign[i].length ? `lang-${i}` : undefined} />
            {foreign[i].length > 0 && (
              <p id={`lang-${i}`} data-language-hint className="mt-1 text-xs text-amber-800">
                {/\p{Script=Han}/u.test(foreign[i].join(""))
                  ? t("这一行有中文，简历和申请表一般要用英文", "This line has Chinese in it. Resumes and application forms are usually in English.")
                  : t("这一行有不是英文的字，简历和申请表一般要用英文", "This line has words in it that are not English. Resumes and application forms are usually in English.")}
              </p>
            )}
          </div>
        ))}
      </div>
      <button type="button" disabled={busy} onClick={save} className="mt-3 rounded-md bg-slate-900 px-3 py-1.5 text-white disabled:opacity-50">{busy ? "…" : t("保存并检查", "Save and check")}</button>
      {msg && <p className="mt-2">{msg}</p>}
    </details>
  );
}
