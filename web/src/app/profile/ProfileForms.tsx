"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Basics, HeaderForm, type Asked } from "@/app/onboarding/Onboarding";
import { btn, tag } from "@/components/ui";
import { arrange, isPart, isPlace, orgKey, sameStudies, yearOnly, type StudyField } from "@/lib/fact-groups";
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

// The kinds in the dropdown of the form. On the page they stand in five fixed groups (GROUPS); what was done somewhere stands under the
// job, project or school it was done at and has no group of its own (lib/fact-groups.ts).
const KINDS = ["education", "experience", "accomplishment", "project", "skill", "language", "award", "publication", "other"] as const;
const KIND_LABEL: Record<string, { zh: string; en: string }> = {
  education: { zh: "教育", en: "Education" }, experience: { zh: "工作（含实习）", en: "Work (incl. internships)" }, accomplishment: { zh: "成果", en: "Accomplishment" },
  publication: { zh: "论文发表", en: "Publications" },
  project: { zh: "项目", en: "Projects" }, skill: { zh: "技能", en: "Skills" }, award: { zh: "获奖", en: "Awards" },
  language: { zh: "语言", en: "Languages" }, other: { zh: "其他", en: "Other" },
};
const GROUPS: { key: string; kinds: string[]; add: { zh: string; en: string } }[] = [
  { key: "education", kinds: ["education"], add: { zh: "＋ 加一段学历", en: "+ Add a degree" } },
  { key: "experience", kinds: ["experience"], add: { zh: "＋ 加一段工作", en: "+ Add a job" } },
  { key: "project", kinds: ["project"], add: { zh: "＋ 加一个项目", en: "+ Add a project" } },
  { key: "skill", kinds: ["skill", "language"], add: { zh: "＋ 加一条技能", en: "+ Add a skill" } },
  { key: "award", kinds: ["award"], add: { zh: "＋ 加一个奖", en: "+ Add an award" } },
];
const MAX_CATEGORY = 20;   // as lib/fact-kinds.ts
const NAME_OWN = "__name";   // the dropdown's "自己起一个名字…"
const OWN = "own:";          // the dropdown's value for a name the user gave before

/** category: the user's own name for the kind (kind "other"), kept when the fact is changed (without it the name would be dropped).
 *  naming: "自己起一个名字…" is chosen and `category` is what is being typed. under: the fact it stands under, when the user says so.
 *  slot: where on the page the form of a new fact stands. focus: the date box the user came to fill in. */
type Draft = { id?: number; kind: string; org: string; role: string; start: string; end: string; statement: string; category: string; naming: boolean;
  under: number | null; slot?: string; focus?: "start" | "end" };
/** The dates on file: another fact about the same position may have the ones that count (lib/types.ts dates_told). */
const datesOf = (f: Fact) => f.content.dates_told ?? { start: f.content.start, end: f.content.end };
const ownOf = (f: Fact) => (f.kind === "other" && f.content.category ? f.content.category : null);
const draftOf = (f?: Fact, more: Partial<Draft> = {}): Draft => ({
  id: f?.id, kind: !f ? "accomplishment" : (KINDS as readonly string[]).includes(f.kind) ? f.kind : "other", org: f?.content.org ?? "", role: f?.content.role ?? "",
  start: (f && datesOf(f).start) ?? "", end: (f && datesOf(f).end) ?? "", statement: f?.content.statement ?? "",
  category: (f && ownOf(f)) ?? "", naming: false, under: f?.content.under ?? null, slot: f ? undefined : "new", ...more,
});
const range = (c: { start?: string | null; end?: string | null }) => [c.start, c.end].filter(Boolean).join(" – ");
const nameOf = (f: Fact) => [f.content.org ?? f.section, f.content.role].filter(Boolean).join(" · ") || f.content.statement;
/** The user's own names, the first used first (as /api/facts/categories gives them). */
const ownNames = (facts: Fact[]) => [...new Set([...facts].sort((a, b) => a.id - b.id).map(ownOf).filter((c): c is string => !!c))];

type Merge = { a: number; b: number; differ: Partial<Record<StudyField, [string, string]>>; pick: Partial<Record<StudyField, number>> };
/** A change that touches what stands under the fact too: asked before it is made. */
type Ask = { of: number; kind: "delete" } | { of: number; kind: "rename"; draft: Draft };

