import "server-only";
import { cookies, headers } from "next/headers";
import { tFor, type Locale } from "./i18n";

export async function getLocale(): Promise<Locale> {
  const c = (await cookies()).get("lang")?.value;
  if (c === "en" || c === "zh") return c;
  const al = (await headers()).get("accept-language") ?? "";
  return /^en/i.test(al) && !/zh/i.test(al) ? "en" : "zh";
}

export async function getT() {
  const locale = await getLocale();
  return { locale, t: tFor(locale) };
}
