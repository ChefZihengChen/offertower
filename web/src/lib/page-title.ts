import "server-only";
import type { Metadata } from "next";
import { getT } from "./locale";

/** The browser tab's title of a page, in the interface language ("岗位库 · Open JobHunt" or "Jobs · Open JobHunt"; the " · Open JobHunt"
 *  part comes from the template in app/layout.tsx). A page uses it as `export const generateMetadata = () => titled("岗位库", "Jobs")`. */
export async function titled(zh: string, en: string): Promise<Metadata> {
  const { t } = await getT();
  return { title: t(zh, en) };
}
