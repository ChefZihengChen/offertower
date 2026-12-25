import "server-only";
import { payIn, type CustomPay } from "@/app/add/posting";
import { cardView, jobOf, type CardRow } from "@/lib/cards";
import { json, one, q } from "@/lib/db";
import { answers } from "@/lib/answers-server";
import type { Memory } from "@/lib/answers";
import { factsOnFile, getProfile, LOCAL_ZONE, stamp } from "@/lib/feed";
import { salaryFill } from "@/lib/answers";
import { adultOf, answerProblem, stripHtml, applyDrafts, askList, checkDrafts, classify, countryIn, eduOf, isConsentQuestion, jobPlaces, knownOf, legalAsk, legalPreview, orgsOf, payText, rawOf, salaryByRule, salaryFor, withCheck, withCover, yearsOf,
  type Ctx, type Draft, type Employer, type Form, type Known, type Pay, type Question } from "@/lib/form";
import { bodyOf, COVER_KEY, COVER_LABEL, fullLetter, MAX_COVER } from "@/lib/cover";
import { DEGREE, PLACES } from "@/lib/labels";
import { canonicalCity, cityKnown } from "@/lib/place-core.mjs";
import { mayWork, sponsorAnswer, sponsorNote } from "@/lib/work-auth";
import { hintNote, hintText, rangeText } from "./prep-text";
import type { T } from "@/lib/i18n";
import { answerAsks, answerClaims, answerFlags, asCorrected, asStored, changesSince, linesOf, LOOK_AGAIN, numbersClaimed } from "@/lib/resume";
import type { Changes } from "@/lib/corrected.mjs";
import { makePack } from "@/lib/tailor";
import type { Answer, CustomJob, Fact, Profile, Resume, Told } from "@/lib/types";
import { skillsIn } from "@/lib/vocab";
import { voluntaryOf } from "@/lib/voluntary";

// The answers to a job's own application form (QA P0-4, P1-4, P1-5, P1-7).
//
// Two things changed from the first round, both so that an answer is right or is the user's:
// 1. The fixed rules run when the page (or the extension hand-off) is read, not once when the pack is made. So the
//    name, email, phone, links, school and visa answers on the form are the profile's as it is now, and a pack made
//    under older rules gets today's. What the pack keeps is the form's questions as the hiring system gave them.
// 2. The questions no rule answers are the user's own AI's to write (lib/agent.ts): it hands in an answer naming the
//    facts it rests on, and every one is checked against them (checkDrafts); one that says more is shown as a draft
//    for the user and never filled in. Until then they stay open for the user. The state is kept in form_drafts
//    (db/parts/60_forms.sql), apart from the pack.

export type DraftState = { state: "running" | "done" | "failed"; error: string | null };
type DraftRow = DraftState & { answers: Draft[]; late: boolean };

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const month = (d: string | null) => (d ? `${MONTHS[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}` : "");
const num = (v: unknown) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

/** The profile as the fixed rules read it (without the voluntary answers). */
function profileKnown(profile: Profile): Known {
  return knownOf(profile, {
    degree: profile.degree ? DEGREE[profile.degree]?.en ?? profile.degree : "", grad: month(profile.grad_date),
    authorized: mayWork(profile.visa_status, profile.onboarding) ? "Yes" : "",
    sponsor: sponsorAnswer(profile.visa_status, profile.needs_sponsor), salary: "" });
}

/** What the extension will fill for work authorization and sponsorship, from the same rules as the form ("Yes", "No" or
 *  "" for left to the user); for the profile page. */
export function legalFillOf(profile: Profile) {
  return legalPreview(profileKnown(profile));
}

type Inputs = { card: CardRow; profile: Profile; facts: Fact[]; known: Known; ctx: Ctx; jd: string; around: string;
  /** the facts on file, when the pack was written and its facts were read, and what changed since (worked out when it is asked for) */
  onFile: Fact[]; at: string | null; read: string | null; since?: Changes;
  /** facts its resume names that are gone: an answer whose facts were not kept with it may have rested on them too */
  lost: number[];
  /** how many of its written answers do not hold any more */
  outdated: number };

