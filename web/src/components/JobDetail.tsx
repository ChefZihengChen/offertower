// Everything a card shows, top to bottom (PRD F10: "从匹配分开始都要展示，顺序以后定"). A plain component: used inside
// the job library's rows (client) and on server pages alike. The order and look here are a first cut; presentation comes later.
import { cleanCompany, payFields, payIn, payLine, type CustomPay } from "@/app/add/posting";
import { companyWord } from "@/components/company";
import { listedOn, SourceNote } from "@/components/JobSource";
import { SampleTag } from "@/components/TailorAll";
import type { Locale } from "@/lib/i18n";
import { pick, tFor } from "@/lib/i18n";
import { daysAgo, DEGREE, EMPLOYMENT, FUNCTION, lab, OPT_TAG, optWelcome, pay, SENIORITY, SPONSOR, TONE_CLASS, WORKPLACE } from "@/lib/labels";
import { placeText } from "@/lib/place";
import { curveScore } from "@/lib/score-curve";
import type { CustomJob, Job, SponsorDetail } from "@/lib/types";

export function SponsorBadge({ status, locale }: { status: string | null | undefined; locale: Locale }) {
  const s = SPONSOR[status ?? ""];
  if (!s) return null;
  return <span title={s.hint[locale]} className={`rounded px-1.5 py-0.5 text-xs ring-1 ring-inset ${TONE_CLASS[s.tone]}`}>{s[locale]}</span>;
}

