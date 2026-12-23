"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { companyWord } from "@/components/company";
import { MAIL_CHANGED } from "@/components/MailFailDialog";
import { box, btn } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { send } from "@/lib/labels";
import type { Proposal } from "@/lib/track-core";
import { dateLabel, dayOf, emailKind, evidenceText, hasDate, pickTitle, receiptQuestion, shortDate, stageAfter, stageName, without } from "./track-text";

// "这几封邮件要你选一下" (docs/specs/每天自动看邮件_设计.md section 3, DEC-013): an email that names one job changes it by itself;
// only the two kinds the program will not decide alone wait here. Which job, when the company has several; or whether to
// change a job the user set themselves after the email's day (or that would move backwards). One press decides; there is no
// second "yes / no" step. Each says what it rests on (the email's date and subject), and an answer can be taken back.

/** A confirmation email the program could not place is answered with one of the waiting jobs, "add as a new job" (NEW), or "don't record it". */
const NEW = "new" as const;
type Pick = number | typeof NEW | null;
type Answered = { p: Proposal; card: Pick };

/** stageAt: when each applied job's stage was last set (to say "you set it to Interview on 12/14"); tz: the user's time zone.
 *  inCard: drawn in the "To pick" tab of the card of updates (Updates.tsx): no box of its own, the tab names it. */
