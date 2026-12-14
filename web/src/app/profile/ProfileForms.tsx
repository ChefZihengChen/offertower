"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Basics, HeaderForm, type Asked } from "@/app/onboarding/Onboarding";
import { tFor, type Locale } from "@/lib/i18n";
import { APPLY_STYLE, EMAIL_ALERT, errorText, send } from "@/lib/labels";
import { MAX_FACTS } from "@/lib/required";
import type { ApplyStyle as Style, EmailAlerts as Alerts, Fact, ResumeHeader } from "@/lib/types";

// Every save on this page goes through send(): a request that fails says so in one sentence next to the form, the
// form keeps what was typed, and its button is the retry. "Saved" is shown only after the server said so.

export function Conditions({ locale, profile }: { locale: Locale; profile: Asked }) {
  const router = useRouter();
  const [saved, setSaved] = useState(false);
  return (
    <div className="rounded-lg border border-slate-200 p-4">
      <Basics locale={locale} p={profile} compact onSaved={() => { setSaved(true); router.refresh(); window.setTimeout(() => setSaved(false), 4000); }} />
      {saved && <p role="status" className="mt-2 text-sm text-emerald-700">{tFor(locale)("已保存，明天的推送按新条件挑。", "Saved. Tomorrow's jobs use these.")}</p>}
    </div>
  );
}

/** "Jobs per day": the user's own goal (profiles.daily_limit). 3, 5, 10 or 20, or any number from 1 to 50. */
export function DailyGoal({ locale, limit }: { locale: Locale; limit: number }) {
  const t = tFor(locale);
  const router = useRouter();
  const [v, setV] = useState(String(limit));
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function save(next: string) {
    setV(next);
    const n = Number(next);
    if (!/^\d{1,2}$/.test(next) || n < 1 || n > 50) { setMsg({ ok: false, text: errorText(locale, "bad_daily_limit") }); return; }
    setBusy(true);
    setMsg(null);
    const r = await send("/api/profile", { daily_limit: n });
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: errorText(locale, r.code) });
    setMsg({ ok: true, text: t("已保存。", "Saved.") });
    router.refresh();
    window.setTimeout(() => setMsg(null), 4000);
  }
  return (
    <div className="rounded-lg border border-slate-200 p-4" data-daily-goal>
      <label className="flex flex-wrap items-center gap-3 text-sm">
        <span className="font-medium">{t("每天想投几份", "Jobs per day")}</span>
        <div className="flex gap-1.5">
          {[3, 5, 10, 20].map((n) => (
            <button key={n} type="button" disabled={busy} aria-pressed={Number(v) === n} onClick={() => save(String(n))}
              className={`rounded-md border px-3 py-1 ${Number(v) === n ? "border-blue-700 bg-blue-700 text-white" : "border-slate-300"}`}>{n}</button>
          ))}
        </div>
        <input type="number" min={1} max={50} value={v} disabled={busy} aria-label={t("每天想投几份", "Jobs per day")}
          onChange={(e) => setV(e.target.value)} onBlur={(e) => { if (e.target.value !== String(limit)) void save(e.target.value); }}
          className="w-20 rounded-md border border-slate-300 px-2 py-1" />
      </label>
      <p className="mt-1.5 text-xs text-slate-500">{t("今天投完加排队到这个数，再想加一个时会先问你一声，不会拦着你。默认 10。", "Once the jobs you applied to today and the ones in line reach this number, we check with you before adding more; nothing is blocked. Default 10.")}</p>
      <p className="mt-1 text-xs text-slate-500">{t("每一份定制简历，你的 AI 大约要写两轮，所以数字越大，用掉的订阅额度越多，一天 20 份可能会碰到额度上限。", "Your AI writes each tailored resume in about two rounds, so the bigger the number, the more of your plan it uses; 20 a day may hit your plan's limit.")}</p>
      <p role={msg?.ok === false ? "alert" : "status"} className={`mt-2 min-h-5 text-sm ${msg?.ok === false ? "text-rose-700" : "text-emerald-700"}`}>{msg?.text ?? ""}</p>
    </div>
  );
}

/** One choice saved as soon as it is picked (one field of POST /api/profile), with "Saved" or the reason it was not. */
function useSaveOne<V extends string>(locale: Locale, field: string, saved: V | null) {
  const router = useRouter();
  const [v, setV] = useState<V | null>(saved);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function pick(next: V) {
    if (busy || next === v) return;
    const before = v;
    setV(next);
    setBusy(true);
    setMsg(null);
    const r = await send("/api/profile", { [field]: next });
    setBusy(false);
    if (!r.ok) { setV(before); return setMsg({ ok: false, text: errorText(locale, r.code) }); }
    setMsg({ ok: true, text: tFor(locale)("已保存。", "Saved.") });
    router.refresh();
    window.setTimeout(() => setMsg(null), 4000);
  }
  // the line is always there (empty until a save), so "Saved" appearing does not push anything down
  const note = <p role={msg?.ok === false ? "alert" : "status"} className={`mt-2 min-h-5 text-sm ${msg?.ok === false ? "text-rose-700" : "text-emerald-700"}`}>{msg?.text ?? ""}</p>;
  return { v, busy, pick, note };
}

