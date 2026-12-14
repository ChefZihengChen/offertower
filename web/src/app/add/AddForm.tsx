"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { JobDetail } from "@/components/JobDetail";
import { useAddGuard } from "@/components/AddGuard";
import { tFor, type Locale } from "@/lib/i18n";
import { overGoal } from "@/lib/queue";
import type { CustomJob, Job, Quota } from "@/lib/types";

type Preview = { kind: "known"; job: Job } | { kind: "fetched" | "text"; custom: CustomJob };
// what went wrong, and whether doing the same again can help (then the message comes with a retry button)
type Problem = { text: string; retry: boolean };

export function AddForm({ locale, quota: quota0 }: { locale: Locale; quota: Quota }) {
  const t = tFor(locale);
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [needText, setNeedText] = useState(false);
  const [f, setF] = useState({ company: "", title: "", text: "" });
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Problem | null>(null);
  const [last, setLast] = useState(true);   // the last call was a preview (what "Try again" repeats)
  const [quota, setQuota] = useState(quota0);
  const { guard, dialog } = useAddGuard(locale);

  /** The server answers a failure with a short code; this is the sentence for each. Never the error itself (P1-3). */
  function problem(status: number, code: unknown): Problem {
    if (code === "need_fields") return { retry: false, text: t("请填公司、职位，并贴 JD 全文（至少 200 个字符）。", "Fill in company and title, and paste the full posting (200+ characters).") };
    if (code === "bad_url") return { retry: false, text: t("链接要以 http:// 或 https:// 开头。请检查后再读取；没有链接的话，点下面直接贴 JD。", "The link must start with http:// or https://. Check it and read again, or paste the posting below instead.") };
    if (code === "job_closed") return { retry: false, text: t("这个岗位已经下架，不能加入要投的。", "This job has closed, so it cannot be added.") };
    if (status === 401 || status === 403) return { retry: false, text: t("这个请求被拒绝了，请刷新页面再试。你填的内容还在这一页上。", "The request was refused. Refresh the page and try again; what you typed is still on this page.") };
    return { retry: true, text: t("这次没有成功，岗位还没有加进去。请再试一次；如果还是不行，过几分钟再来。", "That did not work, and the job was not added. Please try again; if it keeps failing, come back in a few minutes.") };
  }

  const body = () => (needText ? { url: url.trim(), ...f } : { url: url.trim() });
  async function call(previewOnly: boolean, forceNow = false) {
    setLast(previewOnly);
    setErr(null);
    if (url.trim() && !/^https?:\/\/\S+\.\S+/i.test(url.trim())) { setErr(problem(400, "bad_url")); return; }
    // adding (not the preview) at the goal for the day asks first
    let force = forceNow;
    if (!previewOnly && !forceNow) {
      const g = await guard(quota);
      if (!g) return;
      force = g.force;
    }
    setBusy(true);
    try {
      const r = await fetch("/api/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body(), preview: previewOnly, ...(force ? { force: true } : {}) }) });
      const j = await r.json().catch(() => null);
      if (r.status === 429 && j?.quota) {
        // the count this page held was out of date (the day moved on in another tab): ask again with the true one
        setQuota(j.quota);
        if (!overGoal(j.quota)) { setErr({ retry: true, text: t("今天的数没对上，岗位还没有加进去。请再试一次。", "Today's count did not match, and the job was not added. Please try again.") }); return; }
        const g = await guard(j.quota);
        if (g) { setBusy(false); await call(false, true); }
        return;
      }
      if (!r.ok || !j) { setErr(problem(r.status, j?.error)); return; }
      if (j.kind === "need_text") { setNeedText(true); setPreview(null); return; }
      if (previewOnly) setPreview(j);
      else if (j.cardId) router.push(`/apply/${j.cardId}`);
      else setErr(problem(500, null));
    } catch {
      setErr({ retry: true, text: t("网络不通，这次没有成功。请检查网络后再试一次。", "No connection, so that did not work. Check your network and try again.") });
    } finally {
      setBusy(false);
    }
  }
  const input = "w-full min-w-0 rounded-md border border-slate-300 px-3 py-2";
  return (
    <div className="mt-5 space-y-4">
      <div className="flex gap-2">
        <input value={url} onChange={(e) => { setUrl(e.target.value); setPreview(null); setErr(null); }} placeholder="https://…" inputMode="url" aria-label={t("岗位链接", "Job link")} className={input} />
        {!needText && <button onClick={() => call(true)} disabled={busy || !url.trim()} className="shrink-0 rounded-md bg-slate-900 px-4 text-sm text-white disabled:opacity-40">{busy ? "…" : t("读取", "Read")}</button>}
      </div>
      {!needText && <button onClick={() => { setNeedText(true); setErr(null); }} className="text-sm text-slate-500 underline">{t("没有链接，直接贴 JD", "No link: paste the posting")}</button>}
      {needText && (
        <div className="space-y-3 rounded-lg border border-slate-200 p-4">
          {url && <p className="text-sm text-amber-800">{t("这个链接读不到正文（我们只直接读 Greenhouse、Lever、Ashby 上还开放的岗位），请把 JD 全文贴在下面。", "We cannot read this link directly (only open postings on Greenhouse, Lever and Ashby); paste the posting below.")}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <input placeholder={t("公司", "Company")} value={f.company} onChange={(e) => setF({ ...f, company: e.target.value })} className={input} />
            <input placeholder={t("职位", "Job title")} value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} className={input} />
          </div>
          <textarea rows={10} placeholder={t("JD 全文", "The full posting")} value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} className={input} />
          <button onClick={() => call(true)} disabled={busy} className="rounded-md bg-slate-900 px-4 py-2 text-sm text-white disabled:opacity-40">{busy ? "…" : t("查担保记录", "Check sponsorship")}</button>
        </div>
      )}
      {err && (
        <div className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900" role="alert">
          <p>{err.text}</p>
          {err.retry && <button onClick={() => call(last)} disabled={busy} className="mt-2 rounded-md bg-rose-800 px-3 py-1.5 text-white disabled:opacity-40">{busy ? "…" : t("再试一次", "Try again")}</button>}
        </div>
      )}
      {dialog}
      {preview && (
        <div className="space-y-3 rounded-lg border border-slate-200 p-4">
          {preview.kind === "known" && <p className="text-sm text-slate-500">{t("这个岗位在我们的岗位库里：", "This job is already in our pool:")}</p>}
          <JobDetail job={preview.kind === "known" ? preview.job : null} custom={preview.kind === "known" ? null : preview.custom} locale={locale} compact={preview.kind !== "known"} />
          <button onClick={() => call(false)} disabled={busy} className="rounded-md bg-blue-700 px-4 py-2 text-sm text-white disabled:opacity-40">{busy ? "…" : t("加入要投的，生成材料", "Add and prepare materials")}</button>
        </div>
      )}
    </div>
  );
}
