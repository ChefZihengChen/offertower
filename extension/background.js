// Keeps each job's pack (from the apply page of the Open JobHunt app on this computer) until the hiring system's page
// asks for it, and sends the result back to that app with the pack's token. Packs live in session storage: gone when
// the browser closes. The app runs on this computer only, on any port: http://127.0.0.1:<port> or http://localhost:<port>.
const TTL = 6 * 3600 * 1000;
const ATS = /^https:\/\/(job-boards\.greenhouse\.io|boards\.greenhouse\.io|jobs\.ashbyhq\.com|jobs\.lever\.co|[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com)\//;
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);
const fromSite = (s) => {
  if (!s.url) return false;
  try {
    const u = new URL(s.url);
    return u.protocol === "http:" && LOCAL_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
};
const fromAts = (s) => !!s.url && ATS.test(s.url);

async function getPack(key) {
  const k = "job:" + key;
  const v = (await chrome.storage.session.get(k))[k];
  return v && Date.now() - v.at < TTL ? v : null;
}

async function prune() {
  const all = await chrome.storage.session.get(null);
  const old = Object.keys(all).filter((k) => k.startsWith("job:") && Date.now() - (all[k].at || 0) > TTL);
  if (old.length) await chrome.storage.session.remove(old);
}

async function post(pack, path, data) {
  try {
    const r = await fetch(`${pack.site}/api/ext/${path}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: pack.token, ...data }),
    });
    return r.ok;
  } catch (e) {
    return false;
  }
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  (async () => {
    if (m.type === "handoff" && fromSite(sender)) {
      const p = m.payload;
      if (!p || typeof p.key !== "string" || typeof p.token !== "string") return reply({ ok: false });
      await prune();
      const site = new URL(sender.url).origin; // results go back only to the local app that handed the pack over
      // the "next one" link must lead back to that same app (it is shown on the hiring system's page)
      const next_url = typeof p.next_url === "string" && p.next_url.startsWith(site + "/") ? p.next_url : null;
      await chrome.storage.session.set({ ["job:" + p.key]: { ...p, next_url, site, at: Date.now(), applied: false } });
      return reply({ ok: true, key: p.key });
    }
    if (!fromAts(sender)) return reply(null);
    if (m.type === "get") return reply(await getPack(m.key));
    if (m.type === "last") {
      const { last } = await chrome.storage.session.get("last");
      // only what recording the application needs: never the answers, the resume or the token (see ats.js)
      const pack = last && Date.now() - last.at < 15 * 60 * 1000 ? await getPack(last.key) : null;
      return reply(pack ? { key: pack.key, applied: pack.applied, next_url: pack.next_url } : null);
    }
    const pack = await getPack(m.key);
    if (!pack) return reply({ ok: false });
    if (m.type === "filled") {
      await chrome.storage.session.set({ last: { key: m.key, at: Date.now() } });
      post(pack, "report", { ...m.data, version: chrome.runtime.getManifest().version });
      return reply({ ok: true });
    }
    if (m.type === "applied") {
      if (pack.applied) return reply({ ok: true, next: pack.next_url });
      const ok = await post(pack, "applied", { how: m.how });
      if (ok) await chrome.storage.session.set({ ["job:" + m.key]: { ...pack, applied: true } });
      return reply({ ok, next: pack.next_url });
    }
    reply(null);
  })();
  return true;
});
