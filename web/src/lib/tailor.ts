import "server-only";
import { baseToStartFrom } from "./base";
import { cardView, packInputs } from "./cards";
import { json, one, q } from "./db";
import { logEvent } from "./events";
import { getFacts, getProfile } from "./feed";
import { applyModel, classify, knownOf, readForm, type Form } from "./form";
import { DEGREE, f1WorkAsk, VISA } from "./labels";
import { f1Work, mayWork, sponsorAnswer, sponsorDiffers } from "./work-auth";
import { fitOnePage, fitsOnePage } from "./pdf";
import { asWritten, check, moment, startingResume, tidy } from "./resume";
import { skillsIn } from "./vocab";
import type { Answer, Issue, Profile, Resume } from "./types";

// The application pack for one card (PRD F12-F14): a one-page resume for the job, and the answers to the questions
// application forms ask, each copied with one click. The pack made here is the facts as written (the starting point);
// the user's own AI tailors the resume and writes the open answers and hands them in through lib/agent.ts. Every other
// answer comes from the profile by fixed rules. The check blocks anything the facts do not back.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const month = (d: string | null) => (d ? `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : "");

/** The salary to type: the first quartile of the posted range, rounded (yearly to $1,000, monthly or weekly to $100,
 *  hourly to $1), in the posting's own unit. */
export function salaryAnswer(min: number | null, max: number | null, period: string | null) {
  if (!min && !max) return "";
  const lo = min ?? max!, hi = max ?? min!;
  const v = lo + (hi - lo) / 4;
  const step = period === "hour" || (period !== "year" && hi < 300) ? 1 : period === "year" || hi >= 20000 ? 1000 : 100;
  return `${Math.round(v / step) * step}`;
}

const PERIOD = { hour: { zh: "时薪", en: "per hour" }, week: { zh: "周薪", en: "per week" }, month: { zh: "月薪", en: "per month" }, year: { zh: "年薪", en: "per year" } } as Record<string, { zh: string; en: string }>;

function fixedAnswers(p: Profile, job: { salary_min?: string | null; salary_max?: string | null; salary_period?: string | null }): Answer[] {
  const h = p.resume_header ?? {};
  const authorized = mayWork(p.visa_status, p.onboarding);   // an F-1 student only once the user says the CPT or OPT is approved (DEC-016)
  const out: Answer[] = [
    { key: "name", label: { zh: "姓名", en: "Full name" }, value: h.name ?? p.display_name ?? "" },
    { key: "email", label: { zh: "邮箱", en: "Email" }, value: h.email ?? "" },
    { key: "phone", label: { zh: "电话", en: "Phone" }, value: h.phone ?? "" },
    { key: "linkedin", label: { zh: "LinkedIn", en: "LinkedIn" }, value: h.linkedin ?? "" },
    { key: "location", label: { zh: "所在城市", en: "Location" }, value: h.location ?? "" },
    { key: "school", label: { zh: "学校", en: "School" }, value: p.school ?? "" },
    { key: "degree", label: { zh: "学位", en: "Degree" }, value: p.degree ? DEGREE[p.degree]?.en ?? p.degree : "" },
    { key: "major", label: { zh: "专业", en: "Major" }, value: p.major ?? "" },
    { key: "grad", label: { zh: "毕业时间", en: "Graduation date" }, value: month(p.grad_date) },
    { key: "authorized", label: { zh: "现在能合法在美国工作吗", en: "Are you legally authorized to work in the US?" },
      value: authorized ? "Yes" : "",
      note: p.visa_status === "f1_student"
        ? (authorized
          ? { zh: "你说你的 CPT 或 OPT 已经批下来了，所以填 Yes；拿不准请问学校的国际学生办公室。", en: "You said your CPT or OPT is approved, so this is Yes. If unsure, ask your school's international student office." }
          : { zh: f1WorkAsk(f1Work(p.onboarding), "zh"), en: f1WorkAsk(f1Work(p.onboarding), "en") })
        : p.visa_status?.startsWith("f1")
          ? { zh: `你是 ${VISA[p.visa_status]?.zh}：这一题按你的身份填；拿不准请问学校的国际学生办公室。`, en: "This follows your status. If unsure, ask your school's international student office." }
          : undefined },
    { key: "sponsor", label: { zh: "现在或将来需要签证担保吗", en: "Will you now or in the future require visa sponsorship?" },
      value: sponsorAnswer(p.visa_status, p.needs_sponsor),
      note: sponsorDiffers(p.visa_status, p.needs_sponsor)
        ? { zh: "你的身份是 F-1，这一题一律答 Yes：OPT、CPT 有期限，到期后想继续做下去一般要雇主担保。你自己以后怎么打算，不用写在申请表上。", en: "You are on F-1, so this is always Yes: OPT and CPT end, and staying in the job after that usually takes an employer's sponsorship. Your own plans do not go on the form." }
        : { zh: "按你建档时的回答。如实回答，不要为了过筛选改答案。", en: "From your answer in onboarding. Answer truthfully." } },
  ];
  const sal = salaryAnswer(job.salary_min ? Number(job.salary_min) : null, job.salary_max ? Number(job.salary_max) : null, job.salary_period ?? null);
  const range = [...new Set([job.salary_min, job.salary_max].filter(Boolean).map(Number))].map((n) => `$${n.toLocaleString("en-US")}`).join("–");
  out.push({ key: "salary", label: { zh: "期望薪资", en: "Desired salary" }, value: sal,
    note: sal ? { zh: `原帖${PERIOD[job.salary_period ?? ""]?.zh ?? "（周期没写清）"} ${range}，取四分之一分位再取整；按原帖的单位填。`,
                  en: `Posted ${PERIOD[job.salary_period ?? ""]?.en ?? "(unit unclear)"}: ${range}; this is the first quartile, rounded. Use the posting's unit.` }
              : { zh: "原帖没写薪资范围，请自己填。", en: "The posting gives no range: fill this in yourself." } });
  return out;
}

