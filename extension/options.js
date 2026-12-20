// The extension's settings page. One setting so far: workdayBeta (on unless the user switched it off: never stored = on), read by workday.js.
// Its words are in the language of the Open JobHunt page, like the form panel's (i18n.js). The language part only says which language
// that is and how to change it (on the app's page); there is no switch here, so the extension and the app never disagree.
const T = (k, ...subs) => globalThis.__jhI18n.T(k, ...subs);
const $ = (id) => document.getElementById(id);
const box = $("workdayBeta");
chrome.storage.local.get("workdayBeta", (v) => { box.checked = !(v && v.workdayBeta === false); });
box.addEventListener("change", () => chrome.storage.local.set({ workdayBeta: box.checked }, () => {
  $("saved").textContent = T("optSaved");
}));
// ojLang (written by site.js) is there once the app's page has been open; without it the language is the browser's (i18n.js).
const pageSeen = new Promise((res) => { try { chrome.storage.local.get("ojLang", (v) => res(!chrome.runtime.lastError && !!(v && v.ojLang))); } catch (e) { res(false); } });
Promise.all([globalThis.__jhI18n.load(true), pageSeen]).then(([tag, seen]) => {
  // each language by its own name, never translated
  const name = tag === "zh-CN" ? "中文" : "English";
  $("title").textContent = T("optTitle");
  $("langTitle").textContent = T("optLang");
  $("langNow").textContent = T(seen ? "optLangNow" : "optLangUnknown", name);
  $("langHow").textContent = T("optLangHow");
  $("langKeep").textContent = T("optLangKeep");
  $("workdayTitle").textContent = T("wdBeta");
  $("workdayText").textContent = T("optWorkday");
});