/** The saved answers the form rules read: the user's own (lib/answers.ts), and the preferred work location from the target places of the profile (not stored twice). */
async function memoryOf(userId: string, profile: Profile): Promise<Memory> {
  const m = await answers.forForm(userId, LOCAL_ZONE);
  const places = profile.target_places ?? [];
  // "anywhere" says nothing about where: no answer is made up from it
  if (places.length && !places.includes("anywhere")) {
    const names = places.map((p) => PLACES[p]?.en).filter(Boolean);
    if (names.length) m.work_location = { answer: names.join("; "), data: null, expired: false };
  }
  return m;
}

// "City, ST" is a US city when the census table (shared/us-cities.json) has it: what decides the codes that are also countries (CA, IN, IL ...)
const usCity = (city: string, st: string) => cityKnown(canonicalCity(city, st));

/** Everything the rules and the model answer from, read now: the profile, the facts, and the job's own data. */
async function inputs(userId: string, cardId: number): Promise<Inputs | null> {
  const [card, profile, onFile, pack] = await Promise.all([cardView(userId, cardId), getProfile(userId), factsOnFile(userId),
    one<{ at: string; resume: Resume }>(`select ${stamp("updated_at")} as at, resume from packs where card_id = $1 and user_id = $2`, [cardId, userId])]);
  if (!card || !profile) return null;
  const facts = asCorrected(onFile), there = new Set(onFile.map((f) => f.id));
  const lost = pack ? [...new Set(linesOf(asStored(pack.resume), facts).flatMap((l) => l.ids))].filter((id) => !there.has(id)) : [];
  const j = jobOf(card);
  // the columns the form rules need that the card's job view does not carry
  const row = card.job ? await one<{ jd_text: string | null; salary_min: string | null; salary_max: string | null; salary_period: string | null; salary_currency: string | null;
    exp_min: string | null; states: string[] | null; locations: unknown; board_location: string | null }>(
    "select jd_text, salary_min, salary_max, salary_period, salary_currency, exp_min, states, locations, board_location from jobs where job_key = $1", [card.job.job_key]) : null;
  const custom = card.custom as (CustomJob & CustomPay) | null;
  const pay: Pay | null = row
    ? { min: num(row.salary_min), max: num(row.salary_max), period: row.salary_period, currency: row.salary_currency }
    : custom ? (custom.salary_min != null || custom.salary_max != null
      ? { min: num(custom.salary_min), max: num(custom.salary_max), period: custom.salary_period ?? null, currency: custom.salary_currency ?? null }
      : payIn(custom.jd_text)) : null;
  const country = row ? countryIn(jobPlaces(row.board_location, row.locations, row.states), usCity) : countryIn(custom?.location, usCity);
  const edu = eduOf(facts);
  // the voluntary answers and the user's saved answers to the common questions (lib/answers.ts) are read here, when the page is read, and never written
  // into packs.form: an answer changed on the settings page changes every material already made
  const known = { ...profileKnown(profile), voluntary: voluntaryOf(profile.onboarding), memory: await memoryOf(userId, profile) };
  const ctx: Ctx = { company: j.company, country, pay, expMin: num(row?.exp_min), years: yearsOf(facts), edu, orgs: orgsOf(facts), adult: adultOf(facts),
    jd: stripHtml((row ? row.jd_text : custom?.jd_text) ?? "") };
  const h = profile.resume_header ?? {};
  // names a written answer may use without a fact behind them: the job's and the user's own
  const around = [j.company, j.title, h.name, h.location, known.school || edu.school, known.degree || edu.degree, known.major || edu.major].filter(Boolean).join(" ");
  return { card, profile, facts, known, ctx, jd: (row ? row.jd_text : custom?.jd_text)?.trim() ?? "", around, onFile, at: pack?.at ?? null, read: pack?.resume.read ?? null, lost, outdated: 0 };
}

const draftRow = (userId: string, cardId: number) => one<DraftRow>(
  `select state, error, answers, (state = 'running' and started_at < now() - interval '6 minutes') as late
     from form_drafts where card_id = $1 and user_id = $2`, [cardId, userId]);

/** Claim the answers of one card for a new run, in one statement: only a card this user wants, and never while a
 *  run that may still be alive is in progress (one older than 6 minutes was cut off with its request). True when
 *  the caller got it and must now run draftAnswers. */
