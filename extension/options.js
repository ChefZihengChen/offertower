// The extension's settings page. One setting so far: workdayBeta (off unless the user turns it on), read by workday.js.
const T = (k) => chrome.i18n.getMessage(k) || k;
document.getElementById("title").textContent = T("optTitle");
document.getElementById("workdayText").textContent = T("optWorkday");
const box = document.getElementById("workdayBeta");
chrome.storage.local.get("workdayBeta", (v) => { box.checked = !!(v && v.workdayBeta); });
box.addEventListener("change", () => chrome.storage.local.set({ workdayBeta: box.checked }, () => {
  document.getElementById("saved").textContent = T("optSaved");
}));
