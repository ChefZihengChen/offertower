"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { shortDate, without } from "@/app/track/track-text";
import { companyWord } from "@/components/company";
import { btn, focusRing, link } from "@/components/ui";
import { tFor, type Locale } from "@/lib/i18n";
import { errorText, send } from "@/lib/labels";

// "这几个投了吗？" once a day (docs/specs/投递跟进_设计.md section 4): the jobs whose application page the user opened before
// today and never marked applied. The same box on the job library, Ready to apply and Applications; answered or closed on one of them,
// it is gone from all three for the day (api/track/ask). "Applied" dates the job the day the page was opened.

export type AskCard = { id: number; company: string; title: string; clicked_on: string };
export type Ask = { day: string; closed: boolean; cards: AskCard[]; more: number };
type Said = "yes" | "no";

export function DailyAsk({ locale, ask: fromServer }: { locale: Locale; ask: Ask | null }) {
  const t = tFor(locale);
  // the jobs as first asked: a refresh after an answer must not take the answered row (and its undo) away
  const [ask] = useState(fromServer);
  const router = useRouter();
  const [said, setSaid] = useState<Record<number, Said>>({});
  const [gone, setGone] = useState(false);
  const [busy, setBusy] = useState<number | "all" | null>(null);
  const [pressed, setPressed] = useState<Said>("yes");   // which of a row's two buttons says "Saving…"
  const [err, setErr] = useState("");
  if (!ask || ask.closed || ask.cards.length === 0 || gone) return null;
  const cards = ask.cards;
  const left = cards.filter((c) => !said[c.id]);
  const yes = cards.filter((c) => said[c.id] === "yes").length;
  const done = left.length === 0;
  const one = cards.length === 1;
  const saving = t("正在记…", "Saving…");

  async function post(body: Record<string, unknown>, url = "/api/track/ask") {
    setErr("");
    const r = await send(url, body);
    if (!r.ok) setErr(r.code === "network" ? t("网络不通，请检查网络后再试一次。", "No connection. Check your network and try again.")
      : r.code === "cannot_undo" ? t("撤销不了：这之后它的状态又改过了。要改，去「投递跟进」里点开这个岗位。", "Can't undo: its status changed again since. To change it, open the job in Applications.")
      : errorText(locale, r.code));
    return r.ok;
  }
  async function answer(c: AskCard, applied: boolean) {
    setPressed(applied ? "yes" : "no");
    setBusy(c.id);
    const ok = await post({ action: "answer", card: c.id, applied });
    setBusy(null);
    if (!ok) return;
    const next = { ...said, [c.id]: (applied ? "yes" : "no") as Said };
    setSaid(next);
    // every job answered: the box does not come back today, here or on the other two pages
    if (cards.every((x) => next[x.id])) await post({ action: "close" });
    router.refresh();
  }
  async function undo(c: AskCard) {
    setBusy(c.id);
    const ok = said[c.id] === "yes" ? await post({ action: "undo_yes", card: c.id }) : await post({ action: "undo_no", card: c.id });
    setBusy(null);
    if (!ok) return;
    setSaid((o) => without(o, c.id));
    router.refresh();
  }
  async function none() {
    setBusy("all");
    const ok = await post({ action: "none" });
    setBusy(null);
    if (!ok) return;
    setSaid(Object.fromEntries(cards.map((c) => [c.id, said[c.id] ?? "no"])));
    router.refresh();
  }
  async function close() {
    setBusy("all");
    const ok = await post({ action: "close" });
    setBusy(null);
    if (ok) setGone(true);
  }

  // every answer stays in its row with "Undo" (a "no" fades); the box is not folded away under the user's pointer
  return (
    <section data-daily-ask={done ? "done" : ""} className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm text-slate-800" aria-labelledby="daily-ask-title">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id="daily-ask-title" className="font-semibold">
            {cards.length === 1 ? t("这个你投了吗？", "Did you apply to this one?") : t(`这 ${cards.length} 个你投了吗？`, `Did you apply to these ${cards.length}?`)}
          </h2>
          <p className="mt-0.5 text-slate-600">
            {one ? t("你之前点开过它的申请页，还没标「已投」。", "You opened its application page but haven't marked it applied.")
              : t("你之前点开过这几个岗位的申请页，还没标「已投」。", "You opened their application pages but haven't marked them applied.")}
          </p>
        </div>
        <button type="button" onClick={close} disabled={busy !== null} aria-label={t("今天不问了", "Not today")} title={t("今天不问了", "Not today")}
          className={`-mr-1 -mt-2.5 inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-lg leading-none text-slate-500 hover:bg-slate-200 hover:text-slate-800 disabled:opacity-50 sm:-mt-1.5 sm:h-8 sm:w-8 ${focusRing}`}>×</button>
      </div>
      <ul className="mt-3 divide-y divide-slate-200 rounded-md border border-slate-200 bg-white">
        {cards.map((c) => {
          const s = said[c.id];
          const on = shortDate(c.clicked_on, ask.day);
          return (
            <li key={c.id} data-ask-row={c.id} data-said={s ?? ""} className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2 ${s === "no" ? "bg-slate-50 text-slate-400" : ""}`}>
              <span className="min-w-0 flex-1 basis-56 break-words"><b className="font-medium">{companyWord(t, c.company)}</b> · {c.title}</span>
              {s === "yes" ? (
                <span role="status" className="text-emerald-800">{t(`记为 ${on} 投的`, `Marked applied on ${on}`)} · <button type="button" disabled={busy !== null} onClick={() => undo(c)} className={btn.text}>{t("撤销", "Undo")}</button></span>
              ) : s === "no" ? (
                <span role="status" className="text-slate-500">{t("好，没投，岗位还留着。", "OK, not applied. The job stays where it was.")} · <button type="button" disabled={busy !== null} onClick={() => undo(c)} className={btn.text}>{t("撤销", "Undo")}</button></span>
              ) : (
                <span className="ml-auto flex items-center gap-2">
                  <span className="text-xs text-slate-500">{t(`${on} 点开`, `Opened ${on}`)}</span>
                  <button type="button" disabled={busy !== null} aria-busy={busy === c.id && pressed === "yes"} onClick={() => answer(c, true)}
                    className={btn.primarySm}>{busy === c.id && pressed === "yes" ? saving : t("投了", "Applied")}</button>
                  <button type="button" disabled={busy !== null} aria-busy={busy === c.id && pressed === "no"} onClick={() => answer(c, false)}
                    className={btn.secondarySm}>{busy === c.id && pressed === "no" ? saving : t("没投", "Didn't apply")}</button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {done ? (
        <p role="status" className="mt-3 text-emerald-900">
          {yes > 0
            ? <Link href="/track" className="underline">{t(`好了，${yes} 个记进了投递跟进 →`, `Done. ${yes} added to Applications →`)}</Link>
            : one ? t("好了，岗位还留着。", "Done. The job stays where it was.")
            : t("好了，这些岗位都还留着。", "Done. The jobs stay where they were.")}
        </p>
      ) : (
      <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1">
        {/* with one job "None of them" would say the same as that row's "Didn't apply" */}
        {!one && <button type="button" disabled={busy !== null} aria-busy={busy === "all"} onClick={none} className={btn.secondarySm}>{busy === "all" ? saving : t("都没投", "None of them")}</button>}
        <span className="text-slate-600">{one ? t("投了的话，会记进「投递跟进」。", "If you applied, it goes to Applications.") : t("投了的会记进「投递跟进」。", "The ones you applied to go to Applications.")}</span>
        {ask.more > 0 && <Link href="/apply" className={link}>{t(`还有 ${ask.more} 个，在「等待投递」里看`, `${ask.more} more in Ready to apply`)}</Link>}
      </div>
      )}
      {err && <p className="mt-2 text-rose-700" role="alert">{err}</p>}
    </section>
  );
}