export async function claimDraft(userId: string, cardId: number) {
  return !!(await one(
    `insert into form_drafts (card_id, user_id, state, error, started_at, done_at)
     select c.id, c.user_id, 'running', null, now(), null from cards c where c.id = $1 and c.user_id = $2 and c.decision = 'want'
     on conflict (card_id) do update set state = 'running', error = null, started_at = now(), done_at = null
      where form_drafts.user_id = $2 and (form_drafts.state <> 'running' or form_drafts.started_at < now() - interval '6 minutes')
     returning card_id`, [cardId, userId]));
}

const finish = (userId: string, cardId: number, state: "done" | "failed", answers: Draft[], error: string | null) => q(
  "update form_drafts set state = $3, answers = $4::jsonb, error = $5, done_at = now() where card_id = $1 and user_id = $2",
  [cardId, userId, state, json(answers), error]);

/** Settle the answers of one card's form. The caller has claimed the run (claimDraft). Nothing writes the open answers
 *  here: they stay open ("no_ai") until the user's own AI hands them in (lib/agent.ts), and until then the page
 *  hands them to the user. Records the outcome in form_drafts; never throws. */
export async function draftAnswers(userId: string, cardId: number) {
  try {
    await finish(userId, cardId, "done", [], "no_ai");
  } catch (e) {
    console.error("form answers failed", cardId, e);
    await finish(userId, cardId, "failed", [], "failed").catch(() => {});
  }
}

/** Make (or remake) everything for one card: the pack (lib/tailor.ts) and, at the same time, the answers to the
 *  form's open questions. The caller has claimed the card's run (want_card, or claimPrep for a retry). */
export async function prepare(userId: string, cardId: number) {
  const mine = await claimDraft(userId, cardId).catch(() => false);
  await Promise.all([makePack(userId, cardId), mine ? draftAnswers(userId, cardId) : null]);
}

// ------------------------------------------------------------------------------------------------ reading

const TOOLS = { numbersIn: numbersClaimed, skillsIn, claims: answerClaims, asks: answerAsks, flags: answerFlags };
/** An answer that was written: its name (why_role, answers.<question id>), its words, the facts it names, and what those said when the user
 *  last called it right (lib/types.ts Told). */
type Written = { key: string; text: string; fact_ids?: number[]; held?: Told[] };
const sinceOf = (x: Inputs) => (x.since ??= changesSince(x.onFile, x.at!, x.read));
// none named: which it rests on cannot be told, so each of them counts
const cited = (a: Written) => (a.fact_ids?.length ? a.fact_ids : null);
/** What does not hold any more in a written answer: asked only when the facts changed after it was written, and by the same rule as a line
 *  of the resume (lib/resume.ts issuesNow, lib/corrected.mjs changesSince). It is then the user's to put right, like any draft that
 *  fails, and the extension does not fill it in. confirm: nothing is wrong with it for certain, so the user may call it still right. */
function notAnyMore(a: Written, x: Inputs, question?: string): { zh: string; en: string; now?: string[]; confirm?: string } | undefined {
  const ids = cited(a);
  if (!x.at || (!x.card.stale && !a.held && !ids?.some((id) => !x.onFile.some((f) => f.id === id)))) return undefined;
  const since = sinceOf(x);
  const judge = (facts: Fact[]) => answerProblem(a.text, ids ?? facts.map((f) => f.id), facts, TOOLS, x.around, question, { company: jobOf(x.card).company, posting: x.jd });
  const now = judge(x.facts), look = since.review([a.text], ids, a.held, { lost: x.lost });
  const wrong = now && judge(since.older) && (!ids || ids.some((id) => since.touched(id, a.held)) || judge(since.then)?.en !== now.en);
  if (!wrong && !look) return undefined;
  x.outdated++;
  return wrong ? { ...now, ...(look ? { now: look.now } : {}) } : { ...LOOK_AGAIN, now: look!.now, confirm: `${a.key}:${look!.mark}` };
}

const writtenDraft = (a: Draft): Written => ({ key: `answers.${a.id}`, text: a.answer, fact_ids: a.fact_ids, held: a.held });
const writtenShort = (a: Answer): Written | null => ((a.key.startsWith("why_") || a.key === COVER_KEY) && a.value ? { key: a.key, text: a.value, fact_ids: a.fact_ids, held: a.held } : null);