/** oldDates: the facts whose own sentence still has a date the user has put right since (lib/resume.ts oldDateIn).
 *  lacking: by fact, the dates of a degree that are missing or give no month (lib/resume.ts datesLacking). */
export function Facts({ locale, facts, oldDates, lacking }: { locale: Locale; facts: Fact[]; oldDates: number[]; lacking: Record<number, ("start" | "end")[]> }) {
  const t = tFor(locale);
  const router = useRouter();
  const [editing, setEditing] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<{ id: number | null; text: string } | null>(null); // which fact (null: the new one) and why
  const [merge, setMerge] = useState<Merge | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  // the fixed groups, then papers, the user's own kinds (first named first), then "其他" (and a kind this page does not know, so nothing is hidden)
  const own = ownNames(facts), known = (k: string) => (KINDS as readonly string[]).includes(k);
  const { under, loose } = arrange(facts), pairs = sameStudies(facts), places = facts.filter(isPlace);
  const groups: { key: string; label: string; own: boolean; add?: string; facts: Fact[] }[] = [
    ...GROUPS.map((g) => ({ key: g.key, label: KIND_LABEL[g.key][locale], own: false, add: g.add[locale], facts: g.kinds.flatMap((k) => facts.filter((f) => f.kind === k && !isPart(f))) })),
    ...[{ key: "publication", label: KIND_LABEL.publication[locale], own: false, facts: facts.filter((f) => f.kind === "publication") },
      ...own.map((c) => ({ key: `${OWN}${c}`, label: c, own: true, facts: facts.filter((f) => ownOf(f) === c) })),
      { key: "other", label: KIND_LABEL.other[locale], own: false, facts: facts.filter((f) => !known(f.kind) || (f.kind === "other" && !ownOf(f))) }].filter((g) => g.facts.length),
  ];
  const full = facts.length >= MAX_FACTS;
  const open = (d: Draft) => { setEditing(d); setErr(null); setAsk(null); };
  const close = () => { setEditing(null); setErr(null); setAsk(null); };

  // A date to fill in: the form of that fact opens with the keyboard at the end of the box, so "-09" can be typed behind a year.
  const [jump, setJump] = useState<{ box: "start" | "end" } | null>(null);
  const openDate = (f: Fact, box: "start" | "end") => { open(draftOf(f, { focus: box })); setJump({ box }); };
  // after the page's own focusing (components/Sections.tsx show): the box has the keyboard last
  useEffect(() => {
    if (!jump) return;
    const later = window.setTimeout(() => {
      const el = document.querySelector<HTMLInputElement>(`[data-date-box="${jump.box}"]`);
      if (!el) return;
      const section = el.closest("details");
      if (section) section.open = true;
      el.focus({ preventScroll: true });
      el.setSelectionRange(el.value.length, el.value.length);
      el.scrollIntoView({ block: "center" });
    }, 80);
    return () => window.clearTimeout(later);
  }, [jump]);
  // /profile#dates-12: from a resume that lacks the month (app/profile/DateGaps.tsx), also from further down this page
  const now = useRef({ facts, lacking, openDate });
  useEffect(() => { now.current = { facts, lacking, openDate }; });
  useEffect(() => {
    const go = (hash: string) => {
      const m = /^#dates-(\d+)$/.exec(hash), f = m && now.current.facts.find((x) => x.id === Number(m[1]));
      if (f) now.current.openDate(f, now.current.lacking[f.id]?.[0] ?? "start");
    };
    const here = () => go(location.hash);
    // pressed a second time the address does not change and the browser says nothing, so the click is what counts
    const click = (e: MouseEvent) => {
      const a = e.target instanceof Element ? e.target.closest<HTMLAnchorElement>('a[href*="#dates-"]') : null;
      if (a && a.pathname === location.pathname && a.hash === location.hash) go(a.hash);
    };
    here();
    window.addEventListener("hashchange", here);
    document.addEventListener("click", click);
    return () => { window.removeEventListener("hashchange", here); document.removeEventListener("click", click); };
  }, []);

  /** One change; false when it was not made, and why is then said at the fact (`at`; null: the form of a new one). */
  async function post(at: number | null, body: Record<string, unknown>): Promise<boolean> {
    setBusy(true);
    setErr(null);
    const r = await send("/api/facts", body);
    setBusy(false);
    if (r.ok) { router.refresh(); return true; }
    if (r.code === "merge_conflict") {
      const d = r.data as { ids: [number, number]; differ: Merge["differ"] };
      setMerge({ a: d.ids[0], b: d.ids[1], differ: d.differ, pick: {} });
    } else setErr({ id: at, text: r.code === "category_too_long" ? t(`类别名称最多 ${MAX_CATEGORY} 个字。`, `A category name is at most ${MAX_CATEGORY} characters.`) : errorText(locale, r.code) });
    return false;   // the form stays open with what was typed
  }
  async function save(d: Draft, also?: number[]) {
    // a name of their own: not empty, at most 20 characters (the server says the same; this says it before anything is sent)
    if (d.naming) {
      const name = d.category.trim();
      if (!name) return setErr({ id: d.id ?? null, text: t("写一个类别名称，或者选一个已有的类别。", "Name the category, or pick one that exists.") });
      if (Array.from(name).length > MAX_CATEGORY) return setErr({ id: d.id ?? null, text: t(`类别名称最多 ${MAX_CATEGORY} 个字。`, `A category name is at most ${MAX_CATEGORY} characters.`) });
    }
    // another name of company, project or school: what stands under it has the old one
    const was = facts.find((f) => f.id === d.id), below = was ? under.get(was.id) ?? [] : [];
    if (was && below.length && !also && orgKey(was) !== orgKey({ ...was, section: null, content: { ...was.content, org: d.org } })) return setAsk({ of: was.id, kind: "rename", draft: d });
    const { naming, slot: _slot, focus: _focus, ...body } = d;
    void _slot; void _focus;
    // the name goes with every change of a fact that has one: a change without it would drop the name (lib/facts-change.ts)
    if (await post(d.id ?? null, { ...body, kind: naming ? "other" : body.kind, category: naming || body.kind === "other" ? body.category.trim() : "", ...(also?.length ? { also } : {}) })) close();
  }
  async function remove(id: number, also?: number[]) {
    const below = under.get(id) ?? [];
    if (below.length && !also) { setErr(null); return setAsk({ of: id, kind: "delete" }); }
    if (!below.length && !window.confirm(t("删除这条事实？删除后不能恢复。", "Delete this fact? This cannot be undone."))) return;
    if (await post(id, { id, delete: true, ...(also?.length ? { also } : {}) })) setAsk(null);
  }
  async function mergeNow(a: number, b: number, pick?: Merge["pick"]) {
    if (await post(a, { action: "merge", ids: [a, b], ...(pick ? { pick } : {}) })) setMerge(null);
  }

  const failed = (id: number | null) => err && err.id === id
    ? <p role="alert" className="mt-2 rounded-md bg-rose-50 p-2 text-sm text-rose-800">{err.text}</p> : null;
  const form = (d: Draft) => <FactForm key={d.id ?? d.slot} locale={locale} d={d} own={own} places={places} busy={busy} onSave={(x) => void save(x)} onCancel={close} />;
  // leading-5: 12px words on a 20px line, so they stand on the middle of the 14px line of the fact beside them
  const small = "shrink-0 text-xs leading-5 underline disabled:opacity-40";
  const amber = "mt-1 rounded-md bg-amber-50 px-2 py-1.5 text-xs text-amber-900";

  /** What the user is asked before a change that touches the facts under this one. */
  function question(f: Fact) {
    if (ask?.of !== f.id) return null;
    const below = under.get(f.id) ?? [], n = below.length, ids = below.map((x) => x.id), rename = ask.kind === "rename" ? ask.draft : null;
    return (
      <div data-ask={ask.kind} role="group" className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
        <p>{rename ? t(`下面 ${n} 条的公司（学校、项目）名也一起改吗？不改的话，它们就不在这一段下面了。`, `Change the name in the ${n} under it too? Otherwise they no longer stand under this one.`)
          : t(`下面还有 ${n} 条，一起删，还是留着？删除后不能恢复。`, `There ${n === 1 ? "is 1 fact" : `are ${n} facts`} under this one. Delete ${n === 1 ? "it" : "them"} too, or keep? Deleting cannot be undone.`)}</p>
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" disabled={busy} className={btn.primarySm} onClick={() => void (rename ? save(rename, ids) : remove(f.id, []))}>{rename ? t("一起改", "Change them too") : t("只删这一段，下面的留着", "Delete only this one")}</button>
          <button type="button" disabled={busy} className={btn.secondarySm} onClick={() => void (rename ? save(rename, []) : remove(f.id, ids))}>{rename ? t("只改这一条", "Only this one") : t("一起删", "Delete all")}</button>
          <button type="button" disabled={busy} className={btn.secondarySm} onClick={() => setAsk(null)}>{t("取消", "Cancel")}</button>
        </div>
      </div>
    );
  }

  /** A degree or a job without a date, or a degree with a year and no month: said where it is, with the way to fill it in and the way to leave it.
   *  Nothing is filled in for the user. */
  function dates(f: Fact) {
    const miss = lacking[f.id] ?? [];
    if (!miss.length) return null;
    const years = miss.filter((k) => yearOnly(f.content[k])), onlyYears = years.length === miss.length;
    const year = (k: "start" | "end") => yearOnly(f.content[k]);
    const said = f.kind === "experience" ? (miss.length === 2 ? t("没写时间，简历上这段没有时间。", "No dates: your resume will show none for this one.")
        : miss[0] === "start" ? t("没写从什么时候开始。", "No start date.") : t("没写到什么时候结束。还在做就写「至今」。", "No end date. If you are still there, write \"present\"."))
      : !years.length
      ? miss.length === 2 ? t("开始和毕业时间都没写，简历上这段没有时间。在读就写预计毕业的年月。", "No dates: your resume will show none for this one. If you are still studying, add the expected graduation month.")
        : miss[0] === "start" ? t("没写开始时间，简历上这段只会印毕业时间。", "No start date: your resume will show only the graduation date.")
        : t("没写毕业时间。在读就写预计毕业的年月。", "No graduation date. If you are still studying, add the expected month.")
      : !onlyYears ? <><b>{t("时间没写全", "Dates incomplete")}</b>{t("：开始和毕业都要写到月。", ": the start and the graduation both need a month.")}</>
      : miss.length === 2 ? <><b>{t("缺月份", "Months missing")}</b>{t("：开始和毕业都只写了年份，简历上也只会印年份。", ": both dates have only the year, so your resume shows only the years.")}</>
      : <><b>{t("缺月份", "Month missing")}</b>{miss[0] === "start"
        ? t(`：开始时间只写了 ${year("start")} 年，简历上也只会印年份。`, `: the start date has only the year (${year("start")}), so your resume shows only the year.`)
        : t(`：毕业时间只写了 ${year("end")} 年，简历上也只会印年份。在读就写预计毕业的年月。`, `: the graduation date has only the year (${year("end")}), so your resume shows only the year. If you are still studying, add the expected month.`)}</>;
    return (
      <p data-missing-dates={miss.join(",")} className={amber}>
        <span aria-hidden>! </span>{said}{" "}
        <button type="button" disabled={busy} onClick={() => openDate(f, miss[0])} className={btn.text}>{onlyYears ? t("补上月份", "Add the month") : t("补上", "Add it")}</button>{" "}
        <button type="button" disabled={busy} onClick={() => void post(f.id, { action: "no_dates", id: f.id, which: miss })} className={btn.text}>{onlyYears ? t("只写年份就行", "The year is enough") : t("就这样，不用写", "Leave it out")}</button>
      </p>
    );
  }

  /** Two facts that look like one degree: merge or keep; where both say something else, the user picks. */
  function twice(a: Fact, b: Fact) {
    const m = merge?.a === a.id && merge.b === b.id ? merge : null;
    const more = [b.content.role, range(datesOf(b))].filter(Boolean).join(" · ");
    const name: Record<StudyField, string> = { role: t("学位", "Degree"), start: t("开始时间", "Start"), end: t("毕业时间", "Graduation") };
    return (
      <li key={`twice-${b.id}`} data-same-study={`${a.id},${b.id}`} className="bg-amber-50 px-3 py-2 text-sm text-amber-950">
        <p>{t(`这两条像是同一段学历：#${a.id} 和 #${b.id}`, `These two look like the same degree: #${a.id} and #${b.id}`)}{more && t(`（#${b.id} 写的是：${more}）`, ` (#${b.id} says: ${more})`)}</p>
        {m && (
          <div className="mt-2 space-y-2">
            <p>{t("两条写的不一样，选对的那个：", "They say different things. Pick the right one:")}</p>
            {(Object.entries(m.differ) as [StudyField, [string, string]][]).map(([k, [x, y]]) => (
              <fieldset key={k} className="flex flex-wrap items-center gap-x-4 gap-y-1"><legend className="float-left mr-3 font-medium">{name[k]}</legend>
                {([[a.id, x], [b.id, y]] as const).map(([id, v]) => (
                  <label key={id} className="flex min-h-8 items-center gap-1.5"><input type="radio" name={`merge-${b.id}-${k}`} checked={m.pick[k] === id} onChange={() => setMerge({ ...m, pick: { ...m.pick, [k]: id } })} />{v}</label>
                ))}
              </fieldset>
            ))}
          </div>
        )}
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={btn.primarySm} disabled={busy || (!!m && Object.keys(m.differ).some((k) => !m.pick[k as StudyField]))} onClick={() => void mergeNow(a.id, b.id, m?.pick)}>{t("合并成一条", "Merge into one")}</button>
          <button type="button" className={btn.secondarySm} disabled={busy} onClick={() => void post(a.id, { action: "apart", ids: [a.id, b.id] })}>{t("不是同一段", "Not the same")}</button>
        </div>
      </li>
    );
  }

  /** Where something that stands nowhere belongs: the user says, nothing is guessed. */
  const placePick = (f: Fact, of: Fact[]) => of.length > 0 && (
    <select data-place={f.id} aria-label={t(`放到哪一段：${f.content.statement}`, `Move under: ${f.content.statement}`)} value="" disabled={busy}
      onChange={(e) => void post(f.id, { action: "place", id: f.id, under: Number(e.target.value) })} className="max-w-full rounded-md border border-slate-300 bg-white px-2 py-1 text-xs sm:max-w-56">
      <option value="">{t("放到哪一段", "Move under…")}</option>
      {of.map((p) => <option key={p.id} value={p.id}>{[nameOf(p), range(p.content)].filter(Boolean).join(" · ")}</option>)}
    </select>
  );

  /** One fact. part: it stands under another one, whose name need not be said again. */
  function row(f: Fact, part = false, extra: ReactNode = null) {
    if (editing?.id === f.id) return <div>{form(editing)}{question(f)}{failed(f.id)}</div>;
    const place = isPlace(f), d = datesOf(f), when = place && f.kind === "education" && !d.start && d.end ? `? – ${d.end}` : range(d);
    const line = [f.content.org, f.content.role, when].filter(Boolean).join(" · ");
    return (
      <div data-fact={f.id} className="text-sm">
        <div className="flex flex-wrap items-start gap-x-3 gap-y-1 sm:flex-nowrap">
          <div className="min-w-0 flex-1 basis-full sm:basis-auto">
            {place && line ? <><p className="font-medium">{line}</p><p className="text-slate-600">{f.content.statement}</p></>
              : <><p className={part ? "pl-2 -indent-2" : ""}>{part && <span aria-hidden className="text-slate-400">· </span>}{f.content.statement}</p>
                {!part && line && <p className="text-xs text-slate-500">{line}</p>}
                {part && when && <p className="text-xs text-slate-500">{when}</p>}</>}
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
            {f.content.merged && (
              <p data-merged={f.content.merged.id} className="text-xs text-emerald-800">{t(`已合并成一条（#${f.content.merged.id} 并了进来）。`, `Merged (#${f.content.merged.id} went into this one).`)}{" "}
                <button type="button" disabled={busy} onClick={() => void post(f.id, { action: "unmerge", id: f.id })} className={btn.text}>{t("撤销", "Undo")}</button></p>
            )}
            {dates(f)}
          </div>
          {extra}
          <span className="shrink-0 text-xs leading-5 text-slate-400">#{f.id}</span>
          {f.confirmed && <span className="shrink-0 text-xs leading-5 text-emerald-700">{t("已确认", "Confirmed")}</span>}
          <button disabled={busy} onClick={() => open(draftOf(f))} className={`${small} text-slate-500`}>{t("改", "Edit")}</button>
          <button disabled={busy} onClick={() => void remove(f.id)} className={`${small} text-rose-600`}>{t("删", "Delete")}</button>
        </div>
        {question(f)}
        {failed(f.id)}
      </div>
    );
  }

  /** What stands under one fact, and the way to add to it. */
  function below(f: Fact) {
    const parts = under.get(f.id) ?? [], slot = `under:${f.id}`, adding = editing?.slot === slot ? editing : null;
    if (!isPlace(f) || (f.kind === "education" && !parts.length)) return null;
    return (
      <div className="mt-1.5 space-y-1.5 border-l-2 border-slate-100 pl-3 sm:ml-2 sm:pl-4">
        {parts.map((x) => <div key={x.id}>{row(x, true)}</div>)}
        {adding ? <div>{form(adding)}{failed(null)}</div> : !full && f.kind !== "education" && (
          <button type="button" data-add-under={f.id} disabled={busy} onClick={() => open(draftOf(undefined, { slot, under: f.id, org: f.content.org ?? f.section ?? "" }))} className={`text-xs ${btn.text}`}>{t("＋ 加一条成果", "+ Add an accomplishment")}</button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {groups.map(({ key, label, own: mine, add, facts: fs }) => {
        const slot = `group:${key}`, adding = editing?.slot === slot ? editing : null;
        // grades and courses that stand under no degree are in the education group, everything else that stands nowhere in the work group
        const stray = key === "education" ? loose.filter((l) => l.facts[0].kind === "education") : key === "experience" ? loose.filter((l) => l.facts[0].kind !== "education") : [];
        return (
          <div key={key} data-fact-group={key}>
            <div className="mb-1 flex flex-wrap items-baseline justify-between gap-x-3">
              <h4 className="text-sm font-semibold text-slate-800">{label}{mine && <span className="ml-1 font-normal">{t("（你起的）", "(yours)")}</span>}</h4>
              {add && !full && <button type="button" data-add={key} disabled={busy} onClick={() => open(draftOf(undefined, { slot, kind: key }))} className={`text-xs ${btn.text}`}>{add}</button>}
            </div>
            {adding && <div className="mb-2 rounded-lg border border-slate-200 p-3">{form(adding)}{failed(null)}</div>}
            {fs.length || stray.length ? (
              <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
                {fs.flatMap((f) => [
                  <li key={f.id} className="px-3 py-2">
                    {f.kind === "language" && <span className={`mb-1 ${tag.neutral}`}>{KIND_LABEL.language[locale]}</span>}
                    {row(f)}{below(f)}
                  </li>,
                  ...pairs.filter(([a]) => a.id === f.id).map(([a, b]) => twice(a, b)),
                ])}
                {stray.map((l) => (
                  <li key={`stray-${l.why}-${l.org}`} data-loose={l.why} className="space-y-1.5 bg-slate-50 px-3 py-2">
                    <p className="text-xs font-medium text-slate-600">{l.why === "none" ? t("还没归到哪段经历", "Not under any experience yet")
                      : `${l.org} · ${key === "education" ? t("说不清是哪一段学历的", "Not clear which degree this belongs to") : t("说不清是哪一段的成果", "Not clear which role this belongs to")}`}</p>
                    {l.facts.map((f) => <div key={f.id}>{row(f, true, placePick(f, l.why === "which" ? places.filter((p) => l.of.includes(p.id)) : places.filter((p) => key !== "education" || p.kind === "education")))}</div>)}
                  </li>
                ))}
              </ul>
            ) : !adding && <p className="text-sm text-slate-500">{t("还没有", "None yet")}</p>}
          </div>
        );
      })}
      {editing?.slot === "new" ? (
        <div className="rounded-lg border border-slate-200 p-3">{form(editing)}{failed(null)}</div>
      ) : full ? (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{errorText(locale, "facts_full")}</p>
      ) : (
        <button onClick={() => open(draftOf())} className="rounded-md border border-slate-300 px-3 py-1.5 text-sm">{t("＋ 加一条事实（论文、自己起的类别都在这里）", "+ Add a fact (papers and your own categories too)")}</button>
      )}
    </div>
  );
}

/** own: the names the user gave kinds before, for the dropdown. places: the jobs, projects and degrees something may stand under. */
function FactForm({ locale, d: d0, own, places, busy, onSave, onCancel }: { locale: Locale; d: Draft; own: string[]; places: Fact[]; busy: boolean; onSave: (d: Draft) => void; onCancel: () => void }) {
  const t = tFor(locale);
  const [d, setD] = useState(d0);
  const input = "rounded-md border border-slate-300 px-2 py-1.5 text-sm";
  const labelBox = "flex min-w-0 flex-col gap-0.5";
  const labelText = "text-xs text-slate-600";
  const paper = !d.naming && d.kind === "publication", study = !d.naming && d.kind === "education";
  // "＋ 加一条成果" under a job: the job is known, so only the sentence is asked
  const host = !d.id && d.under ? places.find((p) => p.id === d.under) : undefined;
  // the dropdown's value: a fixed kind, a name of their own ("own:证书"), or "自己起一个名字…"
  const picked = d.naming ? NAME_OWN : d.kind === "other" && d.category ? `${OWN}${d.category}` : d.kind;
  const pick = (v: string) => setD(v === NAME_OWN ? { ...d, kind: "other", category: "", naming: true }
    : v.startsWith(OWN) ? { ...d, kind: "other", category: v.slice(OWN.length), naming: false }
    : { ...d, kind: v, category: "", naming: false });
  return (
    <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); onSave(d); }}>
      {host ? <p className="text-xs text-slate-600">{t(`加在「${nameOf(host)}」下面`, `Under "${nameOf(host)}"`)}</p> : (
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
        {/* autoFocus on a date: the user pressed "补上" beside the line that says it is missing */}
        <label className={labelBox}>
          <span className={labelText}>{paper ? t("发表时间", "Published") : t("开始", "Start")}</span>
          <input autoFocus={d0.focus === "start"} data-date-box="start" aria-describedby={study ? "date-hint" : undefined} placeholder={paper ? t("YYYY-MM", "YYYY-MM") : t("YYYY-MM", "YYYY-MM")} value={d.start} onChange={(e) => setD({ ...d, start: e.target.value })} className={input} />
        </label>
        {/* a paper has one date: no end (what is on file stays as it was) */}
        {!paper && (
          <label className={labelBox}>
            <span className={labelText}>{t("结束", "End")}</span>
            <input autoFocus={d0.focus === "end"} data-date-box="end" aria-describedby={study ? "date-hint" : undefined} placeholder={t("YYYY-MM / present", "YYYY-MM / present")} value={d.end} onChange={(e) => setD({ ...d, end: e.target.value })} className={input} />
          </label>
        )}
        {study && <p id="date-hint" className="col-span-full text-xs text-slate-500">{t("写到月，比如 2024-09。不记得月份就只写年份。", "Include the month, for example 2024-09. If you don't remember it, the year alone is fine.")}</p>}
      </div>
      )}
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
      {!!d.id && d.kind === "accomplishment" && places.length > 0 && (
        <label className={labelBox}>
          <span className={labelText}>{t("放到哪一段", "Under which experience")}</span>
          {/* the name of the company goes with the place: a resume prints a line under an employer only when its fact names that employer */}
          <select value={d.under ?? ""} onChange={(e) => { const p = places.find((x) => x.id === Number(e.target.value)); setD({ ...d, under: p?.id ?? null, org: p ? p.content.org ?? p.section ?? d.org : d.org }); }} className={input}>
            <option value="">{t("按公司名自动归类", "By the company name")}</option>
            {places.map((p) => <option key={p.id} value={p.id}>{[nameOf(p), range(p.content)].filter(Boolean).join(" · ")}</option>)}
          </select>
        </label>
      )}
      <label className={labelBox}>
        {/* the words stay above the box once it is filled, like the boxes over it */}
        <span className={labelText}>{t("事实（一句话）", "The fact (one sentence)")}</span>
        <textarea autoFocus={!!host} value={d.statement} onChange={(e) => setD({ ...d, statement: e.target.value })} rows={2} required
          placeholder={paper ? t("一句话：论文讲什么、你在作者里排第几、你做了哪部分（照实写）", "One sentence: what the paper is about, where you are in the author list, what you did (as it is)")
            : t("一句话写清这件事：做了什么、用什么、结果如何（数字照实写）", "One sentence: what you did, with what, and what came of it (real numbers only)")}
          className="w-full rounded-md border border-slate-300 p-2 text-sm" />
      </label>
      <div className="flex gap-2">
        <button disabled={busy} className={btn.primarySm}>{busy ? t("正在保存…", "Saving…") : t("保存", "Save")}</button>
        <button type="button" disabled={busy} onClick={onCancel} className={btn.secondarySm}>{t("取消", "Cancel")}</button>
      </div>
    </form>
  );
}
