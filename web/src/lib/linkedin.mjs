// LinkedIn is never requested (by the server or by the page): the user pastes the posting. No node modules here (a plain .mjs, as the other shared parts), so the
// browser side (app/add/AddForm.tsx) can use it too.

/** LinkedIn and its short links, lnkd.in. */
export const isLinkedInHost = (host) => {
  const h = host.toLowerCase().replace(/\.$/, "");
  return h === "linkedin.com" || h.endsWith(".linkedin.com") || h === "lnkd.in" || h.endsWith(".lnkd.in");
};

/** True for a link to LinkedIn, with or without https:// in front. */
export function isLinkedInUrl(raw) {
  const s = raw.trim();
  try { return isLinkedInHost(new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : `https://${s}`).hostname); } catch { return false; }
}
