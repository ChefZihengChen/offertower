// On the Open JobHunt app's own pages (this computer): says the extension is here, and passes what the app's page hands
// over to the background: the pack of one job ("handoff"), or a batch of packs (any number; at most 5 forms are open at a time) and what to do with it
// ("batch-start", "batch-add": more packs for the batch going on, "batch-get", "batch-focus", "batch-end", "batch-mark": payload { card_id, applied: true | false } when the
// user marks a form applied on the app's page, or takes that back), or "revoke": the user no longer allows filling, so every pack
// not yet used is cleared and the open forms stop (answered with a batch-state for "revoke", no items). What comes back is posted to the page as
// { source: "jh-ext", type: "handoff-ok" } or { source: "jh-ext", type: "batch-state", for, ok, items, active, rejected }
// (items: [{ card_id, state, filled, left, check, captcha }]); the background also pushes the batch's state whenever
// it changes. Accepts messages only from this page itself.
// data-jh-ext is the extension's version: the app tells from it whether a batch is supported (0.4.0 and later) and whether it may queue with "batch-add" (0.5.0 and later).
document.documentElement.dataset.jhExt = chrome.runtime.getManifest().version;
// The page's language (<html lang>: "zh-CN" or "en"), written down as ojLang for the words the extension shows (i18n.js). The app
// changes the language without reloading the page, so the lang attribute is watched; the language is also written down whenever the
// page hands something over, so a form opened from it speaks the page's language.
let seenLang = null;
const noteLang = () => {
  const l = String((document.documentElement && document.documentElement.lang) || "").toLowerCase();
  const lang = /^zh(?![a-z])/.test(l) ? "zh" : /^en(?![a-z])/.test(l) ? "en" : null;
  if (!lang || lang === seenLang) return;
  seenLang = lang;
  try { chrome.storage.local.set({ ojLang: lang }); } catch (e) { /* the extension was reloaded: this page's script is stale */ }
};
noteLang();
new MutationObserver(noteLang).observe(document.documentElement, { attributes: true, attributeFilter: ["lang"] });
const say = (m) => window.postMessage({ source: "jh-ext", ...m }, location.origin);
window.addEventListener("message", (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const m = e.data;
  if (!m || m.source !== "jh-page" || typeof m.type !== "string") return;
  if (m.type === "handoff" || m.type === "batch-start" || m.type === "batch-add") { seenLang = null; noteLang(); }
  if (m.type === "handoff" && m.payload) {
    chrome.runtime.sendMessage({ type: "handoff", payload: m.payload }, (res) => {
      const r = chrome.runtime.lastError ? null : res;
      say({ type: "handoff-ok", ok: !!(r && r.ok), key: r && r.key, ...(r && typeof r.reason === "string" ? { reason: r.reason } : {}) });
    });
    return;
  }
  const body = { "batch-start": () => ({ packs: m.payload && m.payload.packs }), "batch-add": () => ({ packs: m.payload && m.payload.packs }), "batch-get": () => ({}),
    "batch-focus": () => ({ card_id: m.payload && m.payload.card_id }), "batch-end": () => ({}), "revoke": () => ({}),
    "batch-mark": () => ({ card_id: m.payload && m.payload.card_id, applied: m.payload && m.payload.applied }) }[m.type];
  if (!body) return;
  chrome.runtime.sendMessage({ type: m.type, ...body() }, (res) => {
    const r = chrome.runtime.lastError ? null : res;
    say({ type: "batch-state", for: r && r.for === "start" ? "start" : m.type === "revoke" ? "revoke" : m.type.slice(6), ok: !!(r && r.ok), items: (r && r.items) || [], active: !!(r && r.active), rejected: (r && r.rejected) || [] });
  });
});
// the background tells the page when a form's state changes
chrome.runtime.onMessage.addListener((m) => {
  if (m && m.type === "batch-state-push") say({ type: "batch-state", for: "push", ok: true, items: m.items || [], active: !!m.active, rejected: [] });
});
