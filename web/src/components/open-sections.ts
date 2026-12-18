// Which sections of a page of folding sections ("我的档案", "设置") the user left open: the cookie's name and how it is read
// and written. No imports, so the server (the page) and the browser (Sections.tsx) use the same rules. A cookie and not
// localStorage, because the server draws the page with the right sections open: otherwise all would show closed first
// and then jump open. Each page keeps its own cookie, so opening a section on one page opens nothing on the other.

export const PROFILE_OPEN = "oj_profile_open";
export const SETTINGS_OPEN = "oj_settings_open";

/** The names in the cookie's value ("facts.resume"). Anything that cannot be a section's name is left out. */
export const readOpen = (value: string | null | undefined): string[] =>
  [...new Set((value ?? "").split(".").filter((x) => /^[a-z][a-z0-9-]{0,30}$/.test(x)))];

/** The whole cookie, kept for a year. */
export const openCookie = (cookie: string, names: string[]) => `${cookie}=${names.join(".")}; path=/; max-age=31536000; samesite=lax`;

/** The names out of the browser's cookie text (document.cookie). */
export const openIn = (cookie: string, all: string) =>
  readOpen(all.split("; ").find((x) => x.startsWith(`${cookie}=`))?.slice(cookie.length + 1));
