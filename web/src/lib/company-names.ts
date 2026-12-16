// Search puts a company first when what the user typed IS the company's name (Meta, Google, Bank of America), and only then. Not
// "data" for every company with "data" in its name: a common word finds jobs in the order it always did.
//
// Both sides are written the same way before they are compared: lower case, ".com" and punctuation gone, the legal ending
// (Inc, LLC, Ltd, Corp, Corporation, Co, Company) cut off. "Amazon.com", "Google LLC" and "Apple Inc." become amazon, google, apple.
// The SQL version (companyKeySql) must give what companyKey gives; scripts/search-company.test.mjs checks that they do.

const SUFFIX = "inc|llc|ltd|corp|corporation|co|company";

/** The name as it is compared: see the top of this file. */
export function companyKey(name: string): string {
  return String(name ?? "").toLowerCase().replace(/\.com\b/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim()
    .replace(new RegExp(`( (${SUFFIX}))+$`), "");
}

/** The same in SQL, for a column holding a company name. */
export const companyKeySql = (col: string) =>
  `regexp_replace(btrim(regexp_replace(regexp_replace(lower(${col}), '\\.com\\y', '', 'g'), '[^[:alnum:]]+', ' ', 'g')), '( (${SUFFIX}))+$', '')`;

/** What people call a company when it is not the whole name: typed word -> the names (as companyKey writes them) it stands for. */
const COMMON_NAMES: Record<string, string[]> = {
  meta: ["Meta Platforms"], facebook: ["Meta Platforms"], amazon: ["Amazon.com", "Amazon Web Services"], aws: ["Amazon Web Services"],
  cisco: ["Cisco Systems"], micron: ["Micron Technology"], citi: ["Citi", "Citigroup"], citibank: ["Citi", "Citibank", "Citigroup"],
  citigroup: ["Citi", "Citigroup"], hpe: ["Hewlett Packard Enterprise"], cadence: ["Cadence Design Systems"],
  bofa: ["Bank of America"], bankofamerica: ["Bank of America"], cvs: ["CVS Health"], dxc: ["DXC Technology"],
  thermofisher: ["Thermo Fisher Scientific"], "thermo fisher": ["Thermo Fisher Scientific"], pwc: ["PwC", "PricewaterhouseCoopers"],
  mgb: ["Mass General Brigham"], "mass general": ["Mass General Brigham"], "dana farber": ["Dana-Farber Cancer Institute"],
  cmu: ["Carnegie Mellon University"], "carnegie mellon": ["Carnegie Mellon University"], usc: ["University of Southern California"],
  "ut austin": ["University of Texas at Austin"], "penn state": ["Penn State University"], "ohio state": ["Ohio State University"],
  wustl: ["Washington University in St. Louis"], "washington university": ["Washington University in St. Louis"],
  uw: ["University of Washington"], upenn: ["University of Pennsylvania"], uchicago: ["University of Chicago"],
  tamu: ["Texas A&M University"], "texas a&m": ["Texas A&M University"], "applied materials": ["Applied Materials"],
  "analog devices": ["Analog Devices"], hewlett: ["Hewlett Packard Enterprise"], "red hat": ["Red Hat"], tiktok: ["TikTok", "ByteDance"],
};
const COMMON = new Map(Object.entries(COMMON_NAMES).map(([k, v]) => [companyKey(k), v.map(companyKey)]));

/** The company names (companyKey form) a search text may be the name of: the text itself and what it is short for. */
export function typedCompanyKeys(kw: string): string[] {
  const k = companyKey(kw);
  if (!k) return [];
  return [...new Set([k, ...(COMMON.get(k) ?? []), ...(COMMON.get(k.replace(/ /g, "")) ?? [])])];
}
