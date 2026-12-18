"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { tFor, type Locale } from "@/lib/i18n";
import { isLinkedInUrl } from "@/lib/linkedin.mjs";
import { guessPosting, normalizeLink, wrongSign } from "./posting";

// what went wrong, and whether doing the same again can help (then the message comes with a retry button)
type Problem = { text: string; retry: boolean };
type Known = { company: string; title: string };

export function AddForm({ locale }: { locale: Locale }) {
  const t = tFor(locale);
  const router = useRouter();
  const [url, setUrl] = useState("");
  // the box the user checks before the job is added: filled by a link that was read, or empty for a pasted posting
  const [box, setBox] = useState<"none" | "read" | "paste">("none");
  const [known, setKnown] = useState<Known | null>(null);   // a job already in our table: nothing to edit
  const [f, setF] = useState({ company: "", title: "", text: "", location: "" });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<Problem | null>(null);
  const [touched, setTouched] = useState({ company: false, title: false });   // a field the user typed in (or the page filled) is not guessed over
  const [unread, setUnread] = useState(false);   // the link could not be read
  const [linkedin, setLinkedin] = useState(false);   // a LinkedIn link (or one that leads there): never read, the text is pasted
  const jd = useRef<HTMLTextAreaElement>(null);
  const [reading, setReading] = useState(false);   // the last call was the read (what "Try again" repeats)

  /** The server answers a failure with a short code; this is the sentence for each. Never the error itself (P1-3). */
  function problem(status: number, code: unknown): Problem {
    if (code === "need_fields") return { retry: false, text: t("请贴 JD 全文（至少 200 个字符）。", "Paste the full posting (200+ characters).") };
    if (code === "bad_url") return { retry: false, text: t("这个链接打不开（要是公开网站上的岗位链接）。你也可以直接贴 JD 全文。", "That link cannot be opened (it has to be a job link on a public website). You can also paste the full posting.") };
    if (code === "job_closed") return { retry: false, text: t("这个岗位已经下架，不能加入要投的。", "This job has closed, so it cannot be added.") };
    if (status === 401 || status === 403) return { retry: false, text: t("这个请求被拒绝了，请刷新页面再试。你填的内容还在这一页上。", "The request was refused. Refresh the page and try again; what you typed is still on this page.") };
    return { retry: true, text: t("这次没有成功，岗位还没有加进去。请再试一次；如果还是不行，过几分钟再来。", "That did not work, and the job was not added. Please try again; if it keeps failing, come back in a few minutes.") };
  }

  async function send(payload: Record<string, unknown>) {
    setBusy(true);
    try {
      const r = await fetch("/api/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j) { setErr(problem(r.status, j?.error)); return null; }
      return j as { kind: string; why?: string; cardId?: number; custom?: { company: string; title: string; jd_text: string; location?: string | null }; job?: Known };
    } catch {
      setErr({ retry: true, text: t("网络不通，这次没有成功。请检查网络后再试一次。", "No connection, so that did not work. Check your network and try again.") });
      return null;
    } finally {
      setBusy(false);
    }
  }

  const link = () => normalizeLink(url);
  /** Step 1 for a link: read it and show what was read, to be checked and edited. Nothing is added yet. */
  async function read() {
    if (linkedin || isLinkedInUrl(url)) { openForLinkedIn(url); jd.current?.focus(); return; }   // the box below is the way; nothing is sent
    setErr(null); setReading(true);
    const u = link();
    if (!/^https?:\/\/\S+\.\S+/i.test(u)) { setErr(problem(400, "bad_url")); return; }
    setUrl(u);
    const j = await send({ url: u, preview: true });
    if (!j) return;
    if (j.kind === "need_text") { setBox("paste"); setKnown(null); setUnread(true); setLinkedin(j.why === "linkedin"); return; }
    if (j.kind === "known" && j.job) { setKnown({ company: j.job.company, title: j.job.title }); setBox("read"); return; }
    if (j.custom) { setKnown(null); setUnread(false); setTouched({ company: !!j.custom.company, title: !!j.custom.title }); setF({ company: j.custom.company ?? "", title: j.custom.title ?? "", text: j.custom.jd_text, location: j.custom.location ?? "" }); setBox("read"); return; }
    setErr(problem(500, null));
  }
  /** Step 2 (or the only step for pasted text): add the job with what the user sees in the box, and go to its page. */
  async function confirm() {
    setErr(null); setReading(false);
    const u = link();
    if (u && !/^https?:\/\/\S+\.\S+/i.test(u)) { setErr(problem(400, "bad_url")); return; }
    const j = await send(known ? { url: u } : { url: u, ...f });
    if (!j) return;
    if (j.cardId) router.push(`/apply/${j.cardId}`);
    else setErr(problem(500, null));
  }

  /** A LinkedIn link: the posting box opens at once and the note is shown; no request is made. The link stays with the job. */
  function openForLinkedIn(v: string) {
    setLinkedin(true); setUnread(true); setKnown(null);
    setBox((b) => (b === "read" ? "paste" : b === "none" ? "paste" : b));
    setTimeout(() => jd.current?.focus(), 0);
    void v;
  }

  /** Another link: what was said about the last one goes. A box opened for a LinkedIn link closes again while it is empty. */
  function changeUrl(v: string) {
    setUrl(v);
    setErr(null);
    if (isLinkedInUrl(v)) { openForLinkedIn(v); return; }
    setUnread(false);
    setLinkedin(false);
    if (box === "read" || (linkedin && box === "paste" && !f.text.trim())) setBox("none");
  }

  const input = "w-full min-w-0 rounded-md border border-slate-300 px-3 py-2";
  const btn = "rounded-md bg-blue-700 px-4 py-2 text-sm text-white disabled:opacity-40";
  const edit = (k: "company" | "title", v: string) => { setF({ ...f, [k]: v }); setTouched({ ...touched, [k]: true }); };
  // pasted text: company and title the user left empty are filled with a guess, so they can see and fix them before confirming
  const editText = (v: string) => {
    const g = box === "paste" ? guessPosting(v) : null;
    setF({ ...f, text: v, ...(g && !touched.company ? { company: g.company } : {}), ...(g && !touched.title && v.trim().length >= 200 ? { title: g.title } : {}) });
  };
  const n = f.text.trim().length;
  const sign = box === "read" ? wrongSign(f.text) : null;
  return (
    <div className="mt-5 space-y-4">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (url.trim() && !busy) read(); }}>
        <input value={url} onChange={(e) => changeUrl(e.target.value)} placeholder="https://…" inputMode="url" aria-label={t("岗位链接", "Job link")} className={input} />
        {<button type="submit" disabled={busy || !url.trim()} className={`shrink-0 ${btn}`}>{busy && reading ? "…" : t("读取并检查", "Read and check")}</button>}
      </form>
      {box === "none" && <button onClick={() => { setBox("paste"); setErr(null); }} className="text-sm text-slate-500 underline">{t("没有链接，直接贴 JD", "No link: paste the posting")}</button>}
      {box === "paste" && linkedin && (
        <div className="space-y-1 text-sm" role="status" data-linkedin-note>
          <p className="text-amber-800">{t("LinkedIn 的岗位我们不读，请把 JD 贴在下面。", "We don't read jobs from LinkedIn. Please paste the posting below.")}</p>
          <p className="text-slate-600">{t("在岗位页展开“About the job”，整段复制过来。公司和职位也请填上，正文里常常没有。", "On the job page, expand “About the job” and copy all of it. Please fill in the company and title too; the text often leaves them out.")}</p>
          <p className="text-slate-600">{t("那个岗位点 Apply 会跳到公司官网？也可以换成官网的链接。", "Does Apply take you to the company's own site? You can paste that link instead.")}</p>
        </div>
      )}
      {box === "paste" && unread && !linkedin && url.trim() && <p className="text-sm text-amber-800">{t("这个网页读不到正文（有的网站要登录或不让程序读），请把 JD 全文贴在下面。", "We could not read the text of this page (some sites need a login or block programs); paste the full posting below.")}</p>}
      {box === "read" && known && (
        <div className="space-y-3 rounded-lg border border-slate-200 p-4">
          <p className="text-sm text-slate-500">{t("这个岗位已在岗位库里：", "This job is already in our pool:")}</p>
          <p className="font-medium">{known.company} · {known.title}</p>
          <button onClick={confirm} disabled={busy} className={btn}>{busy ? "…" : t("确认，交给 AI 写材料", "Confirm and hand to my AI")}</button>
        </div>
      )}
      {box !== "none" && !known && (
        <div className="space-y-3 rounded-lg border border-slate-200 p-4">
          {box === "read" && <p className="text-sm text-slate-600">{t("读到下面这些。请核对公司、职位和正文，不对就直接改。来源：", "This is what was read. Check the company, title and text, and edit anything that is wrong. Source: ")}<a href={link()} target="_blank" rel="noreferrer" className="break-all underline">{link()}</a></p>}
          {sign && <p className="text-sm text-amber-800" role="status">{t("读到的内容可能不是一个具体岗位（比如已下架或是列表页），请核对下面的正文再继续。", "What was read may not be one specific job (for example it was taken down, or it is a listing page). Check the text below before you go on.")}{sign.quote && <span className="mt-1 block text-xs">{t("触发的句子：", "Triggered by: ")}“{sign.quote}”</span>}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <input placeholder={linkedin ? t("公司（请填上）", "Company (please fill in)") : t("公司（选填）", "Company (optional)")} aria-label={t("公司", "Company")} value={f.company} onChange={(e) => edit("company", e.target.value)} className={input} />
            <input placeholder={linkedin ? t("职位（请填上）", "Job title (please fill in)") : t("职位（选填）", "Job title (optional)")} aria-label={t("职位", "Job title")} value={f.title} onChange={(e) => edit("title", e.target.value)} className={input} />
          </div>
          <textarea ref={jd} rows={box === "read" ? 14 : 10} placeholder={t("JD 全文", "The full posting")} aria-label={t("JD 全文", "The full posting")} value={f.text} onChange={(e) => editText(e.target.value)} className={input} />
          {n < 200 && <p className="text-xs text-slate-500">{t(`至少 200 个字符（现在 ${n}）`, `At least 200 characters needed (now ${n})`)}</p>}
          <button onClick={confirm} disabled={busy || n < 200} className={btn}>{busy ? "…" : t("确认，交给 AI 写材料", "Confirm and hand to my AI")}</button>
        </div>
      )}
      {err && (
        <div className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900" role="alert">
          <p>{err.text}</p>
          {err.retry && <button onClick={() => (reading ? read() : confirm())} disabled={busy} className="mt-2 rounded-md bg-rose-800 px-3 py-1.5 text-white disabled:opacity-40">{busy ? "…" : t("再试一次", "Try again")}</button>}
        </div>
      )}
    </div>
  );
}