/** The stored form with today's rules and profile applied, and the checked answers put in. */
function live(stored: Form, x: Inputs, d: DraftRow | null): { form: Form; draft: DraftState | null } {
  const qs = classify(stored.questions.map(rawOf), x.known, x.ctx);
  if (!d) {
    // A pack from before this file: its answers were written without fact ids and never checked. A choice among
    // the form's options is kept; a written one becomes a draft for the user.
    const old = stored.questions.filter((o) => o.source === "ai" && o.value).map((o): Draft => ({ id: o.id, answer: o.value, fact_ids: [],
      ...(o.options.length ? {} : { problem: { zh: "这个回答是在核对功能之前写的，没有和你的事实核对过", en: "Written before answers were checked against your facts" } }) }));
    return { form: { ...stored, questions: withCheck(applyDrafts(qs, old, "none")) }, draft: null };
  }
  const state: DraftState = d.late ? { state: "failed", error: "timeout" } : { state: d.state, error: d.error };
  const label = new Map(qs.map((y) => [y.id, y.label]));
  const answers = (d.answers ?? []).map((a): Draft => ({ ...a, problem: a.problem ?? (a.answer ? notAnyMore(writtenDraft(a), x, label.get(a.id)) : undefined) }));
  return { form: { ...stored, questions: withCheck(applyDrafts(qs, answers, state.state)) }, draft: askList(qs).length ? state : { state: "done", error: null } };
}

const L = (zh: string, en: string) => ({ zh, en });
/** The "common answers" list of a pack with what is read live put in: the header fields and the profile's answers
 *  as they are now, education from the facts when the profile has none, and the salary by the form's own rule
 *  (lib/tailor.ts wrote "400" for a posting that said $400 with no unit, and nothing for a pasted posting). */
function liveAnswers(stored: Answer[], x: Inputs): Answer[] {
  const k = x.known, e = x.ctx.edu ?? {};
  const now: Record<string, string> = { name: k.full, email: k.email, phone: k.phone, linkedin: k.linkedin, location: k.location,
    school: k.school || e.school || "", degree: k.degree || e.degree || "", major: k.major || e.major || "", grad: k.grad || e.grad || "",
    authorized: k.authorized, sponsor: k.sponsor };
  const s = salaryFor("Desired salary", "text", x.ctx);
  const range = s.hint.data?.split("|")[0] ?? payText(x.ctx.pay);
  const zh = rangeText((z) => z, range);
  const note = s.hint.code === "salary" ? L(`原帖写的是 ${zh}，这里取四分之一分位再取整；想改就改。`, `Posted: ${range}. This is the first quartile, rounded; change it if you like.`)
    : s.hint.code === "salary_fit" ? L(`原帖写的是 ${zh}，但它要求的工作年限比你档案里的多，所以没有替你定数字，请自己决定。`, `Posted: ${range}. The posting asks for more years of work than your profile shows, so no number was picked for you: decide it yourself.`)
    : s.hint.code === "salary_none" ? L("原帖没写薪资范围，请自己填。", "The posting gives no range: fill this in yourself.")
    : L(`原帖写的是 ${zh}，但没写清是年薪还是时薪（或币种），所以没有替你定数字，请自己填。`, `Posted: ${range}, without a clear unit (per year or per hour) or currency, so no number was picked: fill this in yourself.`);
  // the user's own choice about the expected salary (lib/answers.ts) wins over the posting's range
  const mem = x.known.memory?.salary?.data;
  const own = mem?.mode === "self" ? { value: "", note: L("你设了薪资总是自己填：请自己定。（可在「设置 → 你的答案」改）", "You chose to always fill in the salary yourself. (Change it in Settings → Your answers.)") }
    : mem?.mode === "fixed" ? (() => {
      // the same rule as the form's own question (lib/form.ts): the posting's own unit counts, and a figure the unit does not fit is not shown for the user to copy
      const f = salaryFill("Desired salary", "text", mem, x.ctx.pay?.period ?? null);
      return "value" in f ? { value: f.value, note: L("按你存的期望薪资填的，请核对。（可在「设置 → 你的答案」改）", "Filled from the expected salary you saved: please check. (Change it in Settings → Your answers.)") }
        : { value: "", note: L("你存的期望薪资和这个岗位的计薪单位（按年或按小时）对不上，没有替你换算：请自己定。（可在「设置 → 你的答案」改）", "Your saved expected salary is not in this job's unit (per year or per hour), and nothing is converted for you: decide it yourself. (Change it in Settings → Your answers.)") };
    })() : mem?.mode === "range" ? (() => {
      const f = salaryByRule("Desired salary", "text", mem, x.ctx), say = (l: T) => (f.value ? hintNote(l, f.hint) : hintText(l, f.hint)) ?? "";
      return { value: f.value, note: L(`${say((z) => z)}${f.value ? "请核对。" : ""}（可在「设置 → 你的答案」改）`, `${say((_z, e) => e)}${f.value ? " Please check." : ""} (Change it in Settings → Your answers.)`) };
    })() : null;
  return stored.map((a) => {
    if (a.key === "salary") return own ? { ...a, ...own, ...(own.value ? { check: true } : {}) } : { ...a, value: s.value, note };
    if (a.key === "sponsor") return { ...a, value: now.sponsor, note: sponsorNote(k.visa) };
    if (a.key in now) return { ...a, value: now[a.key] };
    const short = writtenShort(a), why = short ? notAnyMore(short, x) : undefined;
    // the letter is sent by the extension, unlike the other two, which are only copied: it waits until it is put right
    const wait = why && a.key === COVER_KEY ? { blocked: { zh: why.zh, en: why.en } } : {};
    if (why?.confirm) return { ...a, ...wait, check: true, now: why.now, confirm: why.confirm, note: L(`${why.zh}。不对就改好再用，或点【重新定制】。`, `${why.en}. If it is not, correct it before you use it, or press "Tailor again".`) };
    return why ? { ...a, ...wait, check: true, now: why.now, note: L(`你的档案改过了，这一条和现在的事实对不上（${why.zh}）。改好再用，或点【重新定制】。`, `Your profile changed, and this no longer matches your facts (${why.en}). Correct it before you use it, or press "Tailor again".`) } : a;
  });
}