/** "你想怎么投": fast, careful or hands-off (profiles.onboarding.apply_style). Not chosen yet counts as fast. */
export function ApplyStyle({ locale, value }: { locale: Locale; value: Style | null }) {
  const t = tFor(locale);
  const { v, busy, pick, note } = useSaveOne<Style>(locale, "apply_style", value);
  const shown = v ?? "fast";
  return (
    <fieldset className="rounded-lg border border-slate-200 p-4" data-apply-style>
      <legend className="sr-only">{t("你想怎么投", "How you want to apply")}</legend>
      <div className="space-y-3">
        {(["fast", "careful", "hands_off"] as const).map((k) => (
          <label key={k} className="flex cursor-pointer items-start gap-2.5 text-sm">
            <input type="radio" name="apply_style" value={k} checked={shown === k} disabled={busy}
              aria-label={APPLY_STYLE[k][locale]} aria-describedby={`apply-style-${k}`}
              onChange={() => pick(k)} onClick={() => { if (v === null && k === "fast") void pick(k); }} className="mt-1" />
            <span>
              <span className="font-medium">{APPLY_STYLE[k][locale]}</span>
              {k === "fast" && v === null && <span className="ml-2 text-xs text-slate-500">{t("（还没选，默认是这个）", "(not chosen yet; this is the default)")}</span>}
              {k === "hands_off" && <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{t("部分还在做", "Partly not built yet")}</span>}
              <span id={`apply-style-${k}`} className="mt-0.5 block text-slate-500">{APPLY_STYLE[k].line[locale]}</span>
            </span>
          </label>
        ))}
      </div>
      <p className="mt-3 text-xs text-slate-500">{t("今天三种方式的按钮和插件都一样，只改变你的 AI 讲给你的下一步。", "Today the buttons and the extension work the same in all three; only the next steps your AI tells you change.")}</p>
      {note}
    </fieldset>
  );
}

/** "邮件跟踪", not built yet: only what the user wants once it is (profiles.onboarding.email_alerts). */
export function EmailAlerts({ locale, value }: { locale: Locale; value: Alerts | null }) {
  const t = tFor(locale);
  const { v, busy, pick, note } = useSaveOne<Alerts>(locale, "email_alerts", value);
  return (
    <fieldset className="rounded-lg border border-slate-200 p-4" data-email-alerts>
      <legend className="sr-only">{t("邮件跟踪（还没做好）", "Email tracking (not built yet)")}</legend>
      <p className="mb-2 text-sm text-slate-700">{t("以后让 AI 帮你看求职邮件（面试邀请、拒信）并提醒你。", "Later: your AI reads your job-search email (interview invites, rejections) and reminds you.")}</p>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        {(["yes", "no", "later"] as const).map((k) => (
          <label key={k} className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="radio" name="email_alerts" value={k} checked={v === k} disabled={busy} onChange={() => pick(k)} aria-label={EMAIL_ALERT[k][locale]} />
            {EMAIL_ALERT[k][locale]}
          </label>
        ))}
      </div>
      <p className="mt-2 text-xs text-slate-500">{t("由你自己的 AI 工具连接邮箱来读，网页不存邮箱密码；只有支持邮箱连接的 AI 工具能用。", "Your own AI tool would connect to your mailbox and read it; this page never stores your email password. Only AI tools that can connect to a mailbox can do this.")}</p>
      {note}
    </fieldset>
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
const draftOf = (f?: Fact): Draft => ({
  id: f?.id, kind: f?.kind ?? "accomplishment", org: f?.content.org ?? "", role: f?.content.role ?? "",
  start: f?.content.start ?? "", end: f?.content.end ?? "", statement: f?.content.statement ?? "",
});

export function Facts({ locale, facts }: { locale: Locale; facts: Fact[] }) {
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
                    {(f.content.org || f.content.start) && <p className="text-xs text-slate-500">{[f.content.org, f.content.role, [f.content.start, f.content.end].filter(Boolean).join(" – ")].filter(Boolean).join(" · ")}</p>}
                    {f.content.quote && f.content.quote !== f.content.statement && (
                      <details className="text-xs text-slate-500"><summary className="cursor-pointer">{t("原文出处", "Source")}</summary><p className="mt-1 whitespace-pre-wrap rounded bg-slate-50 p-2">{f.content.quote}</p></details>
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