// The only things a pack's failure is recorded as; the pages turn each into a sentence (apply/prep-text.ts). The
// raw error goes to the server log and the events table, never to the user (P1-3).
function failCode(e: unknown) {
  const m = e instanceof Error ? e.message : "";
  return m === "no_facts" || m === "timeout" ? m : "failed";
}

/** Make (or remake) the pack of one card. The caller has already claimed the run (prep = 'running': want_card in
 *  the database, or claimPrep for a retry), so two runs for one card never overlap. Records the outcome on the
 *  card; never throws. */
export async function makePack(userId: string, cardId: number) {
  try {
    const from = await packInputs(userId), read = moment();
    const [c, p, all] = await Promise.all([cardView(userId, cardId), getProfile(userId), getFacts(userId)]);
    if (!c || !p) throw new Error("card or profile not found");
    const facts = all;
    const jd = (c.job ? (await one<{ jd_text: string | null }>("select jd_text from jobs where job_key = $1", [c.job.job_key]))?.jd_text : c.custom?.jd_text)?.trim();
    if (!jd) {
      // The job closed and its text was removed (jobs_retention): there is nothing to tailor to. The
      // card says the job has closed, and its place in the day's limit (or the extra it used) is given back.
      await q("select release_card($1::uuid, $2::bigint, true)", [userId, cardId]);
      await logEvent(userId, "pack_closed", { cardId });
      return;
    }
    if (!facts.length) throw new Error("no_facts");
    const base = await baseToStartFrom(userId);
    const fixed = fixedAnswers(p, c.job ?? {});
    const val = (k: string) => fixed.find((a) => a.key === k)?.value ?? "";
    // the form itself, question by question; a form that cannot be read leaves the general answers only
    let form: Form | null = null;
    try {
      const f = c.job ? await readForm(c.job.job_key) : null;
      if (f) {
        const { raw, ...rest } = f;
        const known = knownOf(p, { degree: val("degree"), grad: val("grad"), authorized: val("authorized"), sponsor: val("sponsor"), salary: val("salary") });
        form = { ...rest, questions: classify(raw, known).map((x) => ({ ...x, description: x.description.slice(0, 400) })) };
      }
    } catch { form = null; }

    // Not tailored yet: start from the base resume the user already has (or the facts as written), so the user hands
    // their own AI a good draft; the AI's tailored resume comes in through lib/agent.ts and is checked like this one.
    let resume: Resume = startingResume(base, facts, p);
    const keywords: { jd: string; resume: string }[] = [], gaps: string[] = [];
    if (form) form = { ...form, questions: applyModel(form.questions, []) };
    // what cannot be tied to the user's words and can simply go (a location, a link) goes; the rest is checked
    resume = tidy(resume, facts, p);
    const issues: Issue[] = check(resume, facts, p, { skillsIn });
    // one page: cut the weakest bullets when it runs over; a resume that still does not fit is not downloaded
    const header = p.resume_header ?? {};
    if (!(await fitsOnePage(resume, header))) {
      resume = await fitOnePage(resume, header);
      if (!(await fitsOnePage(resume, header)))
        issues.push({ where: "", problem: { zh: "这份简历超过了一页。点「重新生成」再做一份；还是超的话，到「我的档案」里把经历写短一些。",
                                            en: "This resume is longer than one page. Make it again; if it is still too long, shorten your facts in your profile." } });
    }
    const handed = { zh: "这一题由你的 AI 来写：点【定制材料】（已经写过的岗位点【重新定制】），写好后会出现在这里。", en: "Your AI writes this one: press “Tailor materials” (“Tailor again” if this job was tailored before); the answer will appear here when it is done." };
    // the two answers of our own only where the form's questions are not known (lib/needs.ts): a form that asks why, asks it itself
    const answers = [
      ...fixed,
      ...(form ? [] : [
        { key: "why_company", label: { zh: "为什么想加入这家公司", en: "Why do you want to work here?" }, value: "", note: handed },
        { key: "why_role", label: { zh: "为什么适合这个岗位", en: "Why are you a good fit?" }, value: "", note: handed },
      ]),
    ];
    await q(`insert into packs (card_id, user_id, mode, resume, issues, answers, keywords, gaps, form, made_from)
             values ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, $7::jsonb, $8::jsonb, $9::jsonb, $10)
             on conflict (card_id) do update set version = packs.version + 1, mode = excluded.mode, resume = excluded.resume,
               issues = excluded.issues, answers = excluded.answers, keywords = excluded.keywords, gaps = excluded.gaps,
               form = excluded.form, made_from = excluded.made_from, updated_at = now()
               where packs.mode <> 'agent'`,   // never replace a pack the user's AI handed in and that passed
      [cardId, userId, "no_ai", json(asWritten(resume, read)), json(issues), json(answers), json(keywords), json(gaps), form ? json(form) : null, from]);
    await q("update cards set prep = 'ready', prep_error = null, prep_done = now() where id = $1 and user_id = $2", [cardId, userId]);
  } catch (e) {
    const code = failCode(e);
    if (code === "failed") console.error("makePack failed", cardId, e);
    try {
      await q("update cards set prep = 'failed', prep_error = $3, prep_done = now() where id = $1 and user_id = $2", [cardId, userId, code]);
      await logEvent(userId, "pack_failed", { cardId, data: { code, detail: (e instanceof Error ? e.message : String(e)).slice(0, 300) } });
    } catch (e2) {
      console.error("makePack could not record its failure", cardId, e2);   // the card then shows as failed after 10 minutes
    }
  }
}