export function Proposals({ locale, proposals, today, stageAt, tz, inCard = false }: { locale: Locale; proposals: Proposal[]; today: string; stageAt: Record<number, string>; tz: string; inCard?: boolean }) {
  const t = tFor(locale);
  const router = useRouter();
  const [answered, setAnswered] = useState<Record<number, Answered>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<Record<number, string>>({});
  const [note, setNote] = useState("");   // what the last press did, said under the heading
  const head = useRef<HTMLHeadingElement>(null);

  // the ones the data still has, plus the ones just answered (they stay with their undo)
  const all = [...proposals.filter((p) => !answered[p.id]), ...Object.values(answered).map((a) => a.p)].sort((a, b) => a.id - b.id);
  if (all.length === 0 && !note) return inCard ? <p className="px-4 py-6 text-center text-sm text-slate-500" data-proposals-none>{t("没有要你选的邮件。", "No emails to pick for.")}</p> : null;
  const waiting = all.filter((p) => !answered[p.id]).length;
  const Heading = inCard ? "h3" : "h2";

  /** the code of a refusal: { reason } (newer answers) or { error } */
  const codeOf = (r: { code: string; data: Record<string, unknown> | null }) => (typeof r.data?.reason === "string" ? r.data.reason : r.code);
  const failText = (code: string) => code === "network" ? t("网络不通，请检查网络后再试一次。", "No connection. Check your network and try again.")
    : code === "moved_on" ? t("撤销不了：这之后又改过。", "Can't undo: it changed again since.")
    : t("没存上，请再试一次。", "Not saved. Please try again.");
  /** after a press the keyboard focus goes to the box's heading (its result is right under it), not to the top of the page */
  const focusHead = () => window.setTimeout(() => head.current?.focus({ preventScroll: true }), 80);
  /** the line at the top ("1 needs you to pick", "undone 1") reads the state again right away */
  const tellMail = () => window.dispatchEvent(new Event(MAIL_CHANGED));

  /** card: the job picked (confirm); null: "none of these" / "keep it" (dismiss). */
  async function answer(p: Proposal, card: Pick) {
    setBusy(p.id);
    setNote("");
    setErr((e) => ({ ...e, [p.id]: "" }));
    const r = await send(`/api/track/updates/${p.id}`, card === null ? { action: "dismiss" } : card === NEW ? { action: "confirm", create: true } : { action: "confirm", ...(p.card ? {} : { card }) });
    setBusy(null);
    if (!r.ok) {
      // picked already (another tab, or a second press): say so and show what the data has now
      if (codeOf(r) === "already_done") { setNote(t("这封已经选过了。", "This one was already picked.")); router.refresh(); tellMail(); focusHead(); return; }
      setErr((e) => ({ ...e, [p.id]: failText(r.code) }));
      return;
    }
    setAnswered((o) => ({ ...o, [p.id]: { p, card } }));
    router.refresh();
    tellMail();
    focusHead();
  }
  async function undo(p: Proposal) {
    setBusy(p.id);
    const r = await send<{ reopened?: boolean }>(`/api/track/updates/${p.id}`, { action: "undo" });
    setBusy(null);
    if (!r.ok) { setErr((e) => ({ ...e, [p.id]: failText(codeOf(r)) })); return; }
    setAnswered((o) => without(o, p.id));
    // "pick again" only when the answer says the email waits again for a pick
    setNote(r.data?.reopened === true ? t("已撤销，可以重新选。", "Undone. You can pick again.") : t("已撤销。", "Undone."));
    router.refresh();
    tellMail();
    focusHead();
  }

  return (
    <section id="confirm" data-proposals className={inCard ? "scroll-mt-32 text-sm" : `mt-5 scroll-mt-20 ${box.attention}`}>
      {/* in the card: a small line under the tab ("这 3 封邮件要你选一下" / "都选好了"); the keyboard lands here after a press */}
      <Heading ref={head} tabIndex={-1} className={inCard ? "mx-4 mt-3 rounded-sm text-xs font-medium text-slate-500 focus:outline-none focus-visible:outline-2 focus-visible:outline-blue-600"
        : "rounded-sm font-semibold focus:outline-none focus-visible:outline-2 focus-visible:outline-blue-600"}>{waiting > 0 ? pickTitle(t, waiting) : t("都选好了", "All done")}</Heading>
      {note && <p role="status" className={inCard ? "px-4 pt-2 text-amber-900" : "mt-1 text-amber-900"} data-proposals-note>{note}</p>}
      <ul className={inCard ? "divide-y divide-slate-100" : "mt-2 space-y-2"}>
        {all.map((p) => {
          const to = stageName(t, p.to_stage);
          const toZh = stageAfter(t, p.to_stage);   // "改成 offer": a space before a Latin word
          const kind = emailKind(t, p.to_stage);
          const edate = p.email_date ? shortDate(p.email_date, today) : "";
          const a = answered[p.id];
          if (a) {
            const picked = a.card !== null ? (p.card ?? p.candidates.find((c) => c.id === a.card)) : null;
            // which email it was: the company leads the line
            // "none of these" over jobs of several companies is not about one company: no name leads that line
            const several = new Set(p.candidates.map((c) => c.company.toLowerCase())).size > 1;
            const company = p.new_job ? p.new_job.company : p.card?.company ?? picked?.company ?? (a.card === null && several ? "" : p.candidates[0]?.company ?? "");
            const what = p.new_job ? (a.card === null ? t("没有记", "not recorded") : a.card === NEW ? t("已新建一条跟进", "added as a new job") : t(`已把「${picked?.title ?? ""}」标成已投`, `${picked?.title ?? ""} marked as applied`))
              : a.card === null ? (p.card ? t(`没改，还是「${stageName(t, p.card.stage)}」`, `Not changed; still ${stageName(t, p.card.stage)}`) : t("都不是，没改任何岗位", "None of these; no job was changed")) : picked && !p.card ? t(`已把「${picked.title}」改成${toZh}`, `${picked.title} changed to ${to}`) : t(`已改成${toZh}`, `changed to ${to}`);
            return (
              <li key={p.id} role="status" className={inCard ? "bg-emerald-50/50 px-4 py-2.5 text-slate-700" : "rounded-md border border-amber-200 bg-white px-3 py-2 text-slate-700"} data-proposal-answered={p.id}>
                {company ? t(`${company}：${what}`, `${company}: ${what}`) : what}
                {" · "}<button type="button" disabled={busy !== null} onClick={() => undo(p)} className={btn.text}>{t("撤销", "Undo")}</button>
                {err[p.id] && <span className="ml-2 text-rose-700">{err[p.id]}</span>}
              </li>
            );
          }
          const companies = [...new Set(p.candidates.map((c) => c.company.toLowerCase()))];
          let question: string;
          // a job saved with no company name: "No company given", never the stored mark (components/company.ts)
          const cn = p.card ? companyWord(t, p.card.company) : "";
          if (p.new_job) question = receiptQuestion(t, p.new_job, p.candidates.length);
          else if (!p.card)
            question = companies.length === 1
              ? t(`${p.candidates[0].company} 的邮件像是${kind}，这家你投了 ${p.candidates.length} 个，是哪一个？`,
                `${p.candidates[0].company} sent what looks like ${kind}. You applied to ${p.candidates.length} jobs there. Which one?`)
              : p.candidates.length > 0
                // the email names no company the user applied to, but some of their jobs may fit: those are the choices
                ? t(`有一封邮件像是${kind}，但看不出是哪家公司的。下面这几个你投过的岗位里，哪一个是？`,
                  `An email looks like ${kind}, but it doesn't say which company it is from. Which of these jobs you applied to is it about?`)
                : t(`有一封邮件像是${kind}，但发信的公司不在你投过的岗位里（可能是猎头或母公司）。是哪一个？`,
                  `An email looks like ${kind}, but its sender isn't among the companies you applied to (maybe a recruiter or a parent company). Which job?`);
          else if (p.user_changed) {
            const mine = stageAt[p.card.id] ? shortDate(dayOf(stageAt[p.card.id], tz), today) : "";
            question = t(`${cn}：你${mine ? ` ${mine} ` : ""}自己改成了「${stageName(t, p.card.stage)}」，${edate ? `${edate} 的` : ""}邮件看着像${kind}。`,
              `${cn}: you set it to ${stageName(t, p.card.stage)}${mine ? ` on ${mine}` : ""}; the email${edate ? ` of ${edate}` : ""} looks like ${kind}.`);
          } else if (p.regress)
            question = t(`${cn}：现在是「${stageName(t, p.card.stage)}」，${edate ? `${edate} 的` : ""}邮件看着像${kind}，改了会往回退。`,
              `${cn}: it is at ${stageName(t, p.card.stage)} now; the email${edate ? ` of ${edate}` : ""} looks like ${kind}, which would move it back.`);
          else
            question = t(`${cn} · ${p.card.title}：${stageName(t, p.card.stage)} → ${to}`, `${cn} · ${p.card.title}: ${stageName(t, p.card.stage)} → ${to}`);
          return (
            <li key={p.id} data-proposal={p.id} className={inCard ? "px-4 py-3 text-slate-800" : "rounded-md border border-amber-200 bg-white p-3 text-slate-800"}>
              <p className="break-words">{question}</p>
              {p.card && (p.user_changed || p.regress) && <p className="mt-0.5 break-words text-slate-600">{p.card.title}</p>}
              {/* the email is older than the day the user applied: it may be about another application */}
              {p.before_applied && (
                <p className="mt-0.5 break-words text-slate-600" data-proposal-why="before_applied">{t("这封邮件比你投这个岗位还早，可能是别的投递，所以没有自动改，请你确认。",
                  "This email is older than the day you applied to this job, so it may be about another application. It was not applied by itself; please confirm.")}</p>
              )}
              {/* a second reading of an email already on record that came out different: say so, short */}
              {p.why === "reread_stage" && p.why_stage && (
                <p className="mt-0.5 break-words text-slate-600" data-proposal-why="reread_stage">{t(`这封信上次读成「${stageName(t, p.why_stage)}」，这次读成「${toZh}」。`,
                  `This email read as ${stageName(t, p.why_stage)} last time, and as ${to} this time.`)}</p>
              )}
              {p.why === "reread_job" && (() => {
                // the job it matched last time, when the answer carries it (why_job); else the general words
                const was = (p as Proposal & { why_job?: { company?: string | null; title?: string | null } | null }).why_job;
                const name = was ? [was.company, was.title].filter(Boolean).join(" · ") : "";
                return (
                  <p className="mt-0.5 break-words text-slate-600" data-proposal-why="reread_job">{name
                    ? t(`这封信上次对上的是 ${name}，这次对上的不一样。`, `Last time this email matched ${name}; this time it matched a different job.`)
                    : t("这封信上次对上的是另一个岗位，这次对上的不一样。", "This email matched another job last time, and a different one this time.")}</p>
                );
              })()}
              <p className={`mt-1 break-words ${inCard ? "text-xs leading-5 text-slate-500" : "text-slate-600"}`}>
                {p.source === "ai_chat" ? t("你在对话里告诉 AI 的", "What you told your AI") + (p.summary ? ` · “${p.summary}”` : "") : evidenceText(t, p, today)}
              </p>
              {p.due_on && hasDate(p.to_stage) && (
                <p className="mt-1 text-slate-600">{t(`${dateLabel(t, p.to_stage)}：${shortDate(p.due_on, today)}（AI 从邮件里看到的，之后可以改）`,
                  `${dateLabel(t, p.to_stage)}: ${shortDate(p.due_on, today)} (your AI found it in the email; you can change it after)`)}</p>
              )}
              <div role="group" aria-label={question} className="mt-2 flex flex-wrap items-center gap-2">
                {p.card ? (
                  <>
                    <button type="button" disabled={busy !== null} aria-busy={busy === p.id} onClick={() => answer(p, p.card!.id)} className={btn.secondarySm}>{t(`改成${toZh}`, `Change to ${to}`)}</button>
                    <button type="button" disabled={busy !== null} onClick={() => answer(p, null)} className={btn.secondarySm}>{t("不改", "Keep it")}</button>
                  </>
                ) : (
                  <>
                    {p.candidates.map((c) => (
                      <button key={c.id} type="button" disabled={busy !== null} onClick={() => answer(p, c.id)} className={`${btn.secondarySm} max-w-full break-words`}>
                        {companies.length === 1 ? c.title : `${companyWord(t, c.company)} · ${c.title}`}</button>
                    ))}
                    {p.new_job && (
                      <button type="button" disabled={busy !== null} data-proposal-new onClick={() => answer(p, NEW)} className={btn.secondarySm}>{t("新建一条跟进", "Add as a new job")}</button>
                    )}
                    <button type="button" disabled={busy !== null} onClick={() => answer(p, null)} className={btn.secondarySm}>{p.new_job ? t("不用记", "Don't record it") : t("都不是", "None of these")}</button>
                  </>
                )}
                {busy === p.id && <span role="status" className="text-slate-600">{t("正在存…", "Saving…")}</span>}
              </div>
              {err[p.id] && <p className="mt-1 text-rose-700" role="alert">{err[p.id]}</p>}
            </li>
          );
        })}
      </ul>
      {!inCard && <p className="mt-3 text-sm text-amber-900">{t("拿不准就去邮箱按日期和标题找到那封信看一眼。选了也能撤销。", "Not sure? Find the email by its date and subject and take a look. You can undo a choice.")}</p>}
    </section>
  );
}
