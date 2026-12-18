"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { companyWord, realCompany } from "@/components/company";
import { JobButtons } from "@/components/JobButtons";
import { keepalive } from "@/components/keep";
import { StepLink } from "@/components/StepLink";
import { canSave, starting, whyNotMade, type NextStep } from "@/components/stage-text";
import { box as boxes, btn, field, link as linkCls } from "@/components/ui";
import { placed, useLiveQuota } from "@/components/useStages";
import { tFor, type Locale } from "@/lib/i18n";
import type { Auto, Stage } from "@/lib/queue";
import { isLinkedInUrl } from "@/lib/linkedin.mjs";
import type { Quota } from "@/lib/types";
import { guessPosting, normalizeLink, wrongSign } from "./posting";

// what went wrong, and whether doing the same again can help (then the message comes with a retry button)
type Problem = { text: string; retry: boolean; links?: Exclude<NextStep, "retry">[]; save?: boolean };
type Known = { company: string; title: string };
type Action = "tailor" | "save";
/** The job, when the user has it already: where it stands. */
type Mine = { cardId: number; stage: Stage | null; auto: Auto | null };
type Added = Mine & Known & { how: Action | "had" };
/** why: with kind "need_text", "linkedin" when the link is LinkedIn's (or leads there): never read, the text is pasted */
type Answer = { kind: string; why?: string; error?: string; custom?: { company: string; title: string; jd_text: string; location?: string | null }; job?: Known; already?: boolean } & Partial<Mine>;

