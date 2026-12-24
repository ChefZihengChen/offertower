import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { applied, jobOf, savedList, STALE_PACK, toApply, type CardRow } from "@/lib/cards";
import { getT } from "@/lib/locale";
import { titled } from "@/lib/page-title";
import { quotaOf } from "@/lib/quota";
import { realCompany } from "@/components/company";
import { AppliedToday } from "@/components/Quota";
import { box, btn, empty, focusRing, link, page } from "@/components/ui";
import { applySig } from "@/lib/queue";
import { LiveRefresh } from "./LiveRefresh";
import { ReadyList, type ReadyJob } from "./ReadyList";
import { StartArea } from "./StartArea";
import { TailoringBlock, type MakingJob } from "./TailoringBlock";
import { applyAuth } from "@/lib/apply-auth";
import { one, q } from "@/lib/db";
import { factsOnFile, getProfile, stamp } from "@/lib/feed";
import { toLook, toLookAt } from "@/components/FormQuestions";
import { onlyToLook } from "@/components/stage-text";
import { answersNow } from "./form-pack";
import { applyUrl, type Form } from "@/lib/form";
import { headerProblem, issuesNow } from "@/lib/resume";
import { aiTools } from "@/lib/tailor-run";
import type { Issue, Resume } from "@/lib/types";
import { skillsIn } from "@/lib/vocab";
import { DailyAsk } from "@/components/DailyAsk";
import { SayPick } from "@/components/SayPick";
import { clockOf, track } from "@/lib/track";

// "等待投递": what the user's AI is tailoring now, and the finished jobs, ready to be sent. A job only marked in a chat is in
// the saved list; once applied, a job moves to "投递跟进" (/track): one line at the bottom points there.
/** What the page says when "Submitted, next" has gone through the finished jobs: the ones still here are the ones skipped. */
const doneText = (t: (zh: string, en: string) => string, skipped: number, making: number) => {
  const ai = making > 0 ? t(`还有 ${making} 份在定制。`, `${making} still being tailored.`) : "";
  if (skipped > 0) return t(`还有 ${skipped} 份写好了还没投（你跳过的）。`, `${skipped} ready but not sent yet (the ones you skipped).`) + (ai ? " " + ai : "");
  return t("写好的都投完了。", "All ready jobs are sent.") + (ai ? " " + ai : "");
};