/** The evidence behind a sponsorship status: the JD sentence, or the filings by fiscal year with source and years. */
export function SponsorEvidence({ status, detail, quote, locale }: { status: string | null; detail: SponsorDetail | null; quote?: string | null; locale: Locale }) {
  const t = tFor(locale);
  const s = SPONSOR[status ?? ""];
  const q = quote ?? detail?.jd_quote;
  const years = Object.entries(detail?.approvals_by_year ?? {}).sort(([a], [b]) => a.localeCompare(b));
  const src = detail?.sources?.map((x) => `${x.source} ${x.years}`).join("; ");
  return (
    <div className="space-y-1.5 text-sm">
      {s && <p className="text-slate-600">{s.hint[locale]}</p>}
      {q && <blockquote className="border-l-2 border-slate-300 pl-2 text-slate-700">“{q}”{detail?.jd_read_by === "rules" && <span className="ml-1 text-xs text-slate-500">{t("（规则读的，可能有误）", "(read by rules, may be wrong)")}</span>}</blockquote>}
      {detail?.export_license && (
        <p className="rounded bg-amber-50 px-2 py-1 text-amber-900">
          {t("出口管制：原帖说部分国籍的申请人可能需要美国政府的出口许可（中国等国家常在其中），录用可能取决于许可能否批下来。投之前留意。",
             "Export control: the posting says applicants of some nationalities may need a US export license; an offer may depend on it.")}
          {detail.export_quote && detail.export_quote !== q && <span className="mt-1 block text-xs text-amber-800">“{detail.export_quote}”</span>}
        </p>
      )}
      {detail?.employer && (
        <div className="text-slate-600">
          <span>{t("公开数据里的申报名：", "Filed as: ")}{detail.employer}</span>
          {years.length > 0 && (
            <ul className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
              {years.map(([y, v]) => (
                <li key={y}>FY{y}: {t("批准", "approved")} {(v.initial_approval ?? 0) + (v.continuing_approval ?? 0)}</li>
              ))}
            </ul>
          )}
          {src && <p className="mt-0.5 text-xs text-slate-500">{t("来源：", "Source: ")}{src}</p>}
        </div>
      )}
      <p className="text-xs text-slate-500">{t("去年担保过不等于今年会担保；这是公开数据，不是法律意见。", "Past filings do not promise sponsorship this year. Public data, not legal advice.")}</p>
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  if (children === null || children === undefined || children === "" || (Array.isArray(children) && !children.length)) return null;
  return (
    <div className="grid grid-cols-[7rem_1fr] gap-2 py-1 text-sm">
      <dt className="text-slate-500">{label}</dt>
      <dd className="min-w-0 text-slate-800">{children}</dd>
    </div>
  );
}

const Chips = ({ items, hi }: { items: string[]; hi?: string[] }) => (
  <span className="flex flex-wrap gap-1">
    {items.map((s) => (
      <span key={s} className={`rounded px-1.5 py-0.5 text-xs ${hi?.includes(s) ? "bg-blue-100 text-blue-800" : "bg-slate-100 text-slate-700"}`}>{s}</span>
    ))}
  </span>
);

// The details list every place the job names (no "+N"); the line wraps.
function place(job: Job, locale: Locale) {
  return placeText(job, locale, { full: true });
}

/** The place text already says remote: the workplace label beside it would say it twice. */
const placeHasRemote = (job: Job, locale: Locale) => job.workplace === "remote" && place(job, locale).includes("Remote");

/** How a match score is made, part by part (lib/match.ts score: direction 30, skills 30, level 20, place 10, major 10, less
 *  what the user's earlier "not a fit" marks on similar jobs, with or without a reason, and the posting's age take off). Only the parts the row was given are listed.
 *  The parts add up to the raw score; the score shown is its curve (lib/score-curve.ts), and the line under the parts says both. */
export type ScoreParts = { role?: number; skills?: number; level?: number; place?: number; major?: number; penalty?: number; age?: number; raw?: number };

/** The parts added up as match.ts adds them (kept in `raw` since the shown score is a curve of it; worked out for older rows). */
function rawOf(parts: ScoreParts) {
  if (typeof parts.raw === "number") return parts.raw;
  const sum = (parts.role ?? 0) + (parts.skills ?? 0) + (parts.level ?? 0) + (parts.place ?? 0) + (parts.major ?? 0) - (parts.penalty ?? 0);
  return Math.max(0, Math.round(Math.max(0, Math.min(100, sum))) - (parts.age ?? 0));
}

function HowScored({ parts, locale }: { parts: ScoreParts; locale: Locale }) {
  const t = tFor(locale);
  const plus: [string, number | undefined, number][] = [
    [t("方向", "Direction"), parts.role, 30], [t("技能", "Skills"), parts.skills, 30], [t("级别", "Level"), parts.level, 20],
    [t("地点", "Place"), parts.place, 10], [t("专业", "Major"), parts.major, 10],
  ];
  const shown = plus.filter(([, v]) => typeof v === "number");
  if (!shown.length) return null;
  return (
    <section data-how-scored>
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{t("匹配分怎么来的", "How the score is made")}</h4>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-700">
        {shown.map(([k, v, max]) => <li key={k}>{k} <b className="font-medium">{v}</b><span className="text-slate-500">/{max}</span></li>)}
        {!!parts.penalty && <li>{t("你标过相似的岗位不合适", "You marked similar jobs not a fit")} <b className="font-medium">−{parts.penalty}</b></li>}
        {!!parts.age && <li>{t("发布得久", "Posted a while ago")} <b className="font-medium">−{parts.age}</b></li>}
      </ul>
      <p className="mt-1 text-xs text-slate-500">
        {t(`各项合计 ${rawOf(parts)}，换算后显示 ${curveScore(rawOf(parts))}（只调整刻度，顺序不变）。估算，只用来排顺序。`,
          `The parts add up to ${rawOf(parts)}, shown as ${curveScore(rawOf(parts))} (only the scale changes, not the order). An estimate, used only for the order.`)}
      </p>
    </section>
  );
}

/** inRow: drawn under the job's own row in the job library, which already shows the score, pay, place, age, reason, company,
 *  title and sponsorship tag: only what the row does not show is drawn (function, level, experience, degree, skills, the
 *  sponsorship evidence, how the score is made, the posting's link). */
export function JobDetail({ job, custom, score, reason, matched, locale, compact, insufficient, inRow = false, parts, applied, sourceOff }: {
  job: Job | null; custom?: (CustomJob & CustomPay) | null; score?: number | null; reason?: { zh: string; en: string } | null;
  matched?: string[]; locale: Locale; compact?: boolean; insufficient?: boolean; inRow?: boolean; parts?: ScoreParts | null;
  /** already applied: a job from outside data no longer asks to be checked on the company site */
  applied?: boolean;
  /** the user switched the big-company jobs off and this one was kept: it is not updated any more */
  sourceOff?: boolean;
}) {
  const t = tFor(locale);
  if (!job && custom) {
    // a pasted posting's pay, read from its own text when it was added (app/add/posting.ts); a card added before
    // that was kept has it read now
    const posted = payLine(locale, custom.salary_min != null || custom.salary_max != null ? custom : payFields(payIn(custom.jd_text)));
    return (
      <div className="space-y-3">
        <p className="text-base font-medium break-words text-slate-800">{posted || <span className="text-sm font-normal text-slate-500">{t("未写薪资", "Pay not stated")}</span>}</p>
        <div>
          <p className="text-sm text-slate-500">{companyWord(t, custom.company)}</p>
          <h3 className="text-lg font-semibold leading-snug">{custom.title}</h3>
          {custom.location && <p className="text-sm text-slate-600 break-words">{placeText({ board_location: custom.location }, locale, { full: true })}</p>}
        </div>
        {custom.sponsor_status && <div className="flex items-center gap-2"><SponsorBadge status={custom.sponsor_status} locale={locale} /></div>}
        {custom.sponsor_status && <SponsorEvidence status={custom.sponsor_status} detail={custom.sponsor_detail ?? null} locale={locale} />}
        {!compact && <pre className="max-h-80 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-3 text-xs text-slate-700">{custom.jd_text}</pre>}
      </div>
    );
  }
  if (!job) return null;
  const salary = pay(locale, job.salary_min, job.salary_max, job.salary_period);
  const exp = job.exp_min != null ? (job.exp_max ? `${Number(job.exp_min)}–${Number(job.exp_max)}` : `${Number(job.exp_min)}+`) + t(" 年", " yrs") : "";
  return (
    <div className="space-y-3">
      {!inRow && <>
      {/* score, salary, reason, age: the first screen */}
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        {insufficient && (
          <span className="text-sm text-slate-500" title={t("档案里还没有技能和经历，补全后才能算匹配分", "No skills or experience on file yet: add them to get a match score")}>{t("匹配分：信息不足", "Match: not enough info")}</span>
        )}
        {score != null && (
          <span className="text-2xl font-semibold text-blue-700">{score}
            <span className="ml-1 text-xs font-normal text-slate-500">{t("匹配分 · 估算", "match · estimate")}</span>
          </span>
        )}
        <span className="text-base font-medium text-slate-800">{salary || <span className="text-sm font-normal text-slate-500">{t("未写薪资", "Pay not stated")}</span>}</span>
        <span className="text-xs text-slate-500">{daysAgo(locale, listedOn(job))}</span>
      </div>
      {reason && <p className="rounded-md bg-blue-50 px-3 py-2 text-sm text-blue-900">{pick(locale, reason)}</p>}
      <div>
        {/* without the posting channel some boards are named for ("Acme - Website & LinkedIn") */}
        <p className="text-sm text-slate-500">{cleanCompany(job.company)}{job.ats === "sample" && <SampleTag locale={locale} className="ml-2" />}</p>
        <h3 className="text-lg font-semibold leading-snug">{job.title}</h3>
        <p className="text-sm text-slate-600 break-words" data-job-place>{[place(job, locale), placeHasRemote(job, locale) ? "" : lab(locale, WORKPLACE, job.workplace)].filter(Boolean).join(" · ")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SponsorBadge status={job.sponsor_status} locale={locale} />
        {optWelcome(job) && (
          <span title={`${OPT_TAG.hint[locale]}${job.sponsor_detail?.opt_quote ? ` "${job.sponsor_detail.opt_quote}"` : ""}`}
            className={`rounded px-1.5 py-0.5 text-xs ring-1 ring-inset ${TONE_CLASS.ok}`}>{OPT_TAG[locale]}</span>
        )}
        {job.status !== "open" && <span className="rounded bg-slate-200 px-1.5 py-0.5 text-xs text-slate-600">{t("已下架", "Closed")}</span>}
      </div>
      </>}
      {/* before the long text, so it is seen before "Tailor materials": a closed job would waste the AI's work on its resume */}
      {!compact && <SourceNote job={job} locale={locale} off={sourceOff} applied={applied} />}
      {!compact && (
        <>
          <section>
            <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">{t("担保", "Sponsorship")}</h4>
            <SponsorEvidence status={job.sponsor_status} detail={job.sponsor_detail} quote={job.sponsor_quote} locale={locale} />
          </section>
          <section>
            <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
              {t("JD 拆解", "From the posting")}
              {job.parse_source === "rules" && <span className="ml-2 font-normal normal-case text-slate-500">{t("规则粗读，AI 还没读过，可能有误", "read by rules, not yet by an AI; may be off")}</span>}
            </h4>
            {job.summary && <p className="mb-1 text-sm text-slate-700">{job.summary}</p>}
            {/* -mb-1: the rows' own 4px under the last one; the next section then starts 12px under it, as everywhere here */}
            <dl className="-mb-1">
              <Row label={t("职能", "Function")}>{lab(locale, FUNCTION, job.function)}</Row>
              <Row label={t("级别", "Level")}>{lab(locale, SENIORITY, job.seniority)}</Row>
              <Row label={t("类型", "Type")}>{job.employment_type !== "unclear" ? lab(locale, EMPLOYMENT, job.employment_type) : ""}</Row>
              <Row label={t("经验要求", "Experience")}>{exp}</Row>
              <Row label={t("学历", "Degree")}>{job.degree_min !== "unclear" ? lab(locale, DEGREE, job.degree_min) : ""}</Row>
              <Row label={t("专业", "Majors")}>{job.majors?.length ? job.majors.join(", ") : ""}</Row>
              <Row label={t("技能要求", "Skills")}>{job.skills?.length ? <Chips items={job.skills} hi={matched} /> : null}</Row>
              <Row label={t("加分技能", "Nice to have")}>{job.skills_preferred?.length ? <Chips items={job.skills_preferred} hi={matched} /> : null}</Row>
              <Row label={t("语言", "Languages")}>{job.languages?.length ? job.languages.join(", ") : ""}</Row>
              <Row label={t("到岗时间", "Start")}>{job.start_date}</Row>
              <Row label={t("毕业时间要求", "Graduation")}>{job.grad_window}</Row>
              <Row label={t("截止日期", "Deadline")}>{job.deadline}</Row>
            </dl>
          </section>
          {inRow && parts && !insufficient && <HowScored parts={parts} locale={locale} />}
          {/* the link comes from the hiring system or the pipeline's file: only a web address is shown */}
          {/^https?:\/\//i.test(job.url ?? "") && <a href={job.url} target="_blank" rel="noreferrer" className="block w-fit text-sm text-blue-700 underline">{t("看原帖", "View the posting")}</a>}
        </>
      )}
    </div>
  );
}
