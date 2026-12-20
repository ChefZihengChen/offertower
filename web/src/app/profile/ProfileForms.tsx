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

// The order of the list and of the dropdown. "论文发表" sits after "成果" and before "奖项" (docs/specs/写法要求_设计.md 5.1); the kinds the
// user named themselves come after these, then "其他".
const KINDS = ["education", "experience", "accomplishment", "publication", "project", "skill", "award", "language", "other"] as const;
const KIND_LABEL: Record<string, { zh: string; en: string }> = {
  education: { zh: "教育", en: "Education" }, experience: { zh: "经历", en: "Experience" }, accomplishment: { zh: "成果", en: "Accomplishment" },
  publication: { zh: "论文发表", en: "Publications" },
  project: { zh: "项目", en: "Project" }, skill: { zh: "技能", en: "Skills" }, award: { zh: "奖项", en: "Award" },
  language: { zh: "语言", en: "Languages" }, other: { zh: "其他", en: "Other" },
};
const MAX_CATEGORY = 20;   // as lib/fact-kinds.ts
const NAME_OWN = "__name";   // the dropdown's "自己起一个名字…"
const OWN = "own:";          // the dropdown's value for a name the user gave before

/** category: the user's own name for the kind (kind "other"), kept when the fact is changed (without it the name would be dropped).
 *  naming: "自己起一个名字…" is chosen and `category` is what is being typed. */
type Draft = { id?: number; kind: string; org: string; role: string; start: string; end: string; statement: string; category: string; naming: boolean };
/** The dates on file: another fact about the same position may have the ones that count (lib/types.ts dates_told). */
const datesOf = (f: Fact) => f.content.dates_told ?? { start: f.content.start, end: f.content.end };
const ownOf = (f: Fact) => (f.kind === "other" && f.content.category ? f.content.category : null);
const draftOf = (f?: Fact): Draft => ({
  id: f?.id, kind: !f ? "accomplishment" : (KINDS as readonly string[]).includes(f.kind) ? f.kind : "other", org: f?.content.org ?? "", role: f?.content.role ?? "",
  start: (f && datesOf(f).start) ?? "", end: (f && datesOf(f).end) ?? "", statement: f?.content.statement ?? "",
  category: (f && ownOf(f)) ?? "", naming: false,
});
const range = (c: { start?: string | null; end?: string | null }) => [c.start, c.end].filter(Boolean).join(" – ");
/** The user's own names, the first used first (as /api/facts/categories gives them). */
const ownNames = (facts: Fact[]) => [...new Set([...facts].sort((a, b) => a.id - b.id).map(ownOf).filter((c): c is string => !!c))];

