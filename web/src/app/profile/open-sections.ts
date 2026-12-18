// Which sections of "我的档案" the user left open: the cookie's name and how it is read and written. No imports, so the
// server (page.tsx) and the browser (ProfileSections.tsx) use the same rules. A cookie and not localStorage, because the
// server draws the page with the right sections open: otherwise all would show closed first and then jump open.

export const OPEN_COOKIE = "oj_profile_open";

/** The names in the cookie's value ("facts.resume"). Anything that cannot be a section's name is left out. */
export const readOpen = (value: string | null | undefined): string[] =>
  [...new Set((value ?? "").split(".").filter((x) => /^[a-z][a-z-]{0,30}$/.test(x)))];

/** The whole cookie, kept for a year. */
export const openCookie = (names: string[]) => `${OPEN_COOKIE}=${names.join(".")}; path=/; max-age=31536000; samesite=lax`;

/** The names out of the browser's cookie text (document.cookie). */
export const openIn = (all: string) =>
  readOpen(all.split("; ").find((x) => x.startsWith(`${OPEN_COOKIE}=`))?.slice(OPEN_COOKIE.length + 1));
