"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { companyWord } from "@/components/company";
import { tFor, type Locale } from "@/lib/i18n";
import { send } from "@/lib/labels";
import type { Proposal } from "@/lib/track-core";
import { dateLabel, evidenceText, hasDate, shortDate, stageAfter, stageName, without } from "./track-text";

// "待你确认" (docs/specs/投递跟进_设计.md section 5): what the user's own AI read in their email and handed in. Nothing changes
// until the user presses "Yes"; "No" changes nothing. Each says what it rests on (DEC-007: the email's date, its subject,
// the AI's one sentence), so the user can find the email and look. An answer can be taken back until the user answers the next one.

type Answered = { p: Proposal; yes: boolean };

export function Proposals({ locale, proposals, today }: { locale: Locale; proposals: Proposal[]; today: string }) {
  const t = tFor(locale);
  const router = useRouter();
  const [answered, setAnswered] = useState<Record<number, Answered>>({});
  const [busy, setBusy] = useState<number | null>(null);
  const [err, setErr] = useState<Record<number, string>>({});
  const [pick, setPick] = useState<Record<number, number>>({});

  // the ones the data still has, plus the ones just answered (they stay a moment with their undo)
  const all = [...proposals.filter((p) => !answered[p.id]), ...Object.values(answered).map((a) => a.p)].sort((a, b) => a.id - b.id);
  if (all.length === 0) return null;
  const waiting = all.filter((p) => !answered[p.id]).length;

  const failText = (code: string) => code === "network" ? t("网络不通，请检查网络后再试一次。", "No connection. Check your network and try again.")
    : code === "pick_card" ? t("先选是哪个岗位", "Pick the job first")
    : code === "moved_on" ? t("撤销不了：这之后又改过。", "Can't undo: it changed again since.")
    : t("没存上，请再试一次。", "Not saved. Please try again.");

  async function answer(p: Proposal, yes: boolean) {
    setBusy(p.id);
    setErr((e) => ({ ...e, [p.id]: "" }));
    const r = await send(`/api/track/updates/${p.id}`, yes ? { action: "confirm", ...(p.card ? {} : { card: pick[p.id] }) } : { action: "dismiss" });
    setBusy(null);
    if (!r.ok) { setErr((e) => ({ ...e, [p.id]: failText(r.code) })); return; }
    // the answer and its undo stay until the user answers the next one (or leaves the page), not a few seconds
    setAnswered({ [p.id]: { p, yes } });
    router.refresh();
  }
  async function undo(p: Proposal) {
    setBusy(p.id);
    const r = await send(`/api/track/updates/${p.id}`, { action: "undo" });
    setBusy(null);
    if (!r.ok) { setErr((e) => ({ ...e, [p.id]: failText(r.code) })); return; }
    setAnswered((o) => without(o, p.id));
    router.refresh();
  }

  return (
    <section id="confirm" data-proposals className="mt-5 scroll-mt-20 rounded-lg border border-blue-200 bg-blue-50 p-4 text-sm text-slate-800">
      <h2 className="font-semibold">{waiting > 0 ? t(`待你确认（${waiting}）`, `To confirm (${waiting})`) : t("都确认完了", "All answered")}</h2>
      <p className="mt-0.5 text-slate-700">{t("你的 AI 读了你的邮件，觉得下面这些岗位有新进展。你点「对」才会改，点「不对」什么都不改。",
        "Your AI read your email and thinks these jobs have news. Nothing changes until you press \"Yes\".")}</p>
      <ul className="mt-3 space-y-2">
        {all.map((p) => {
          const to = stageName(t, p.to_stage);
          const toZh = stageAfter(t, p.to_stage);   // "改成 offer": a space before a Latin word
          const a = answered[p.id];
          if (a)
            return (
              <li key={p.id} role="status" className="rounded-md border border-slate-200 bg-white px-3 py-2 text-slate-700">
                {a.yes ? t(`已改成${toZh}`, `Changed to ${to}`) : t("已忽略", "Ignored")} · <button type="button" disabled={busy !== null} onClick={() => undo(p)} className="underline disabled:opacity-40">{t("撤销", "Undo")}</button>
                {err[p.id] && <span className="ml-2 text-rose-700">{err[p.id]}</span>}
              </li>
            );
          const companies = [...new Set(p.candidates.map((c) => c.company.toLowerCase()))];
          const needPick = !p.card && !pick[p.id];
          return (
            <li key={p.id} data-proposal={p.id} className="rounded-md border border-slate-200 bg-white p-3">
              {p.card ? (
                <>
                  <p className="font-medium break-words">{companyWord(t, p.card.company)} · {p.card.title}</p>
                  <p className="mt-0.5">{stageName(t, p.card.stage)} → <b>{to}</b></p>
                </>
              ) : (
                <>
                  <p className="font-medium">{t("不确定是哪个岗位", "Not sure which job")}</p>
                  <p className="mt-0.5">{companies.length === 1
                    ? t(`${p.candidates[0].company} 发来的邮件：改成${toZh}`, `Email from ${p.candidates[0].company}: change to ${to}`)
                    : t(`一封邮件：改成${toZh}`, `An email: change to ${to}`)}</p>
                </>
              )}
              <p className="mt-1 break-words text-slate-600">
                {p.source === "ai_chat" ? t("你在对话里告诉 AI 的", "What you told your AI") + (p.summary ? ` · “${p.summary}”` : "") : evidenceText(t, p, today)}
              </p>
              {p.due_on && hasDate(p.to_stage) && (
                <p className="mt-1 text-slate-600">{t(`${dateLabel(t, p.to_stage)}：${shortDate(p.due_on, today)}（AI 从邮件里看到的，点「对」后可以改）`,
                  `${dateLabel(t, p.to_stage)}: ${shortDate(p.due_on, today)} (your AI found it in the email; you can change it after)`)}</p>
              )}
              {p.regress && p.card && (
                <p className="mt-1 text-amber-800">{t(`注意：这会把「${stageName(t, p.card.stage)}」改回「${to}」`, `Note: this moves it back from ${stageName(t, p.card.stage)} to ${to}`)}</p>
              )}
              {!p.card && (
                <fieldset className="mt-2">
                  <legend className="text-slate-700">{companies.length === 1
                    ? t(`这家你投了 ${p.candidates.length} 个，是哪一个？`, `You applied to ${p.candidates.length} jobs here. Which one?`)
                    : t("在你投过的岗位里没找到这家公司。可能是猎头或母公司发的，选一个，或者点「不对」。",
                        "This company isn't among the jobs you applied to. It may be a recruiter or a parent company: pick a job, or press \"No\".")}</legend>
                  <div className="mt-1 flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:gap-x-5">
                    {p.candidates.map((c) => (
                      <label key={c.id} className="flex items-center gap-2">
                        <input type="radio" name={`pick-${p.id}`} checked={pick[p.id] === c.id} onChange={() => setPick((x) => ({ ...x, [p.id]: c.id }))} />
                        <span className="break-words">{companies.length === 1 ? c.title : `${companyWord(t, c.company)} · ${c.title}`}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button type="button" disabled={busy !== null || needPick} onClick={() => answer(p, true)}
                  className="rounded-md bg-blue-700 px-3 py-1.5 text-white hover:bg-blue-800 disabled:opacity-40">{busy === p.id ? "…" : t(`对，改成${toZh}`, `Yes, change to ${to}`)}</button>
                <button type="button" disabled={busy !== null} onClick={() => answer(p, false)}
                  className="rounded-md border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-50 disabled:opacity-40">{t("不对", "No")}</button>
                {needPick && <span className="text-xs text-slate-500">{t("先选是哪个岗位", "Pick the job first")}</span>}
              </div>
              {err[p.id] && <p className="mt-1 text-rose-700" role="alert">{err[p.id]}</p>}
            </li>
          );
        })}
      </ul>
      <p className="mt-3 text-xs text-slate-600">{t("拿不准就去邮箱按日期和标题找到那封信看一眼。", "Not sure? Find the email by its date and subject and take a look.")}</p>
    </section>
  );
}