/** oldDates: the facts whose own sentence still has a date the user has put right since (lib/resume.ts oldDateIn). */
export function Facts({ locale, facts, oldDates }: { locale: Locale; facts: Fact[]; oldDates: number[] }) {
  const t = tFor(locale);
  const router = useRouter();
  const [editing, setEditing] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ id: number | null; text: string } | null>(null); // which fact (null: the new one) and why
  // the fixed kinds, then the user's own (first named first), then "其他" (and a kind this page does not know, so nothing is hidden)
  const own = ownNames(facts);
  const known = (k: string) => (KINDS as readonly string[]).includes(k);
  const groups: { key: string; label: string; own: boolean; facts: Fact[] }[] = [
    ...KINDS.filter((k) => k !== "other").map((k) => ({ key: k, label: KIND_LABEL[k][locale], own: false, facts: facts.filter((f) => f.kind === k) })),
    ...own.map((c) => ({ key: `${OWN}${c}`, label: c, own: true, facts: facts.filter((f) => ownOf(f) === c) })),
    { key: "other", label: KIND_LABEL.other[locale], own: false, facts: facts.filter((f) => !known(f.kind) || (f.kind === "other" && !ownOf(f))) },
  ].filter((g) => g.facts.length);
  const full = facts.length >= MAX_FACTS;
  async function save(d: Draft) {
    // a name of their own: not empty, at most 20 characters (the server says the same; this says it before anything is sent)
    if (d.naming) {
      const name = d.category.trim();
      if (!name) return setErr({ id: d.id ?? null, text: t("写一个类别名称，或者选一个已有的类别。", "Name the category, or pick one that exists.") });
      if (Array.from(name).length > MAX_CATEGORY) return setErr({ id: d.id ?? null, text: t(`类别名称最多 ${MAX_CATEGORY} 个字。`, `A category name is at most ${MAX_CATEGORY} characters.`) });
    }
    setBusy(true);
    setErr(null);
    const { naming, ...body } = d;
    // the name goes with every change of a fact that has one: a change without it would drop the name (lib/facts-change.ts)
    const r = await send("/api/facts", { ...body, kind: naming ? "other" : body.kind, category: naming || body.kind === "other" ? body.category.trim() : "" });
    setBusy(false);
    if (!r.ok) return setErr({ id: d.id ?? null, text: r.code === "category_too_long" ? t(`类别名称最多 ${MAX_CATEGORY} 个字。`, `A category name is at most ${MAX_CATEGORY} characters.`) : errorText(locale, r.code) }); // the form stays open with what was typed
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
      {groups.map(({ key, label, own: mine, facts: fs }) => (
        <div key={key} data-fact-group={key}>
          <p className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">{label}{mine && <span className="ml-1 font-normal normal-case tracking-normal">{t("（你起的）", "(yours)")}</span>}</p>
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
            {fs.map((f) => editing?.id === f.id ? (
              <li key={f.id} className="p-3"><FactForm locale={locale} d={editing} own={own} busy={busy} onSave={save} onCancel={() => { setEditing(null); setErr(null); }} />{failed(f.id)}</li>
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
        <div className="rounded-lg border border-slate-200 p-3"><FactForm locale={locale} d={editing} own={own} busy={busy} onSave={save} onCancel={() => { setEditing(null); setErr(null); }} />{failed(null)}</div>
      ) : full ? (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{errorText(locale, "facts_full")}</p>
      ) : (
        <button onClick={() => { setEditing(draftOf()); setErr(null); }} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm">{t("＋ 加一条事实", "+ Add a fact")}</button>
      )}
    </div>
  );
}

/** own: the names the user gave kinds before, for the dropdown. */
function FactForm({ locale, d: d0, own, busy, onSave, onCancel }: { locale: Locale; d: Draft; own: string[]; busy: boolean; onSave: (d: Draft) => void; onCancel: () => void }) {
  const t = tFor(locale);
  const [d, setD] = useState(d0);
  const input = "rounded-md border border-slate-300 px-2 py-1.5 text-sm";
  const labelBox = "flex min-w-0 flex-col gap-0.5";
  const labelText = "text-xs text-slate-600";
  const paper = !d.naming && d.kind === "publication";
  // the dropdown's value: a fixed kind, a name of their own ("own:证书"), or "自己起一个名字…"
  const picked = d.naming ? NAME_OWN : d.kind === "other" && d.category ? `${OWN}${d.category}` : d.kind;
  const pick = (v: string) => setD(v === NAME_OWN ? { ...d, kind: "other", category: "", naming: true }
    : v.startsWith(OWN) ? { ...d, kind: "other", category: v.slice(OWN.length), naming: false }
    : { ...d, kind: v, category: "", naming: false });
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); onSave(d); }}>
      <div className={`grid gap-2 ${paper ? "sm:grid-cols-4" : "sm:grid-cols-5"}`}>
        {/* each box has its words above it, so they stay when the box is filled (a placeholder is gone once there is a value) */}
        <label className={labelBox}>
          <span className={labelText}>{t("类别", "Category")}</span>
          <select value={picked} onChange={(e) => pick(e.target.value)} className={input}>
            {KINDS.filter((k) => k !== "other").map((k) => <option key={k} value={k}>{KIND_LABEL[k][locale]}</option>)}
            {own.length > 0 && (
              <optgroup label={t("你起的类别", "Your own")}>
                {own.map((c) => <option key={c} value={`${OWN}${c}`}>{c}</option>)}
              </optgroup>
            )}
            <option value="other">{KIND_LABEL.other[locale]}</option>
            <option value={NAME_OWN}>{t("自己起一个名字…", "Name your own…")}</option>
          </select>
        </label>
        <label className={labelBox}>
          <span className={labelText}>{paper ? t("期刊或会议", "Journal or conference") : t("公司 / 学校 / 项目", "Organization")}</span>
          <input placeholder={paper ? t("期刊或会议", "Journal or conference") : t("公司 / 学校 / 项目", "Organization")} value={d.org} onChange={(e) => setD({ ...d, org: e.target.value })} className={input} />
        </label>
        <label className={labelBox}>
          <span className={labelText}>{paper ? t("论文题目", "Paper title") : t("职位 / 学位 / 名称", "Title")}</span>
          <input placeholder={paper ? t("论文题目", "Paper title") : t("职位 / 学位 / 名称", "Title")} value={d.role} onChange={(e) => setD({ ...d, role: e.target.value })} className={input} />
        </label>
        <label className={labelBox}>
          <span className={labelText}>{paper ? t("发表时间", "Published") : t("开始", "Start")}</span>
          <input placeholder={paper ? t("YYYY-MM", "YYYY-MM") : t("YYYY-MM", "YYYY-MM")} value={d.start} onChange={(e) => setD({ ...d, start: e.target.value })} className={input} />
        </label>
        {/* a paper has one date: no end (what is on file stays as it was) */}
        {!paper && (
          <label className={labelBox}>
            <span className={labelText}>{t("结束", "End")}</span>
            <input placeholder={t("YYYY-MM / present", "YYYY-MM / present")} value={d.end} onChange={(e) => setD({ ...d, end: e.target.value })} className={input} />
          </label>
        )}
      </div>
      {d.naming && (
        <div data-category-name className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
          <label className="flex flex-col gap-1 text-sm text-slate-700 sm:flex-row sm:items-center sm:gap-2">
            <span className="shrink-0">{t("类别名称", "Category name")}</span>
            {/* autoFocus: "自己起一个名字…" was chosen just now from the dropdown beside it, the name is what comes next */}
            <input autoFocus value={d.category} onChange={(e) => setD({ ...d, category: e.target.value })} placeholder={t("例如 证书、志愿者", "e.g. Certificates, Volunteering")}
              className={`${input} sm:w-56`} />
          </label>
          <span className="text-xs text-slate-500">{t("这个名字只用来在档案里分组。简历上放在哪一栏，写简历时按内容定。", "This name only groups facts on your profile. Where it goes on a resume is decided by what it says.")}</span>
        </div>
      )}
      <label className={labelBox}>
        {/* the words stay above the box once it is filled, like the boxes over it */}
        <span className={labelText}>{t("事实（一句话）", "The fact (one sentence)")}</span>
        <textarea value={d.statement} onChange={(e) => setD({ ...d, statement: e.target.value })} rows={2} required
          placeholder={paper ? t("一句话：论文讲什么、你在作者里排第几、你做了哪部分（照实写）", "One sentence: what the paper is about, where you are in the author list, what you did (as it is)")
            : t("一句话写清这件事：做了什么、用什么、结果如何（数字照实写）", "One sentence: what you did, with what, and what came of it (real numbers only)")}
          className="w-full rounded-md border border-slate-300 p-2 text-sm" />
      </label>
      <div className="flex gap-2">
        <button disabled={busy} className="rounded-md bg-slate-900 px-3 py-1.5 text-sm text-white disabled:opacity-40">{busy ? t("正在保存…", "Saving…") : t("保存", "Save")}</button>
        <button type="button" disabled={busy} onClick={onCancel} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm disabled:opacity-40">{t("取消", "Cancel")}</button>
      </div>
    </form>
  );
}
