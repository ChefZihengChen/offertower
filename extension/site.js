// On the Open JobHunt app's own pages (this computer): says the extension is here, and passes the pack the apply page hands over to the
// background, which keeps it for the hiring system's page. Accepts messages only from this page itself.
document.documentElement.dataset.jhExt = chrome.runtime.getManifest().version;
window.addEventListener("message", (e) => {
  if (e.source !== window || e.origin !== location.origin) return;
  const m = e.data;
  if (!m || m.source !== "jh-page" || m.type !== "handoff" || !m.payload) return;
  chrome.runtime.sendMessage({ type: "handoff", payload: m.payload }, (res) => {
    window.postMessage({ source: "jh-ext", type: "handoff-ok", ok: !!(res && res.ok), key: res && res.key }, location.origin);
  });
});
