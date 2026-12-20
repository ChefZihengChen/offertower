// The words the extension shows (ats.js, workday.js, the options page) in the language of the Open JobHunt app's page, not of Chrome.
// Which language, in this order:
//   1. ojLang in chrome.storage.local: the language the app's page had the last time it was open (written by site.js)
//   2. the first of navigator.languages that is Chinese (zh...) or English (en...)
//   3. English
// The words come from extension/_locales/<language>/messages.json, the one source of them. A page of a company's site cannot read
// those files (they are not web-accessible: that would tell every website the extension is installed), so the background reads
// them and hands them over with the message { type: "dict" }. Until they arrive, or if they never do, chrome.i18n answers (Chrome's own language).
// Plain script, no import: it is a content script before ats.js / workday.js, and a <script> in the options page.
(() => {
  if (globalThis.__jhI18n) return;
  const FOLDER = { en: "en", zh: "zh_CN" };

  /** "zh" | "en": what ojLang and the browser's language list say (see the order above). */
  function pickLang(stored, navLangs) {
    if (stored === "zh" || stored === "en") return stored;
    for (const l of Array.isArray(navLangs) ? navLangs : []) {
      const s = String(l || "").toLowerCase();
      if (/^zh(?![a-z])/.test(s)) return "zh";
      if (/^en(?![a-z])/.test(s)) return "en";
    }
    return "en";
  }

  /** The text of one message with its $1..$9 filled in, the way chrome.i18n.getMessage does: $$ is a dollar sign, $name$ is a
   *  placeholder of the message (its "content", which may itself be $1), a missing substitution is empty, any other $ stays. */
  function fill(entry, subs) {
    const text = entry && typeof entry.message === "string" ? entry.message : "";
    const ph = {};
    for (const [n, p] of Object.entries((entry && entry.placeholders) || {})) ph[n.toLowerCase()] = p && typeof p.content === "string" ? p.content : "";
    const sub = (s) => s.replace(/\$([1-9])/g, (_, i) => (subs[Number(i) - 1] == null ? "" : String(subs[Number(i) - 1])));
    let out = "";
    for (let i = 0; i < text.length; i++) {
      if (text[i] !== "$") { out += text[i]; continue; }
      const named = /^\$([A-Za-z0-9_@]+)\$/.exec(text.slice(i));
      if (text[i + 1] === "$") { out += "$"; i++; }
      else if (named && Object.hasOwn(ph, named[1].toLowerCase())) { out += sub(ph[named[1].toLowerCase()]); i += named[0].length - 1; }
      else if (/[1-9]/.test(text[i + 1] || "")) { out += subs[Number(text[i + 1]) - 1] == null ? "" : String(subs[Number(text[i + 1]) - 1]); i++; }
      else out += "$";
    }
    return out;
  }

  const state = { lang: "en", dict: null };
  /** T(key, ...subs): the words in the chosen language (English for a key the language lacks; Chrome's own answer before the
   *  dictionary has arrived; the key itself when nobody knows it). */
  function T(key, ...subs) {
    const d = state.dict;
    const entry = d && ((d[FOLDER[state.lang]] && d[FOLDER[state.lang]][key]) || (d.en && d.en[key]));
    if (entry) return fill(entry, subs);
    try { return chrome.i18n.getMessage(key, subs.map(String)) || key; } catch (e) { return key; }
  }

  /** Looks at the stored language and the browser's, asks the background for the words, and says which language it is
   *  ("zh-CN" | "en", also put on <html lang> when `setHtml`). Never throws; without the words T falls back to chrome.i18n. */
  async function load(setHtml) {
    const stored = await new Promise((res) => { try { chrome.storage.local.get("ojLang", (v) => res(chrome.runtime.lastError ? null : v && v.ojLang)); } catch (e) { res(null); } });
    state.lang = pickLang(stored, typeof navigator !== "undefined" ? navigator.languages : []);
    const d = await new Promise((res) => { try { chrome.runtime.sendMessage({ type: "dict" }, (r) => res(chrome.runtime.lastError ? null : r)); } catch (e) { res(null); } });
    if (d && typeof d === "object" && d.en) state.dict = d;
    const tag = state.lang === "zh" ? "zh-CN" : "en";
    if (setHtml && typeof document !== "undefined") document.documentElement.lang = tag;
    return tag;
  }

  // Text of the company's form (a question, an answer) sits in the panel among our own words: en(s) marks it, rich(text, esc) turns
  // the marks into <span lang="en"> (after escaping), plain(text) takes them away again (for title="" and the like).
  const OPEN = "\u0001", CLOSE = "\u0002";
  const strip = (s) => String(s == null ? "" : s).replace(/[\u0001\u0002]/g, "");
  const en = (s) => (strip(s) ? OPEN + strip(s) + CLOSE : "");
  const plain = (s) => strip(s);
  const rich = (s, esc) => esc(String(s == null ? "" : s)).split(OPEN).join('<span lang="en">').split(CLOSE).join("</span>");

  globalThis.__jhI18n = { T, load, pickLang, fill, state, en, plain, rich };
})();