/** The cover letter of a pack as it would be sent, held against the facts as they are now. null: none was written. problem: a line of it does not hold
 *  any more (or a change the user made to it was not backed): it is not sent until it is put right. */
export type Letter = { body: string; text: string; problem?: { zh: string; en: string } };
function letterOf(a: Answer | undefined, name: string): Letter | null {
  return a?.value ? { body: a.value, text: fullLetter(a.value, name), ...(a.blocked ? { problem: a.blocked } : {}) } : null;
}

/** What the apply page and the extension hand-off show for one card's stored pack. */
export async function formFor(userId: string, cardId: number, stored: Form | null, answers: Answer[] = []) {
  const x = await inputs(userId, cardId);
  // reworked: the questions went through today's rules and profile just now (false: the stored list is returned as it is)
  if (!x) return { form: stored, draft: null as DraftState | null, answers, letter: null as Letter | null, pay: null as Pay | null, reworked: false, country: "", outdated: 0 };
  const got = stored ? live(stored, x, (await draftRow(userId, cardId)) ?? null) : { form: null, draft: null }, common = liveAnswers(answers, x);
  const letter = letterOf(common.find((a) => a.key === COVER_KEY), x.profile.resume_header?.name ?? "");
  const form = got.form && { ...got.form, questions: withCheck(withCover(got.form.questions, letter)) };
  return { ...got, form, answers: common, letter, pay: x.ctx.pay ?? null, reworked: true, country: x.ctx.country ?? "", outdated: x.outdated };
}
/** The user's own words for the cover letter: kept as they wrote them and put through the same check as the AI's. What says more than their facts is
 *  kept with the reason and not sent (no PDF, nothing to the extension) until it is put right. Empty: no letter. null: there is no pack to keep it in,
 *  or it was written again in the meantime. */
