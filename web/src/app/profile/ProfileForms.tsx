"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Basics, HeaderForm, type Asked } from "@/app/onboarding/Onboarding";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText, send } from "@/lib/labels";
import { MAX_FACTS } from "@/lib/required";
import type { Fact, ResumeHeader } from "@/lib/types";

// Every save on this page goes through send(): a request that fails says so in one sentence next to the form, the
// form keeps what was typed, and its button is the retry. "Saved" is shown only after the server said so.

export function Conditions({ locale, profile }: { locale: Locale; profile: Asked }) {
  const router = useRouter();
  const [saved, setSaved] = useState(false);
  return (
    <div className="rounded-lg border border-slate-200 p-4">
      <Basics locale={locale} p={profile} compact onSaved={() => { setSaved(true); router.refresh(); window.setTimeout(() => setSaved(false), 4000); }} />
      {saved && <p role="status" className="mt-2 text-sm text-emerald-700">{tFor(locale)("已保存，岗位库马上按新条件排。", "Saved. The job library uses them at once.")}</p>}
    </div>
  );
}

export function Header({ locale, header, email }: { locale: Locale; header: ResumeHeader; email?: string }) {
  const router = useRouter();
  const [saved, setSaved] = useState(false);
  return (
    <div>
      <HeaderForm locale={locale} header={header} email={email} compact onSaved={() => { setSaved(true); router.refresh(); window.setTimeout(() => setSaved(false), 4000); }} />
      {saved && <p role="status" className="mt-2 text-sm text-emerald-700">{tFor(locale)("已保存。之后下载的简历用新的抬头。", "Saved. Resumes you download from now on use it.")}</p>}
    </div>
  );
}

const KINDS = ["education", "experience", "accomplishment", "project", "skill", "award", "language", "other"] as const;
const KIND_LABEL: Record<string, { zh: string; en: string }> = {
  education: { zh: "教育", en: "Education" }, experience: { zh: "经历", en: "Experience" }, accomplishment: { zh: "成果", en: "Accomplishment" },
  project: { zh: "项目", en: "Project" }, skill: { zh: "技能", en: "Skills" }, award: { zh: "奖项", en: "Award" },
  language: { zh: "语言", en: "Languages" }, other: { zh: "其他", en: "Other" },
};

type Draft = { id?: number; kind: string; org: string; role: string; start: string; end: string; statement: string };
/** The dates on file: another fact about the same position may have the ones that count (lib/types.ts dates_told). */
const datesOf = (f: Fact) => f.content.dates_told ?? { start: f.content.start, end: f.content.end };
const draftOf = (f?: Fact): Draft => ({
  id: f?.id, kind: f?.kind ?? "accomplishment", org: f?.content.org ?? "", role: f?.content.role ?? "",
  start: (f && datesOf(f).start) ?? "", end: (f && datesOf(f).end) ?? "", statement: f?.content.statement ?? "",
});
const range = (c: { start?: string | null; end?: string | null }) => [c.start, c.end].filter(Boolean).join(" – ");