export function AddForm({ locale, quota: quota0 }: { locale: Locale; quota: Quota }) {
  const t = tFor(locale);
  const router = useRouter();
  const quota = useLiveQuota(quota0);
  const [url, setUrl] = useState("");
  // the box the user checks before the job is added: filled by a link that was read, or empty for a pasted posting
  const [box, setBox] = useState<"none" | "read" | "paste">("none");
  const [known, setKnown] = useState<Known | null>(null);   // a job already in our table: nothing to edit
  const [mine, setMine] = useState<Mine | null>(null);
  const [added, setAdded] = useState<Added[]>([]);   // what was added on this page, newest first
  const [f, setF] = useState({ company: "", title: "", text: "", location: "" });
  const [busy, setBusy] = useState<"read" | Action | null>(null);
  const [err, setErr] = useState<Problem | null>(null);
  const [touched, setTouched] = useState({ company: false, title: false });   // a field the user typed in (or the page filled) is not guessed over
  const [unread, setUnread] = useState(false);   // the link could not be read
  const [linkedin, setLinkedin] = useState(false);   // a LinkedIn link (or one that leads there): never read, the text is pasted
  const jd = useRef<HTMLTextAreaElement>(null);
  const [last, setLast] = useState<"read" | Action>("read");   // the last call (what "Try again" repeats)

  /** The server answers a failure with a short code; this is the sentence for each. Never the error itself (P1-3). */
  function problem(status: number, code: unknown): Problem {
    if (code === "need_fields") return { retry: false, text: t("请贴 JD 全文（至少 200 个字符）。", "Paste the full posting (200+ characters).") };
    if (code === "bad_url") return { retry: false, text: t("这个链接打不开（要是公开网站上的岗位链接）。你也可以直接贴 JD 全文。", "That link cannot be opened (it has to be a job link on a public website). You can also paste the full posting.") };
    if (code === "job_closed") return { retry: false, text: t("这个岗位已经下架，不能加进来。", "This job has closed, so it cannot be added.") };
    const why = whyNotMade(t, typeof code === "string" ? code : null);
    if (why) return { retry: why.next.includes("retry"), text: why.text, links: why.next.filter((x) => x !== "retry"), save: code === "no_tool" || code === "no_facts" };
    if (status === 401 || status === 403) return { retry: false, text: t("这个请求被拒绝了，请刷新页面再试。你填的内容还在这一页上。", "The request was refused. Refresh the page and try again; what you typed is still on this page.") };
    return { retry: true, text: t("这次没有成功，岗位还没有加进去。请再试一次；如果还是不行，过几分钟再来。", "That did not work, and the job was not added. Please try again; if it keeps failing, come back in a few minutes.") };
  }

  async function send(what: "read" | Action, payload: Record<string, unknown>) {
    setErr(null);
    setLast(what);
    setBusy(what);
    try {
      const body = JSON.stringify(payload);
      const r = await fetch("/api/add", { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: what !== "read" && keepalive(body) });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j) { setErr(problem(r.status, j?.error)); return null; }
      return j as Answer;
    } catch {
      setErr({ retry: true, text: t("网络不通，这次没有成功。请检查网络后再试一次。", "No connection, so that did not work. Check your network and try again.") });
      return null;
    } finally {
      setBusy(null);
    }
  }

  const link = () => normalizeLink(url);
  /** Step 1 for a link: read it and show what was read, to be checked and edited. Nothing is added yet. */
  async function read() {
    if (linkedin || isLinkedInUrl(url)) { openForLinkedIn(url); jd.current?.focus(); return; }   // the box below is the way; nothing is sent
    const u = link();
    if (!/^https?:\/\/\S+\.\S+/i.test(u)) { setErr(problem(400, "bad_url")); return; }
    setUrl(u);
    const j = await send("read", { url: u, preview: true });
    if (!j) return;
    setMine(j.cardId ? { cardId: j.cardId, stage: j.stage ?? null, auto: j.auto ?? null } : null);
    if (j.kind === "need_text") { setBox("paste"); setKnown(null); setUnread(true); setLinkedin(j.why === "linkedin"); return; }
    if (j.kind === "known" && j.job) { setKnown({ company: realCompany(j.job.company), title: j.job.title }); setBox("read"); return; }
    if (j.custom) { const company = realCompany(j.custom.company); setKnown(null); setUnread(false); setTouched({ company: !!company, title: !!j.custom.title }); setF({ company, title: j.custom.title ?? "", text: j.custom.jd_text, location: j.custom.location ?? "" }); setBox("read"); return; }
    setErr(problem(500, null));
  }
  /** Step 2 (or the only step for pasted text): add the job with what the user sees in the box. The box closes, the link is
   *  cleared, and the job stands below with where it is, so the next link can be pasted at once. */
  async function add(action: Action) {
    const u = link();
    if (u && !/^https?:\/\/\S+\.\S+/i.test(u)) { setErr(problem(400, "bad_url")); return; }
    const j = await send(action, { ...(known ? { url: u } : { url: u, ...f }), action });
    if (!j) return;
    if (!j.cardId) { setErr(problem(500, null)); return; }
    const name = known ?? { company: realCompany(f.company.trim()), title: f.title };
    const row: Added = { ...name, cardId: j.cardId, stage: j.stage ?? null, auto: j.auto ?? null, how: j.already ? "had" : action };
    placed({ cardId: row.cardId }, row);
    setAdded((a) => [row, ...a.filter((x) => x.cardId !== row.cardId)].slice(0, 8));
    router.refresh();   // the day's numbers above
    setUrl(""); setBox("none"); setKnown(null); setMine(null); setUnread(false); setLinkedin(false);
    setF({ company: "", title: "", text: "", location: "" }); setTouched({ company: false, title: false });
  }

  /** A LinkedIn link: the posting box opens at once and the note is shown; no request is made. The link stays with the job. */
  function openForLinkedIn(v: string) {
    setLinkedin(true); setUnread(true); setKnown(null); setMine(null);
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

  const edit = (k: "company" | "title", v: string) => { setF({ ...f, [k]: v }); setTouched({ ...touched, [k]: true }); };
  // pasted text: company and title the user left empty are filled with a guess, so they can see and fix them before confirming
  const editText = (v: string) => {
    const g = box === "paste" ? guessPosting(v) : null;
    setF({ ...f, text: v, ...(g && !touched.company ? { company: g.company } : {}), ...(g && !touched.title && v.trim().length >= 200 ? { title: g.title } : {}) });
  };
  const n = f.text.trim().length;
  const noCompany = n >= 200 && !f.company.trim();   // the text is there and no name came out of it: asked for, never required
  const sign = box === "read" ? wrongSign(f.text) : null;
  // further on than saved: the box says where it stands instead of offering to start it again
  const onIt = box === "read" && mine && !canSave(mine.stage, false) ? mine : null;
  const inSaved = !!mine && (mine.stage === "saved" || mine.stage === "idle");
  const buttons = onIt ? (
    <div className="space-y-2">
      <p className="text-sm text-slate-600">{t("这个岗位你已经加过了，现在是：", "You already added this job. It is now:")}</p>
      <JobButtons locale={locale} quota={quota} job={{ cardId: onIt.cardId, stage: onIt.stage, auto: onIt.auto, saved: false, company: known?.company ?? f.company, title: known?.title ?? f.title }} />
    </div>
  ) : (
    <div className="grid grid-cols-2 gap-2 sm:flex sm:items-center sm:gap-3">
      <button type="button" data-add-tailor onClick={() => void add("tailor")} disabled={!!busy || (!known && n < 200)} aria-busy={busy === "tailor"} className={btn.primary}>{busy === "tailor" ? starting(t) : t("定制材料", "Tailor materials")}</button>
      {inSaved ? <span className="text-sm text-slate-600">{t("已在收藏夹里", "Already in Saved jobs")}</span>
        : <button type="button" data-add-save onClick={() => void add("save")} disabled={!!busy || (!known && n < 200)} aria-busy={busy === "save"} className={btn.secondary}><span aria-hidden className="text-slate-500">☆</span>{busy === "save" ? t("正在收藏…", "Saving…") : t("收藏", "Save")}</button>}
    </div>
  );
  return (
    <div className="mt-5 space-y-4">
      <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (url.trim() && !busy) void read(); }}>
        <input value={url} onChange={(e) => changeUrl(e.target.value)} placeholder="https://…" inputMode="url" aria-label={t("岗位链接", "Job link")} className={`min-w-0 flex-1 ${field}`} />
        {/* one blue button: this one until there is a box to check, then the one in the box */}
        <button type="submit" disabled={!!busy || !url.trim()} aria-busy={busy === "read"} className={`shrink-0 ${box === "none" ? btn.primary : btn.secondary}`}>{busy === "read" ? t("正在读…", "Reading…") : t("读取并检查", "Read and check")}</button>
      </form>
      {box === "none" && <button type="button" onClick={() => { setBox("paste"); setMine(null); setErr(null); }} className={`min-h-10 text-sm sm:min-h-0 ${btn.text}`}>{t("没有链接，直接贴 JD", "No link: paste the posting")}</button>}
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
          <p className="text-sm text-slate-600">{t("这个岗位已在岗位库里：", "This job is already in our pool:")}</p>
          <p className="font-medium break-words">{companyWord(t, known.company)} · {known.title}</p>
          {buttons}
        </div>
      )}
      {box !== "none" && !known && (
        <div className="space-y-3 rounded-lg border border-slate-200 p-4">
          {box === "read" && <p className="text-sm text-slate-600">{t("读到下面这些。请核对公司、职位和正文，不对就直接改。来源：", "This is what was read. Check the company, title and text, and edit anything that is wrong. Source: ")}<a href={link()} target="_blank" rel="noreferrer" className="break-all underline">{link()}</a></p>}
          {sign && <p className="text-sm text-amber-800" role="status">{t("读到的内容可能不是一个具体岗位（比如已下架或是列表页），请核对下面的正文再继续。", "What was read may not be one specific job (for example it was taken down, or it is a listing page). Check the text below before you go on.")}{sign.quote && <span className="mt-1 block text-xs">{t("触发的句子：", "Triggered by: ")}“{sign.quote}”</span>}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <input placeholder={noCompany ? t("公司名", "Company name") : linkedin ? t("公司（请填上）", "Company (please fill in)") : t("公司（选填）", "Company (optional)")} aria-label={t("公司", "Company")} aria-describedby={noCompany ? "no-company" : undefined} value={f.company} onChange={(e) => edit("company", e.target.value)}
                className={noCompany ? field.replace("border-slate-300 bg-white", "border-amber-500 bg-amber-50").replace("placeholder:text-slate-500", "placeholder:text-slate-600") : field} />
              {noCompany && <p id="no-company" data-no-company className="mt-1 text-sm text-amber-800">{t("没认出公司名，请填一下：写「为什么想加入」要用到。不知道也可以先空着。", "No company name was found. Please fill it in: the answer to \"Why this company?\" needs it. If you don't know it, leave it empty.")}</p>}
            </div>
            <div><input placeholder={linkedin ? t("职位（请填上）", "Job title (please fill in)") : t("职位（选填）", "Job title (optional)")} aria-label={t("职位", "Job title")} value={f.title} onChange={(e) => edit("title", e.target.value)} className={field} /></div>
          </div>
          <textarea ref={jd} rows={box === "read" ? 14 : 10} placeholder={t("JD 全文", "The full posting")} aria-label={t("JD 全文", "The full posting")} value={f.text} onChange={(e) => editText(e.target.value)} className={field} />
          {n < 200 && <p className="text-xs text-slate-500">{t(`至少 200 个字符（现在 ${n}）`, `At least 200 characters needed (now ${n})`)}</p>}
          {buttons}
        </div>
      )}
      {err && (
        <div className={boxes.error} role="alert">
          <p>{err.text}</p>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 empty:hidden">
            {err.links?.map((x) => <StepLink key={x.href} to={x} look={btn.secondarySm} />)}
            {err.retry && <button type="button" onClick={() => void (last === "read" ? read() : add(last))} disabled={!!busy} className={btn.secondarySm}>{t("再试一次", "Try again")}</button>}
            {err.save && !inSaved && last === "tailor" && <button type="button" onClick={() => void add("save")} disabled={!!busy} className={`min-h-10 sm:min-h-8 ${btn.text}`}>{t("先收藏", "Save it for now")}</button>}
          </div>
        </div>
      )}
      {added.length > 0 && (
        <ul data-added className="divide-y divide-slate-200 rounded-lg border border-slate-200">
          {added.map((a) => (
            <li key={`${a.cardId}:${a.how}`} className="px-4 py-3 text-sm">
              <p role="status" className="break-words text-slate-800">
                {a.how === "tailor" ? t("加好了：", "Added: ") : a.how === "save" ? t("已收藏：", "Saved: ") : t("这个你已经加过了：", "You already had this one: ")}
                <b className="font-medium">{[companyWord(t, a.company), a.title].filter(Boolean).join(" · ")}</b>
              </p>
              <div className="mt-2">
                {/* where to go on follows the job: undone here, it is nowhere to be followed */}
                <JobButtons locale={locale} quota={quota} job={{ cardId: a.cardId, stage: a.stage, auto: a.auto, saved: a.how === "save", company: a.company, title: a.title }}
                  after={(s) => {
                    const to = s.stage === "tailoring" || s.stage === "paused" || s.stage === "failed" ? ["/apply", t("看进度 →", "See progress →")]
                      : s.stage === "ready" ? ["/apply", t("去等待投递 →", "Go to Ready to apply →")]
                      : s.stage === "applied" ? ["/track", t("去投递跟进 →", "Go to Applications →")]
                      : s.saved ? ["/saved", t("去收藏夹 →", "Go to Saved jobs →")] : null;
                    return to && <Link href={to[0]} className={`inline-flex min-h-10 items-center sm:min-h-8 ${linkCls}`}>{to[1]}</Link>;
                  }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
