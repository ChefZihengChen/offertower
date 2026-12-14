import "server-only";
import { NextResponse } from "next/server";
import { json, q } from "@/lib/db";
import { getProfile } from "@/lib/feed";
import { FUNCTION, PLACES, SEEKING, VISA } from "@/lib/labels";
import { headerProblem, missingRequired, timeZoneOf } from "@/lib/required";

const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

// Changes to the profile, from the profile page (api/profile) and from the user's own AI (api/agent): the required
// answers, school and major, the resume header, the time zone, the interface language, the view preference. When the
// required answers and the resume header are complete, onboarded_at is set and the daily feed starts. A value that
// cannot be used is refused with a fixed code and nothing is saved; it is never stored "as close as we could".
export async function saveProfile(userId: string, b: Record<string, unknown>) {
  const u = { id: userId };
  const set: string[] = [];
  const vals: unknown[] = [u.id];
  const put = (col: string, v: unknown, cast = "") => { vals.push(v); set.push(`${col} = $${vals.length}${cast}`); };
  const str = (v: unknown, n = 120) => (typeof v === "string" ? v.trim().slice(0, n) || null : null);

  if ("needs_sponsor" in b) put("needs_sponsor", typeof b.needs_sponsor === "boolean" ? b.needs_sponsor : null);
  if ("show_no_sponsor" in b) put("show_no_sponsor", b.show_no_sponsor === true);
  if ("visa_status" in b) put("visa_status", typeof b.visa_status === "string" && b.visa_status in VISA ? b.visa_status : null);
  if ("grad_date" in b) put("grad_date", typeof b.grad_date === "string" && /^\d{4}-\d{2}$/.test(b.grad_date) ? `${b.grad_date}-01` : null, "::date");
  if ("target_roles" in b) put("target_roles", (Array.isArray(b.target_roles) ? b.target_roles : []).filter((r) => typeof r === "string" && r in FUNCTION), "::text[]");
  if ("target_places" in b) put("target_places", (Array.isArray(b.target_places) ? b.target_places : []).filter((r) => typeof r === "string" && r in PLACES), "::text[]");
  for (const k of ["school", "major", "display_name"]) if (k in b) put(k, str(b[k]));
  if ("degree" in b) put("degree", ["bachelor", "master", "phd", "other"].includes(String(b.degree)) ? b.degree : null);
  if ("seeking" in b) {
    // internship, full-time or both (profiles.seeking); null goes back to the answer worked out from the graduation date
    if (b.seeking !== null && !(typeof b.seeking === "string" && b.seeking in SEEKING)) return bad("bad_request");
    put("seeking", b.seeking);
  }
  if ("daily_limit" in b) {
    // how many jobs the user wants to apply to a day (the counter and the "past your goal" question use it)
    const n = b.daily_limit;
    if (typeof n !== "number" || !Number.isInteger(n) || n < 1 || n > 50) return bad("bad_daily_limit");
    put("daily_limit", n);
  }
  if ("pref_view" in b) put("pref_view", b.pref_view === "list" || b.pref_view === "swipe" ? b.pref_view : null);
  if ("locale" in b) {
    // the language the user is reading the product in: emails and AI text follow it
    if (b.locale !== "zh" && b.locale !== "en") return bad("bad_request");
    put("locale", b.locale);
    // a language someone chose (the switch, the profile, the user's AI) wins over the browser's from now on
    set.push(`onboarding = onboarding || '{"locale_chosen": true}'::jsonb`);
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
    vals.push(json({ path: b.onboarding_path === "resume" ? "resume" : "chat" }));
    set.push(`onboarding = onboarding || $${vals.length}::jsonb`);
  }
  if ("resume_header" in b) {
    if (!b.resume_header || typeof b.resume_header !== "object") return bad("bad_request");
    const h = b.resume_header as Record<string, unknown>;
    const header = Object.fromEntries(["name", "email", "phone", "linkedin", "location", "website"].map((k) => [k, str(h[k], 200) ?? ""]));
    const problem = headerProblem(header);
    if (problem) return bad(problem);
    put("resume_header", json(header), "::jsonb");
  }
  if (set.length) await q(`update profiles set ${set.join(", ")}, updated_at = now() where user_id = $1`, vals);

  const p = await getProfile(u.id);
  if (!p) return NextResponse.json({ error: "signin" }, { status: 401 });
  const missing = missingRequired(p);
  // one statement, and the same answer however often it runs: started once complete, stopped while something is missing
  await q("update profiles set onboarded_at = case when $2::boolean then coalesce(onboarded_at, now()) else null end where user_id = $1",
    [u.id, missing.length === 0]);
  return NextResponse.json({ ok: true, missing: missing.map((m) => m.key), onboarded: !missing.length, timezone: p.timezone, locale: p.locale });
}
