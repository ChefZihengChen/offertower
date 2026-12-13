import "server-only";
import { cookies, headers } from "next/headers";
import { localeFromAcceptLanguage, tFor, type Locale } from "./i18n";

export async function getLocale(): Promise<Locale> {
  const c = (await cookies()).get("lang")?.value;
  if (c === "en" || c === "zh") return c;
  return localeFromAcceptLanguage((await headers()).get("accept-language"));
}

export async function getT() {
  const locale = await getLocale();
  return { locale, t: tFor(locale) };
}
