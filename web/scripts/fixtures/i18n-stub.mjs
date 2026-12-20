// For the browser tests that stand in for the extension's background (Playwright addInitScript, run AFTER the script that makes
// window.chrome): adds what extension/i18n.js asks for.
//   - the message { type: "dict" } is answered with both languages' messages.json (as background.js does), and is not passed on
//     (so the tests' own lists of messages stay as they were)
//   - chrome.storage.local.get("ojLang") answers `lang` ("zh" | "en", or null: the page was never opened), unless the test
//     sets window.__ojLang itself (also "zh" | "en" | null)
// i18nStub is one plain function: it is sent to the browser as text, so it may use nothing from outside itself.
import fs from "node:fs";
import path from "node:path";

export function i18nStub({ dict, lang }) {
  const c = window.chrome;
  const rt = c.runtime;
  const orig = rt.sendMessage.bind(rt);
  rt.sendMessage = (m, cb) => (m && m.type === "dict" ? cb(structuredClone(dict)) : orig(m, cb));
  if (!c.storage) c.storage = { local: {} };
  const og = c.storage.local.get && c.storage.local.get.bind(c.storage.local);
  c.storage.local.get = (k, cb) => {
    if (k === "ojLang") { const v = "__ojLang" in window ? window.__ojLang : lang; return cb(v ? { ojLang: v } : {}); }
    return og ? og(k, cb) : cb({});
  };
}

/** Both languages' messages.json, as background.js hands them over. */
export const DICT = Object.fromEntries(["en", "zh_CN"].map((l) =>
  [l, JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "..", "..", "extension", "_locales", l, "messages.json"), "utf8"))]));

/** "zh_CN" | "en" (a folder of extension/_locales) -> "zh" | "en" (what site.js stores as ojLang). */
export const langOf = (locale) => (String(locale).startsWith("zh") ? "zh" : "en");