export async function saveLetter(userId: string, cardId: number, text: string): Promise<{ problem: { zh: string; en: string } | null } | null> {
  const [x, pack] = await Promise.all([inputs(userId, cardId), one<{ answers: Answer[] }>("select answers from packs where card_id = $1 and user_id = $2", [cardId, userId])]);
  if (!x?.at || !pack) return null;
  const body = bodyOf(text.slice(0, MAX_COVER)), was = pack.answers.find((a) => a.key === COVER_KEY), all = x.facts.map((f) => f.id);
  const judge = (ids: number[]) => (body ? answerProblem(body, ids, x.facts, TOOLS, x.around, "", { company: jobOf(x.card).company, posting: x.jd }) : null);
  // the facts it named, when they still carry it; else any fact of the user's may be what a sentence they wrote rests on
  const own = (was?.fact_ids ?? []).filter((id) => all.includes(id)), onOwn = own.length > 0 && !judge(own), problem = onOwn ? null : judge(all);
  const letter: Answer = { key: COVER_KEY, label: COVER_LABEL, value: body, ...(onOwn ? { fact_ids: own } : {}), ...(problem ? { blocked: { zh: problem.zh, en: problem.en } } : {}),
    held: sinceOf(x).told(onOwn ? own : null, undefined, x.lost), note: L("你自己改过，已按你的事实检查。", "Changed by you, and checked against your facts.") };
  const kept = await one("update packs set answers = $3::jsonb where card_id = $1 and user_id = $2 and answers = $4::jsonb returning id", [cardId, userId,
    json(was ? pack.answers.map((a) => (a === was ? letter : a)) : [...pack.answers, letter]), json(pack.answers)]);
  return kept ? { problem } : null;
}
/** The user calls a written answer still right, by the mark it has on the page (confirm): what its facts say now is kept with it. False when
 *  no answer has that mark (any more). */
export async function answerStillRight(userId: string, cardId: number, confirm: string) {
  const [x, pack, d] = await Promise.all([inputs(userId, cardId), one<{ form: Form | null; answers: Answer[] }>("select form, answers from packs where card_id = $1 and user_id = $2", [cardId, userId]), draftRow(userId, cardId)]);
  if (!x?.at || !pack) return false;
  const label = new Map((pack.form ? classify(pack.form.questions.map(rawOf), x.known, x.ctx) : []).map((y) => [y.id, y.label]));
  const is = (w: Written | null, question?: string) => !!w && notAnyMore(w, x, question)?.confirm === confirm;
  const held = (w: Written) => sinceOf(x).told(cited(w), w.held, x.lost);
  // only when nothing else has written it in the meantime
  const short = pack.answers.findIndex((a) => is(writtenShort(a)));
  if (short >= 0) return !!(await one("update packs set answers = $3::jsonb where card_id = $1 and user_id = $2 and answers = $4::jsonb returning id", [cardId, userId,
    json(pack.answers.map((a, i) => (i === short ? { ...a, held: held(writtenShort(a)!), agreed: { by: confirm, was: a.held ?? null } } : a))), json(pack.answers)]));
  const answers = d?.answers ?? [], n = answers.findIndex((a) => !a.problem && !!a.answer && is(writtenDraft(a), label.get(a.id)));
  return n >= 0 && !!(await one("update form_drafts set answers = $3::jsonb where card_id = $1 and user_id = $2 and answers = $4::jsonb returning card_id", [cardId, userId,
    json(answers.map((a, i) => (i === n ? { ...a, held: held(writtenDraft(a)), agreed: { by: confirm, was: a.held ?? null } } : a))), json(answers)]));
}
/** The user takes that back (by: the mark it was called right by): what was kept of the answer before it counts again. */
export async function answerTakenBack(userId: string, cardId: number, by: string) {
  const back = <T extends Draft | Answer>(a: T): T => (a.agreed?.by === by ? { ...a, held: a.agreed.was ?? undefined, agreed: undefined } : a);
  for (const [table, key] of [["packs", "id"], ["form_drafts", "card_id"]] as const) {
    const answers = (await one<{ answers: (Draft | Answer)[] | null }>(`select answers from ${table} where card_id = $1 and user_id = $2`, [cardId, userId]))?.answers ?? [];
    if (answers.some((a) => a.agreed?.by === by)) return !!(await one(`update ${table} set answers = $3::jsonb where card_id = $1 and user_id = $2 and answers = $4::jsonb returning ${key}`, [cardId, userId,
      json(answers.map(back)), json(answers)]));
  }
  return false;
}
/** The answers of a card's pack as its page shows them. outdated: how many written ones do not hold any more; with none, and a resume that
 *  still matches, it can be used as it is. */
