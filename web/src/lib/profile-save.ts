import "server-only";
import { NextResponse } from "next/server";
import { json, q } from "@/lib/db";
import { getProfile } from "@/lib/feed";
import { FUNCTION, PLACES, SEEKING, VISA } from "@/lib/labels";
import { codeIn, readPhone } from "@/lib/phone";
import { checkSoon } from "@/lib/refresh";
import { headerProblem, missingRequired, timeZoneOf } from "@/lib/required";
import { mergeVoluntary } from "@/lib/voluntary";
import { mergeSetup, voluntaryAnswered } from "@/lib/setup";
import { applyAuth, isApplyAuth } from "@/lib/apply-auth";
import { f1Work, isF1Work } from "@/lib/work-auth";

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

// Changes to the profile, from the profile page (api/profile) and from the user's own AI (api/agent): the required
// answers, school and major, the resume header, the time zone, the interface language. When the
// required answers and the resume header are complete, onboarded_at is set (the job library then sorts by the profile). A value that
// cannot be used is refused with a fixed code and nothing is saved; it is never stored "as close as we could".
export const EMAIL_ALERTS = ["yes", "no", "later"] as const;

// fromAgent: the user's own AI is calling. It may not mark the first-use notice as read: only the user's click does.
export async function saveProfile(userId: string, b: Record<string, unknown>, opts: { fromAgent?: boolean } = {}) {
  const u = { id: userId };
  const set: string[] = [];
  const vals: unknown[] = [u.id];
  const put = (col: string, v: unknown, cast = "") => { vals.push(v); set.push(`${col} = $${vals.length}${cast}`); };
  // every onboarding key goes into ONE assignment at the end (Postgres refuses two assignments to a column)
  const onb: Record<string, unknown> = {};
  let noticeRead = false;
  let fetchNow = false;
  let assumedUs = false;   // the phone came without a country code and was read as a US number
  const str = (v: unknown, n = 120) => (typeof v === "string" ? v.trim().slice(0, n) || null : null);

  if ("needs_sponsor" in b) put("needs_sponsor", typeof b.needs_sponsor === "boolean" ? b.needs_sponsor : null);
  if ("show_no_sponsor" in b) put("show_no_sponsor", b.show_no_sponsor === true);
  // the user's AI hands in a status the app does not know ("F-1"): refused with the ones it knows, never saved as "not answered" while the answer says ok
  // (the page only sends the keys it offers, or null to clear)
  if (opts.fromAgent && "visa_status" in b && b.visa_status !== null && b.visa_status !== "" && !(typeof b.visa_status === "string" && Object.hasOwn(VISA, b.visa_status)))
    return NextResponse.json({ error: "bad_visa_status", valid: Object.keys(VISA) }, { status: 400 });
  if ("visa_status" in b) put("visa_status", typeof b.visa_status === "string" && Object.hasOwn(VISA, b.visa_status) ? b.visa_status : null);
  // DEC-016: the answer to "is your CPT or OPT approved?" belongs to the F-1 student status: any other status voids it
  let dropF1Work = "visa_status" in b && b.visa_status !== "f1_student";
  if ("f1_work" in b) {
    // the user's own answer: from the web page, or from their AI when the user said it in the conversation (same checks for both)
    if (b.f1_work === null) dropF1Work = true;
    else {
      const visa = "visa_status" in b ? b.visa_status : (await getProfile(userId))?.visa_status;
      if (!isF1Work(b.f1_work) || visa !== "f1_student") return bad("bad_f1_work");
      onb.f1_work = b.f1_work;
      dropF1Work = false;
    }
  }
  if ("grad_date" in b) put("grad_date", typeof b.grad_date === "string" && /^\d{4}-\d{2}$/.test(b.grad_date) ? `${b.grad_date}-01` : null, "::date");
  // values the app does not know are left out, and said (the user's AI otherwise believes they were saved)
  const unknownValues: Record<string, string[]> = {};
  for (const [k, known] of [["target_roles", FUNCTION], ["target_places", PLACES]] as const) {
    // the user's AI: a list is needed (not a string), and an empty one would wipe the user's direction, so it must say `clear: true` (the app's own page needs neither)
    if (opts.fromAgent && Object.hasOwn(b, k)) {
      if (!Array.isArray(b[k])) return NextResponse.json({ error: "bad_values", field: k, not_known: [String(b[k]).slice(0, 40)], valid: Object.keys(known), reason: "not_a_list" }, { status: 400 });
      if (!(b[k] as unknown[]).length && b.clear !== true && !(Array.isArray(b.clear) && b.clear.includes(k)))
        return NextResponse.json({ error: "bad_values", field: k, not_known: [], valid: Object.keys(known), reason: "empty_list" }, { status: 400 });
    }
    const given = Array.isArray(b[k]) ? b[k] as unknown[] : [];
    const unknown = given.filter((r) => !(typeof r === "string" && Object.hasOwn(known, r))).map((r) => String(r).slice(0, 40));
    if (unknown.length) unknownValues[k] = unknown;
    // the user's AI handed in only values the app does not know: the answer already there is not emptied (an empty list still clears it)
    if (opts.fromAgent && given.length && unknown.length === given.length)
      return NextResponse.json({ error: "bad_values", field: k, not_known: unknown, valid: Object.keys(known) }, { status: 400 });
  }
  if ("target_roles" in b) put("target_roles", (Array.isArray(b.target_roles) ? b.target_roles : []).filter((r) => typeof r === "string" && Object.hasOwn(FUNCTION, r)), "::text[]");
  if ("target_places" in b) put("target_places", (Array.isArray(b.target_places) ? b.target_places : []).filter((r) => typeof r === "string" && Object.hasOwn(PLACES, r)), "::text[]");
  for (const k of ["school", "major", "display_name"]) if (k in b) put(k, str(b[k]));
  if ("degree" in b) put("degree", ["bachelor", "master", "phd", "other"].includes(String(b.degree)) ? b.degree : null);
  if ("seeking" in b) {
    // internship, full-time or both (profiles.seeking); null goes back to the answer worked out from the graduation date
    if (b.seeking !== null && !(typeof b.seeking === "string" && Object.hasOwn(SEEKING, b.seeking))) return bad("bad_request");
    put("seeking", b.seeking);
  }
  // There is no daily goal any more (DEC-017): a value sent for it (an old skill, an old page) is left out, and the answer says so.
  // profiles.daily_limit stays in old data and is never read or written.
  const ignored = ["daily_limit", "pref_view"].filter((k) => k in b);
  // How far the app and the user's AI may go when applying: only the user, on the web page, sets it. The older
  // apply_style (fast, careful, hands_off) is no longer written; one already stored is read by applyAuth() until the user saves this.
  if ("apply_style" in b) return bad("bad_apply_style");
  if ("apply_auth" in b) {
    if (opts.fromAgent) return bad("user_only");
    if (!isApplyAuth(b.apply_auth)) return bad("bad_apply_auth");
    onb.apply_auth = b.apply_auth;
  }
  // the GPA on resumes (off by default, lib/resume.ts gpaShown): the user on the settings page, or their AI when the user said so
  if ("resume_gpa" in b) {
    if (typeof b.resume_gpa !== "boolean") return bad("bad_resume_gpa");
    onb.resume_gpa = b.resume_gpa;
  }
  if ("email_alerts" in b) {
    if (!(EMAIL_ALERTS as readonly unknown[]).includes(b.email_alerts)) return bad("bad_email_alerts");
    onb.email_alerts = b.email_alerts;
  }
  if ("fetch_jobs" in b) {
    // "now": the user agreed that real jobs are fetched in the background right away; "later": after the profile is complete (the old behaviour)
    if (b.fetch_jobs !== "now" && b.fetch_jobs !== "later") return bad("bad_fetch_jobs");
    onb.fetch_jobs = b.fetch_jobs;
    fetchNow = b.fetch_jobs === "now";
  }
  if ("voluntary_answers" in b) {
    // The user's own answers to voluntary form questions: the page may change them (one key or several, the rest stay),
    // the user's AI may not (nor read them). Any value outside the closed lists refuses the whole save.
    if (opts.fromAgent) return bad("bad_request");
    const was = (await getProfile(userId))?.onboarding;
    const merged = mergeVoluntary(was, b.voluntary_answers);
    if (!merged) return bad("bad_voluntary");
    onb.voluntary_answers = merged;
    // which ones the user has answered themselves, one by one (lib/setup.ts): "Prefer not to say" chosen is an answer, a default never is
    onb.voluntary_set = [...new Set([...voluntaryAnswered(was), ...Object.keys(b.voluntary_answers as object)])];
  }
  if ("setup" in b) {
    // onboarding questions passed by ("skip": asked no more, reminded on the profile and settings pages) or left to each form ("self"), from the
    // page or from the user's AI when the user said so. The voluntary questions and the apply permission are the page's alone.
    const c = b.setup && typeof b.setup === "object" ? Object.keys(b.setup as object) : [];
    if (opts.fromAgent && c.some((k) => k.startsWith("voluntary.") || k === "apply_auth")) return bad("user_only");
    const merged = mergeSetup((await getProfile(userId))?.onboarding, b.setup);
    if (!merged) return bad("bad_setup");
    onb.setup = merged;
  }
  if ("setup_hush" in b) {
    // "don't remind me of the optional ones": the page only
    if (opts.fromAgent || typeof b.setup_hush !== "boolean") return bad("bad_request");
    onb.setup_hush = b.setup_hush;
  }
  if ("notice_read" in b) {
    if (opts.fromAgent || b.notice_read !== true) return bad("bad_request");
    // set once: the first acknowledgement stays
    noticeRead = true;
  }
  if ("locale" in b) {
    // the language the user is reading the product in: emails and AI text follow it
    if (b.locale !== "zh" && b.locale !== "en") return bad("bad_request");
    put("locale", b.locale);
    // a language someone chose (the switch, the profile, the user's AI) wins over the browser's from now on
    onb.locale_chosen = true;
  }
  if ("timezone" in b) {
    // The user's day (the daily limit, "today") is computed from this, by Intl in the app and by
    // "at time zone" in SQL: only a zone both accept is stored. Anything else is refused, not repaired.
    const tz = timeZoneOf(b.timezone);
    if (!tz || !(await q("select now() at time zone $1::text as t", [tz]).then(() => true, () => false))) return bad("bad_timezone");
    put("timezone", tz);
  }
  // merged into what is there: the interview's progress and the conversation's language live in the same column
  if ("onboarding_path" in b) {
    onb.path = b.onboarding_path === "resume" ? "resume" : "chat";
  }
  if ("resume_header" in b) {
    if (!b.resume_header || typeof b.resume_header !== "object") return bad("bad_request");
    const h = b.resume_header as Record<string, unknown>;
    // a key that is not sent keeps what is saved (the AI cannot read the saved values by default, so it could not send them back
    // along with the one it changes); to empty one, send it as an empty string
    const was = ((await q<{ h: Record<string, unknown> | null }>("select resume_header as h from profiles where user_id = $1", [u.id]))[0]?.h ?? {}) as Record<string, unknown>;
    const header = Object.fromEntries(["name", "email", "phone", "linkedin", "location", "website"].map((k) => [k, str(k in h ? h[k] : was[k], 200) ?? ""]));
    const onFile = typeof was.phone === "string" ? was.phone.trim() : "";
    const problem = headerProblem(header, onFile);
    if (problem) return bad(problem);
    // a number that is new here is written in one way ("+1 617 555 0123"); the one on file stays as it is until the user changes it
    if (header.phone && header.phone !== onFile) {
      const r = readPhone(header.phone);
      if (r.ok) { assumedUs = r.code === "1" && !codeIn(header.phone); header.phone = r.value; }
    }
    put("resume_header", json(header), "::jsonb");
  }
  if (Object.keys(onb).length || noticeRead || dropF1Work) {
    vals.push(json(onb));
    const patch = `${dropF1Work ? "(onboarding - 'f1_work')" : "onboarding"} || $${vals.length}::jsonb`;
    // notice_read_at is set once: the first acknowledgement stays
    set.push(noticeRead
      ? `onboarding = (${patch}) || case when onboarding ? 'notice_read_at' then '{}'::jsonb else jsonb_build_object('notice_read_at', to_char(now() at time zone 'utc', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')) end`
      : `onboarding = ${patch}`);
  }
  if (set.length) await q(`update profiles set ${set.join(", ")}, updated_at = now() where user_id = $1`, vals);

  const p = await getProfile(u.id);
  if (!p) return NextResponse.json({ error: "signin" }, { status: 401 });
  const missing = missingRequired(p);
  // one statement, and the same answer however often it runs: started once complete, stopped while something is missing
  const was = await q<{ was_not: boolean }>("select onboarded_at is null as was_not from profiles where user_id = $1", [u.id]);
  await q("update profiles set onboarded_at = case when $2::boolean then coalesce(onboarded_at, now()) else null end where user_id = $1",
    [u.id, missing.length === 0]);
  // the profile has just become complete: bring the first real jobs in now instead of at the next hourly look
  // or the user just agreed to fetch right away (fetch_jobs = "now"), before the profile is complete
  if ((!missing.length && was[0]?.was_not) || fetchNow) checkSoon();
  return NextResponse.json({ ok: true, missing: missing.map((m) => m.key), onboarded: !missing.length, timezone: p.timezone, locale: p.locale,
    fetch_jobs: p.onboarding?.fetch_jobs ?? null,
    apply_auth: applyAuth(p.onboarding), f1_work: f1Work(p.onboarding), email_alerts: p.onboarding?.email_alerts ?? null, resume_gpa: p.onboarding?.resume_gpa === true,
    notice_read_at: p.onboarding?.notice_read_at ?? null,
    ...(Object.keys(unknownValues).length ? { not_saved_values: unknownValues, not_saved_note: "These values are not ones the app knows, so they were left out; the rest was saved. Use the lists in `profile get` (allowed)." } : {}),
    ...(opts.fromAgent && assumedUs ? { phone_note: "The phone had no country code, so it was saved as a US number (+1). If it is not a US number, send it again with + and the country code." } : {}),
    ...(ignored.length ? { ignored, ignored_note: "There is no daily goal or list view any more: these were not saved." } : {}) });
}