/** oldDates: the facts whose own sentence still has a date the user has put right since (lib/resume.ts oldDateIn). */
export function Facts({ locale, facts, oldDates }: { locale: Locale; facts: Fact[]; oldDates: number[] }) {
  const t = tFor(locale);
  const router = useRouter();
  const [editing, setEditing] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ id: number | null; text: string } | null>(null); // which fact (null: the new one) and why
  const groups = KINDS.map((k) => [k, facts.filter((f) => f.kind === k)] as const).filter(([, fs]) => fs.length);
  const full = facts.length >= MAX_FACTS;
  async function save(d: Draft) {
    setBusy(true);
    setErr(null);
    const r = await send("/api/facts", d);
    setBusy(false);
    if (!r.ok) return setErr({ id: d.id ?? null, text: errorText(locale, r.code) }); // the form stays open with what was typed
    setEditing(null);
    router.refresh();
  }
  async function remove(id: number) {
    if (!window.confirm(t("删除这条事实？删除后不能恢复。", "Delete this fact? This cannot be undone."))) return;
    setBusy(true);
    setErr(null);
    const r = await send("/api/facts", { id, delete: true });
    setBusy(false);
    if (!r.ok) return setErr({ id, text: errorText(locale, r.code) });
    router.refresh();
  }
  const failed = (id: number | null) => err && err.id === id
    ? <p role="alert" className="mt-2 rounded-md bg-rose-50 p-2 text-sm text-rose-800">{err.text}</p> : null;
  return (
    <div className="space-y-4">
      {groups.map(([k, fs]) => (
        <div key={k}>
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">{KIND_LABEL[k][locale]}</p>
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {fs.map((f) => editing?.id === f.id ? (
              <li key={f.id} className="p-3"><FactForm locale={locale} d={editing} busy={busy} onSave={save} onCancel={() => { setEditing(null); setErr(null); }} />{failed(f.id)}</li>
            ) : (
              <li key={f.id} className="group px-3 py-2 text-sm">
                <div className="flex flex-wrap gap-x-3 gap-y-1 sm:flex-nowrap">
                  <span className="w-8 shrink-0 text-xs text-slate-500">#{f.id}</span>
                  <div className="min-w-0 flex-1">
                    <p>{f.content.statement}</p>
                    {(f.content.org || datesOf(f).start) && <p className="text-xs text-slate-500">{[f.content.org, f.content.role, range(datesOf(f))].filter(Boolean).join(" · ")}</p>}
                    {f.content.dates_told && (
                      <p data-dates-told className="text-xs text-amber-800">{t(`日期和你最后改的 #${f.content.dates_told.by} 不一样，简历按 #${f.content.dates_told.by} 的写：${range(f.content)}。`,
                        `These dates differ from #${f.content.dates_told.by}, which you changed last. Resumes use the ones in #${f.content.dates_told.by}: ${range(f.content)}.`)}</p>
                    )}
                    {oldDates.includes(f.id) && <p data-old-date className="text-xs text-amber-800">{t("这句话里还写着改之前的日期，简历不会用它。点「改」把这句也改一下。", "This sentence still has the earlier date; resumes do not use it. Press Edit to change it here too.")}</p>}
                    {f.content.quote && !f.content.quote_before && f.content.quote !== f.content.statement && (
                      <details className="text-xs text-slate-500"><summary className="cursor-pointer">{t("原文出处", "Source")}</summary><p className="mt-1 whitespace-pre-wrap rounded bg-slate-50 p-2">{f.content.quote}</p></details>
                    )}
                    {f.content.quote_before && f.content.quote_before !== f.content.statement && (
                      <details data-quote-before className="text-xs text-slate-500"><summary className="cursor-pointer">{t("原文出处（这是改之前的原文）", "Source (the text before you changed it)")}</summary><p className="mt-1 whitespace-pre-wrap rounded bg-slate-50 p-2">{f.content.quote_before}</p></details>
                    )}
                  </div>
                  {f.confirmed && <span className="shrink-0 text-xs text-emerald-700">{t("已确认", "Confirmed")}</span>}
                  <button disabled={busy} onClick={() => { setEditing(draftOf(f)); setErr(null); }} className="shrink-0 text-xs text-slate-500 underline disabled:opacity-40">{t("改", "Edit")}</button>
                  <button disabled={busy} onClick={() => remove(f.id)} className="shrink-0 text-xs text-rose-600 underline disabled:opacity-40">{t("删", "Delete")}</button>
                </div>
                {failed(f.id)}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {editing && !editing.id ? (
        <div className="rounded-lg border border-slate-200 p-3"><FactForm locale={locale} d={editing} busy={busy} onSave={save} onCancel={() => { setEditing(null); setErr(null); }} />{failed(null)}</div>
      ) : full ? (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{errorText(locale, "facts_full")}</p>
      ) : (
        <button onClick={() => { setEditing(draftOf()); setErr(null); }} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm">{t("＋ 加一条事实", "+ Add a fact")}</button>
      )}
    </div>
  );
}

function FactForm({ locale, d: d0, busy, onSave, onCancel }: { locale: Locale; d: Draft; busy: boolean; onSave: (d: Draft) => void; onCancel: () => void }) {
  const t = tFor(locale);
  const [d, setD] = useState(d0);
  const input = "rounded-md border border-slate-300 px-2 py-1.5 text-sm";
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); onSave(d); }}>
      <div className="grid gap-2 sm:grid-cols-5">
        <select value={d.kind} onChange={(e) => setD({ ...d, kind: e.target.value })} className={input}>
          {KINDS.map((k) => <option key={k} value={k}>{KIND_LABEL[k][locale]}</option>)}
        </select>
        <input placeholder={t("公司 / 学校 / 项目", "Organization")} value={d.org} onChange={(e) => setD({ ...d, org: e.target.value })} className={input} />
        <input placeholder={t("职位 / 学位 / 名称", "Title")} value={d.role} onChange={(e) => setD({ ...d, role: e.target.value })} className={input} />
        <input placeholder={t("开始 YYYY-MM", "Start YYYY-MM")} value={d.start} onChange={(e) => setD({ ...d, start: e.target.value })} className={input} />
        <input placeholder={t("结束 YYYY-MM / present", "End YYYY-MM / present")} value={d.end} onChange={(e) => setD({ ...d, end: e.target.value })} className={input} />
      </div>
      <textarea value={d.statement} onChange={(e) => setD({ ...d, statement: e.target.value })} rows={2} required
        placeholder={t("一句话写清这件事：做了什么、用什么、结果如何（数字照实写）", "One sentence: what you did, with what, and what came of it (real numbers only)")}
        className="w-full rounded-md border border-slate-300 p-2 text-sm" />
      <div className="flex gap-2">
        <button disabled={busy} className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-40">{busy ? t("正在保存…", "Saving…") : t("保存", "Save")}</button>
        <button type="button" disabled={busy} onClick={onCancel} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-40">{t("取消", "Cancel")}</button>
      </div>
    </form>
  );
}