export async function answersNow(userId: string, cardId: number) {
  const pack = await one<{ form: Form | null; answers: Answer[] }>("select form, answers from packs where card_id = $1 and user_id = $2", [cardId, userId]);
  return pack && formFor(userId, cardId, pack.form, pack.answers);
}

/** For the extension: only answers that are settled. A question still waiting for the model, or left open, is the
 *  user's on the form; a draft that failed its check is never sent. */
export function forExtension(qs0: Question[], settled = true) {
  // The last check, by each question's own words, whatever the stored list says (a pack made under older rules may hold an
  // answer the AI wrote to an agreement or a signature, or a work-authorization answer worked out by an older rule):
  // an agreement or signature goes without a value, and when the list was not just re-worked under today's rules (settled
  // false) the answers worked out from the profile (work authorization, sponsorship, self-identification) go too.
  const qs = qs0.map((x): Question => isConsentQuestion(x) ? { ...x, kind: "consent", value: "", draft: undefined, check: undefined }
    : !settled && ["authorized", "sponsor", "voluntary", "country", "memory", "worked_here", "job_code", "adult", "lives_us", "cover"].includes(x.source) ? { ...x, kind: x.required ? "user" : "skip", value: "", check: undefined }
    : x);
  return withCheck(qs).map((x) => {
    const y = x.kind === "ai" && !x.value ? { ...x, kind: x.required ? "user" as const : "skip" as const } : x;
    return { id: y.id, label: y.label, type: y.type, required: y.required, options: y.options.slice(0, 80), section: y.section, kind: y.kind,
      // a text box for a cover letter is a box with an answer like the AI's others; "cover" is left for the file box
      ...(y.kind === "cover" && y.value ? { kind: "ai" as const } : {}),
      value: y.kind === "profile" || y.kind === "ai" || y.kind === "cover" ? y.value : "", source: y.source, ...(y.check ? { check: y.check } : {}),
      // only the hint's code (e.g. "someone_else"), as a string: the extension words it itself and no other data of the hint leaves the app
      ...(typeof y.hint?.code === "string" && y.hint.code ? { hint: y.hint.code } : {}) };
  });
}

// ---------------------------------------------------------------------------- the user's own AI (lib/agent.ts)

/** The questions of a card's stored form that no rule answers: what the user's own AI is asked to write. legal: work-authorization questions in words
 *  the rules do not know, whose kind (never the answer) an AI may name. cover: the form has a place for a cover letter. */
export async function openQuestions(userId: string, cardId: number, stored: Form | null) {
  const x = stored ? await inputs(userId, cardId) : null;
  if (!stored || !x) return { asked: [] as ReturnType<typeof askList>, legal: [] as ReturnType<typeof legalAsk>, cover: false, around: "" };
  const qs = classify(stored.questions.map(rawOf), x.known, x.ctx);
  return { asked: askList(qs), legal: legalAsk(qs, x.ctx), cover: qs.some((y) => y.kind === "cover"), around: x.around };
}

/** Answers written by the user's own AI, checked exactly like the model's (checkDrafts). Kept only when none says
 *  more than the facts; returns the checked drafts either way. */
export async function agentDrafts(userId: string, cardId: number, stored: Form | null, answers: { id: string; answer: string; fact_ids?: number[]; about?: unknown }[], save: boolean,
                                  unsure?: Set<string>, employer?: Employer) {
  const x = stored ? await inputs(userId, cardId) : null;
  if (!stored || !x) return [] as Draft[];
  const checked = checkDrafts(classify(stored.questions.map(rawOf), x.known, x.ctx), answers, x.facts, TOOLS, x.around, true, employer);
  // words the hard rules cannot place are shown only where the user's reviewer agent was itself unsure (unsure given)
  const drafts = unsure ? checked.map((d) => (d.flags?.length && !unsure.has(d.id) ? { ...d, flags: undefined } : d)) : checked;
  if (save && !drafts.some((d) => d.problem)) {
    await q(`insert into form_drafts (card_id, user_id, state, answers, error, started_at, done_at)
             values ($1, $2, 'done', $3::jsonb, null, now(), now())
             on conflict (card_id) do update set state = 'done', answers = excluded.answers, error = null, done_at = now()`,
      [cardId, userId, json(drafts)]);
  }
  return drafts;
}
