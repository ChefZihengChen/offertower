import { cleanCompany, UNKNOWN_COMPANY } from "@/app/add/posting";
import type { T } from "@/lib/i18n";

// A pasted posting may name no company, and the user may leave it out: it is then kept as UNKNOWN_COMPANY, which is a mark and
// not a name. The pages never show that mark: where there is room for a name they say that none was given.

/** The company's name, or "" when none is known. */
export const realCompany = (name: string | null | undefined) => { const n = cleanCompany(name); return n === UNKNOWN_COMPANY ? "" : n; };

/** What stands where the name would be. */
export const companyWord = (t: T, name: string | null | undefined) => realCompany(name) || t("没填公司", "No company given");