const hasRealJobs = async () => !!(await one("select 1 as k from jobs where status = 'open' and ats <> 'sample' limit 1"));
const webLink = (u: string | null | undefined) => (u && /^https?:\/\//i.test(u) ? u : null);

export const generateMetadata = () => titled("等待投递", "Ready to apply");
export default async function ApplyList({ searchParams }: PageProps<"/apply">) {
  const user = await requireUser();
  const { locale, t } = await getT();
  const [list, done, quota, ask, ai, saved, p, onFile, forms] = await Promise.all([toApply(user.id), applied(user.id), quotaOf(user.id), clockOf(user.id).then((c) => track.askToday(user.id, c)), aiTools(user.id), savedList(user.id), getProfile(user.id), factsOnFile(user.id),
    // look: the answers to be read first, as the job's own page marks them: the short ones with "check", the form's written ones that fell back to the user's words
    q<{ id: number; mode: string; resume: Resume; issues: Issue[]; stale: boolean; at: string; ats: Form["ats"] | null; board: string; job_id: string; look: number; done: string }>(`select p.card_id::int as id, p.mode, p.resume, p.issues, (${STALE_PACK}) as stale, ${stamp("p.updated_at")} as at,
            ${stamp("coalesce(c.prep_done, p.updated_at)")} as done, p.form->>'ats' as ats, p.form->>'board' as board, p.form->>'job_id' as job_id,
            (select count(*) from jsonb_array_elements(p.answers) a where a->>'check' = 'true' and coalesce(a->>'value', '') <> '')::int
          + (select count(*) from form_drafts d cross join jsonb_array_elements(d.answers) a where d.card_id = p.card_id and a->>'fallback' = 'true' and coalesce(a->>'answer', '') <> ''
                and exists (select 1 from jsonb_array_elements(p.form->'questions') x where x->>'id' = a->>'id' and x->'options'->0 is null))::int as look
       from packs p join cards c on c.id = p.card_id where p.user_id = $1 and c.decision = 'want' and c.applied_at is null`, [user.id])]);
  const finished = (await searchParams).done === "1";
  const auth = applyAuth(p?.onboarding), noHeader = !!headerProblem(p?.resume_header ?? {});
  const formOf = new Map(forms.flatMap((f) => (f.ats ? [[f.id, applyUrl(f.ats, f.board, f.job_id)] as const] : [])));
  const lookOf = new Map(forms.map((f) => [f.id, f.look]));
  const wrongOf = new Map(forms.filter((f) => f.mode === "agent").map((f) => [f.id, issuesNow(f, onFile, p, { skillsIn })]));
  // the answers of the ones whose profile changed under them: do they hold too?
  const oldAnswers = new Map(await Promise.all(forms.filter((f) => f.mode === "agent" && f.stale).map(async (f) => [f.id, await answersNow(user.id, f.id)] as const)));
  for (const [id, a] of oldAnswers) if (a) lookOf.set(id, a.answers.filter(toLook).length + toLookAt(a.form));
  const opened = (at: string | null) => at && new Date(at).toLocaleDateString(locale === "en" ? "en-US" : "zh-CN", { month: "numeric", day: "numeric", timeZone: p?.timezone ?? undefined });
  const base = (c: CardRow) => {
    const j = jobOf(c);
    return { cardId: c.id, jobKey: c.job_key, stage: c.stage, auto: c.auto, saved: !!c.saved_at, company: realCompany(j.company), title: j.title ?? "", posting: webLink(j.url) };
  };
  const making: MakingJob[] = list.filter((c) => c.stage === "tailoring" || c.stage === "paused" || c.stage === "failed").map(base);
  const ready: ReadyJob[] = list.filter((c) => c.stage === "ready" || c.stage === "closed").map((c) => ({ ...base(c), id: c.id, closed: c.stage === "closed", written: c.ai === "review", made: c.ai === "review",
    form: formOf.get(c.id) ?? null, by: c.apply_by ?? "other", auth, sample: c.job?.ats === "sample", issues: !!wrongOf.get(c.id)?.length, wrong: wrongOf.get(c.id)?.length ?? 0, maybe: onlyToLook(wrongOf.get(c.id) ?? []), noHeader, look: c.ai === "review" ? lookOf.get(c.id) ?? 0 : 0, stale: c.stale, fits: !wrongOf.get(c.id)?.length && !oldAnswers.get(c.id)?.outdated, opened: opened(c.apply_clicked) }));
  // newest materials first (Zane 2026-12-23): the one finished last is on top; the list, "open the first 5" and the batch take this order.
  // prep_done = when the AI handed the materials in (the pack's own time for an older one); same time: the newer card first.
  const doneOf = new Map(forms.map((f) => [f.id, f.done]));
  ready.sort((a, b) => (doneOf.get(b.cardId) ?? "").localeCompare(doneOf.get(a.cardId) ?? "") || b.cardId - a.cardId);
  const open = ready.filter((j) => !j.closed);
  // the jobs a batch may hold, by card: those on the list and the latest applied ones (a batch keeps its sent rows)
  const names = Object.fromEntries([...list, ...done.slice(0, 40)].map((c) => {
    const j = jobOf(c);
    return [c.id, { company: realCompany(j.company) || j.title || "", title: j.title ?? "", applied: !!c.applied_at }];
  }));
  const nothing = making.length === 0 && ready.length === 0;
  // the sentence for the user's AI: only with a finished profile and real jobs to pick from; the number is only an example, the user says their own
  const pickN = nothing && p?.onboarded_at && (await hasRealJobs()) ? 3 : 0;
  return (
    <div className={page.work}>
      <LiveRefresh sig={applySig(list, done.length)} />
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <h1 className="text-xl font-semibold">{t("等待投递", "Ready to apply")}</h1>
        <AppliedToday locale={locale} quota={quota} className="text-sm sm:ml-auto" />
      </div>
      <div className="mt-4"><DailyAsk locale={locale} ask={ask} /></div>
      {finished && <p data-queue-done className={`mt-4 ${box.success}`} role="status">{doneText(t, open.length, making.length)} {t("投了的都在「投递跟进」里。", "Everything you sent is in Applications.")}</p>}
      <TailoringBlock locale={locale} jobs={making} quota={quota} tool={ai.tool} found={ai.found} />
      <section className="mt-6" aria-labelledby="ready-title">
        {/* always there: an open batch is shown also when its last job has left the list */}
        <StartArea locale={locale} auth={auth} noHeader={noHeader} ready={open.map((j) => ({ id: j.id, by: j.issues ? "other" : j.by }))} names={names} />
        <ReadyList locale={locale} jobs={ready} quota={quota} ai={ai.tool?.name ?? null} />
      </section>
      {making.length > 0 && open.length === 0 && <p className="text-sm text-slate-600">{t("写好一份，这里就会多一份。", "Each one that is finished shows up here.")}</p>}
      {nothing && !finished && (
        <div className={`mt-6 ${empty.frame}`} data-apply-empty>
          <p className={empty.title}>{t("还没有等待投递的岗位", "Nothing ready to apply yet")}</p>
          <p className={empty.text}>{t("看到合适的岗位，点【定制材料】。写好后会出现在这里。", "Press \"Tailor materials\" on a job you like; it shows up here when done.")}</p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-sm">
            {saved.length > 0 ? <Link href="/saved" className={btn.primary}>{t(`去收藏夹（${saved.length} 个）`, `Go to Saved jobs (${saved.length})`)}</Link>
              : <Link href="/library" className={btn.primary}>{t("去岗位库", "Go to the job library")}</Link>}
            {saved.length > 0 && <Link href="/library" className={link}>{t("去岗位库", "Go to the job library")}</Link>}
            <Link href="/add" className={link}>{t("贴链接", "Add a job")}</Link>
          </div>
          <SayPick locale={locale} n={pickN} />
        </div>
      )}
      {done.length > 0 && (
        <Link href="/track" data-to-track className={`mt-6 block rounded-lg border border-slate-200 px-4 py-3 text-sm text-slate-700 hover:bg-slate-50 ${focusRing}`}>
          {t(`已投 ${done.length} 个，之后的测评、面试、结果在「投递跟进」里记 →`, `${done.length} applied. Track tests, interviews and results in Applications →`)}
        </Link>
      )}
    </div>
  );
}
