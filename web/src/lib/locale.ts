import "server-only";
import { cookies, headers } from "next/headers";
import { cache } from "react";
import { getUser } from "./auth";
import { one } from "./db";
import { localeFromAcceptLanguage, tFor, type Locale } from "./i18n";

/** The interface language, in this order: the switch on this browser (cookie "lang"); a language the user chose
 *  before, on any address of the app (localhost or 127.0.0.1 have cookies of their own) or through their AI, kept on
 *  the profile; the browser's own languages. The profile's locale counts only once chosen: every new profile starts
 *  with "zh" in the database, which is not a choice. */
export const getLocale = cache(async (): Promise<Locale> => {
  const c = (await cookies()).get("lang")?.value;
  if (c === "en" || c === "zh") return c;
  const chosen = await chosenLocale().catch(() => null);
  if (chosen) return chosen;
  return localeFromAcceptLanguage((await headers()).get("accept-language"));
});

async function chosenLocale(): Promise<Locale | null> {
  const u = await getUser();
  const p = await one<{ locale: string; chosen: boolean }>(
    "select locale, coalesce((onboarding->>'locale_chosen')::boolean, false) as chosen from profiles where user_id = $1", [u.id]);
  return p?.chosen && (p.locale === "en" || p.locale === "zh") ? p.locale : null;
}

export async function getT() {
  const locale = await getLocale();
  return { locale, t: tFor(locale) };
}
