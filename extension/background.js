// Keeps each job's pack (from the apply page of the Open JobHunt app on this computer) until the hiring system's page
// asks for it, and sends the result back to that app with the pack's token. Packs live in session storage: gone when
// the browser closes. The app runs on this computer only, on any port: http://127.0.0.1:<port> or http://localhost:<port>.
//
// A batch: the apply list hands over any number of packs ("batch-start", and "batch-add" for more later). At most 5 forms are
// open at a time; the rest wait and open as room is made. The first form opens in front and is filled
// at once; the others open in the background and are filled when the user switches to them (state on_focus), because the
// browser slows a tab that is not shown so much that a long form takes minutes there (see FILL_HIDDEN). The batch's state
// is kept in session storage, not in this worker's memory: the browser stops the worker whenever it is idle, and what
// moves the batch on is the events that wake it (a message from a form's page, a tab closing or switching, the app
// asking with "batch-get"). "revoke" (the user no longer allows filling) clears every pack and the batch and tells the
// open forms to stop. When the app says only ONE job's AI is stopped ("card_stopped"), only that job's pack goes and only its
// form stops (its row in the batch becomes "stopped"); "ai_stopped", or any other 403, is a full revoke. Nothing here opens a page other than a Greenhouse, Ashby or Lever application, and nothing
// clicks anything.
const TTL = 6 * 3600 * 1000;
const ATS = /^https:\/\/(job-boards\.greenhouse\.io|boards\.greenhouse\.io|jobs\.ashbyhq\.com|jobs\.lever\.co|[a-z0-9-]+\.wd\d+\.myworkdayjobs\.com)\//;
// the pages a batch may open: the three systems' own https domains
const BATCH_URL = /^https:\/\/(job-boards\.greenhouse\.io|boards\.greenhouse\.io|jobs\.ashbyhq\.com|jobs\.lever\.co)\//;
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost"]);
// No limit on how many forms a batch holds, but at most OPEN_AT_ONCE are open (and not finished) at a time: the rest wait, and
// the next one opens in the background when one is submitted, closed, stopped, timed out, has no form, or is marked applied.
// The only ceiling is the room in chrome.storage.session (each pack carries a base64 resume): a pack that does not fit is
// rejected with "too_many" and the ones already kept carry on.
const OPEN_AT_ONCE = 5;
const OPEN_STATES = ["filling", "on_focus", "filled"];
const FILL_MS = 240 * 1000;        // a form that has not finished by then is "timeout"
// A tab that is not shown is slowed by the browser. true: its form is filled in the background all the same, one form at
// a time (the next opens when one is filled or has timed out); false: the form is filled when the user switches to it
// (state on_focus) and every form is opened at once. Measured in a real Chromium: a 10-field form took 18 s and a
// 40-field form 260 s in a background tab, against 5 s and 10 s in front. So: false.
const FILL_HIDDEN = false;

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

/** The job key a hiring system's page address stands for (the same rule as ats.js and workday.js), or null. */
function keyOfUrl(url) {
  let u;
  try { u = new URL(url); } catch { return null; }
  const p = u.pathname.split("/").filter(Boolean);
  const h = u.hostname.toLowerCase();
  let k = null;
  if (/(^|\.)greenhouse\.io$/.test(h)) {
    if (p[0] === "embed") { const b = u.searchParams.get("for"), t = u.searchParams.get("token"); k = b && t ? `greenhouse:${b}:${t}` : null; }
    else k = p[1] === "jobs" && p[2] ? `greenhouse:${p[0]}:${p[2]}` : null;
  } else if (/(^|\.)ashbyhq\.com$/.test(h)) k = p.length >= 2 ? `ashby:${p[0]}:${p[1]}` : null;
  else if (/(^|\.)lever\.co$/.test(h)) k = p.length >= 2 ? `lever:${p[0]}:${p[1]}` : null;
  return k ? k.toLowerCase() : null;
}
/** Does a pack's key belong to the page asking for it? A page gets only the pack of its own job. */
function keyFits(key, url) {
  if (typeof key !== "string" || !url) return false;
  let u;
  try { u = new URL(url); } catch { return false; }
  const wd = /^([a-z0-9-]+)\.(wd\d+)\.myworkdayjobs\.com$/i.exec(u.hostname);
  if (wd) return key.startsWith(`workday:${wd[1]}/${wd[2]}/`.toLowerCase());
  return keyOfUrl(url) === key;
}
const boardOf = (url) => { try { return new URL(url).pathname.split("/").filter(Boolean)[0] || ""; } catch { return ""; } };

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

const ASK_MS = 2000;

/** Before a pack goes to a form page, ask the local app whether the user still allows filling (the user may have taken the
 *  permission away in another browser, where this extension could not be told). "yes" only for a 200 that says ok; a 403
 *  is "no"; anything else (no connection, no answer in 2 seconds, 401, 404, 5xx, an odd body) is "unknown": nothing is
 *  filled this time, and it is never taken as a yes. */
async function allowed(pack) {
  const ctl = typeof AbortController === "function" ? new AbortController() : null;
  let timer = null;
  try {
    const r = await Promise.race([
      fetch(`${pack.site}/api/ext/allowed`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token: pack.token }), signal: ctl ? ctl.signal : undefined,
      }),
      new Promise((_, no) => { timer = setTimeout(() => { if (ctl) ctl.abort(); no(new Error("timeout")); }, ASK_MS); }),
    ]);
    if (r.status === 403) {
      // The app says why (see web/src/lib/guard): "card_stopped" (only this job's AI is stopped) or "ai_stopped" (all AI, or the
      // whole "fill forms" kind). Anything else, no body, or a card number that is not this pack's: the old way, everything goes.
      let body = null;
      try { body = await Promise.race([r.json(), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), ASK_MS))]); } catch (e) { body = null; }
      if (body && body.code === "ai_stopped") return "ai";
      if (body && body.code === "card_stopped" && Number.isInteger(body.card_id) && (!Number.isInteger(pack.card_id) || pack.card_id === body.card_id)) return "card";
      return "no";
    }
    if (r.status !== 200) return "unknown";
    const body = await Promise.race([r.json(), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), ASK_MS))]);
    return body && body.ok === true ? "yes" : "unknown";
  } catch (e) {
    return "unknown";
  } finally {
    clearTimeout(timer);
  }
}

/** A form page asks for its pack. The app is asked first, and what is handed over is judged when its answer is in, not
 *  before: the answer takes time, and in that time the user may have revoked (and allowed again, with a new pack), the
 *  batch may have ended or changed. So after a "yes" the pack and the batch are read again inside the lock, and the pack
 *  goes out only if no revoke happened meanwhile and it is still the very pack that was asked about.
 *  Gives { pack, batch } to hand over, or { no } with the reply for the page (null: there is no pack). */
async function admit(key) {
  const k = "job:" + key;
  const s0 = await chrome.storage.session.get([k, "revokeN"]);   // one read: the pack and the count it was asked under
  const pack = s0[k] && Date.now() - s0[k].at < TTL ? s0[k] : null;
  if (!pack) return { no: null };
  const n0 = s0.revokeN || 0;
  const a = await allowed(pack);
  if (a === "no" || a === "ai") return { no: await revoke(a === "ai" ? "ai" : null).then(() => ({ blocked: "revoked", ...(a === "ai" ? { scope: "ai" } : {}) })) };
  if (a === "card") return { no: await stopCard(key, pack.token, n0) };
  if (a !== "yes") return { no: { blocked: "unconfirmed" } };
  return locked(async () => {
    const s1 = await chrome.storage.session.get([k, "revokeN", "batch"]);
    if ((s1.revokeN || 0) !== n0) return { no: { blocked: "revoked" } };           // a revoke happened while the app was answering
    const now = s1[k] && Date.now() - s1[k].at < TTL ? s1[k] : null;
    if (!now) return { no: null };
    if (now.token !== pack.token) return { no: { blocked: "unconfirmed" } };       // another pack took its place: the answer was not about it
    return { pack: now, batch: s1.batch || null };
  });
}

/** A form that already has its pack asks again, before it attaches the resume and between fields (the user may have taken the
 *  permission away since). Gives only { ok: true } or { blocked: "revoked" | "unconfirmed" }, never the pack. Same rules as
 *  "admit": a 403 is a revoke; a revoke while the app answers wins; a pack that was replaced is not vouched for. */
async function recheck(key) {
  const k = "job:" + key;
  const s0 = await chrome.storage.session.get([k, "revokeN"]);
  const pack = s0[k] && Date.now() - s0[k].at < TTL ? s0[k] : null;
  if (!pack) return (await stoppedReply(key)) || { blocked: "revoked" };   // no pack any more: whatever took it, this form must stop
  const n0 = s0.revokeN || 0;
  const a = await allowed(pack);
  if (a === "no" || a === "ai") { await revoke(a === "ai" ? "ai" : null); return { blocked: "revoked", ...(a === "ai" ? { scope: "ai" } : {}) }; }
  if (a === "card") return stopCard(key, pack.token, n0);
  if (a !== "yes") return { blocked: "unconfirmed" };
  return locked(async () => {
    const s1 = await chrome.storage.session.get([k, "revokeN"]);
    if ((s1.revokeN || 0) !== n0 || !s1[k]) return { blocked: "revoked" };
    if (s1[k].token !== pack.token) return { blocked: "unconfirmed" };
    return { ok: true };
  });
}

/** A pack whose form is done keeps no resume and no answers (they are the bulk of its size): only what is needed to say "applied"
 *  and to follow the app's next link. */
const slim = (p, applied) => ({ key: p.key, card_id: p.card_id, token: p.token, site: p.site, next_url: p.next_url, profile_url: p.profile_url, at: p.at, applied });

/** What goes into a pack kept for a page: the "next" and "profile" links must lead back to the app that handed it over. */
function keep(p, site) {
  const back = (u) => (typeof u === "string" && u.startsWith(site + "/") ? u : null);
  return { ...p, next_url: back(p.next_url), profile_url: back(p.profile_url), site, at: Date.now(), applied: false };
}

// ---- The batch -------------------------------------------------------------------------------------------------------
// { site, siteTab, items: [{ key, card_id, company, url, state, tabId, winId, filled, left, check, captcha, deadline }] }
let chain = Promise.resolve();
/** One batch step at a time: a message and a tab event must not each read the batch, change it and overwrite the other. */
function locked(fn) { const r = chain.then(fn); chain = r.catch(() => {}); return r; }
const loadBatch = async () => (await chrome.storage.session.get("batch")).batch || null;
const saveBatch = (b) => (b ? chrome.storage.session.set({ batch: b }) : chrome.storage.session.remove("batch"));
/** What the app is told about each form: no address, no key, no answers. */
const view = (b) => (b ? b.items.map((i) => ({ card_id: i.card_id, state: i.state, filled: i.filled, left: i.left, check: i.check, captcha: i.captcha, marked: !!i.marked })) : []);
const same = (b, s) => !!b && !!s.url && (() => { try { return new URL(s.url).origin === b.site; } catch { return false; } })();

async function push(b) {
  if (!b || b.siteTab == null) return;
  try { await chrome.tabs.sendMessage(b.siteTab, { type: "batch-state-push", items: view(b), active: true }); } catch (e) { /* the app's page is closed */ }
}

async function openItem(b, it, active) {
  let tab;
  try { tab = await chrome.tabs.create({ url: it.url, active, ...(it.winId != null ? { windowId: it.winId } : {}) }); }
  catch (e) { try { tab = await chrome.tabs.create({ url: it.url, active }); } catch (e2) { tab = null; } }
  if (!tab) { it.state = "closed"; return; }
  it.tabId = tab.id;
  it.winId = tab.windowId;
  it.state = active || FILL_HIDDEN ? "filling" : "on_focus";
  it.deadline = Date.now() + FILL_MS;
  Object.assign(it, { filled: 0, left: 0, check: 0, captcha: false });
}

/** Change what is not right any more: tabs that are gone, forms that took too long. Then open the next form(s). */
async function settle(b) {
  for (const it of b.items) {
    if (it.tabId != null && !["closed", "submitted", "stopped"].includes(it.state)) {
      try { await chrome.tabs.get(it.tabId); } catch (e) { it.state = "closed"; }
    }
    if (it.state === "filling" && it.deadline && Date.now() > it.deadline) it.state = "timeout";
  }
  // never more than OPEN_AT_ONCE forms open and not finished (filling, on_focus, filled); a waiting one opens when room is made
  let open = b.items.filter((x) => OPEN_STATES.includes(x.state)).length;
  for (const it of b.items) {
    if (it.state !== "waiting") continue;
    if (open >= OPEN_AT_ONCE) break;
    // one form at a time while a form is being filled in the background
    if (FILL_HIDDEN && b.items.some((x) => x.state === "filling")) break;
    await openItem(b, it, b.items.indexOf(it) === 0);
    if (OPEN_STATES.includes(it.state)) open++;
  }
  return b;
}

/** Run a change on the batch under the lock; save it, and tell the app's page when what it shows has changed. */
function withBatch(fn) {
  return locked(async () => {
    const b = await loadBatch();
    if (!b) return null;
    const before = JSON.stringify(view(b));
    const out = await fn(b);
    await settle(b);
    await saveBatch(b);
    if (JSON.stringify(view(b)) !== before) await push(b);
    return out === undefined ? b : out;
  });
}

const itemOf = (b, key) => b.items.find((i) => i.key === key);
const nextOf = (b, it) => b.items.slice(b.items.indexOf(it) + 1).find((i) => i.state !== "submitted" && i.state !== "stopped" && i.state !== "waiting") || null;   // (a queued form is not "next": it opens by itself)

/** Show a form's tab; one that was closed (or never opened) is opened again, in front. */
async function focusItem(b, it) {
  if (it.state === "submitted" && it.tabId == null) return false;
  if (it.tabId != null && it.state !== "closed") {
    try {
      const t = await chrome.tabs.get(it.tabId);
      await chrome.tabs.update(it.tabId, { active: true });
      await chrome.windows.update(t.windowId, { focused: true });
      return true;
    } catch (e) { it.state = "closed"; }
  }
  if (it.state === "submitted") return false;
  await openItem(b, it, true);
  return it.state !== "closed";
}

/** Check the packs of a "batch-start" / "batch-add" one by one and keep the good ones in session storage (one write per pack:
 *  a pack that does not fit in the storage's quota is "too_many" and the rest carry on). `seen` holds the keys already in the
 *  batch; a key in it (or twice in the list) is "duplicate". Gives { items, rejected }; the items are not yet in a batch. (call inside the lock) */
async function intake(site, list, seen) {
  const items = [], rejected = [];
  for (const p of list) {
    const id = p && Number.isInteger(p.card_id) ? p.card_id : null;
    const why = !p || typeof p !== "object" ? "bad_pack"
      : await beforeRevoke(p) ? "revoked"
      : typeof p.key !== "string" || typeof p.token !== "string" || id == null ? "bad_pack"
      : seen.has(p.key) ? "duplicate"
      // the page to open is the job's own application page on one of the three systems, and its address must be the one the key says
      : typeof p.apply_url !== "string" || !BATCH_URL.test(p.apply_url) || !keyFits(p.key, p.apply_url) ? "bad_url"
      : null;
    if (why) { rejected.push({ card_id: id, reason: why }); continue; }
    // (storage is written before the key counts as taken: a pack that does not fit leaves no trace)
    try { await chrome.storage.session.set({ ["job:" + p.key]: keep(p, site) }); }
    catch (e) { rejected.push({ card_id: id, reason: "too_many" }); continue; }
    seen.add(p.key);
    items.push({ key: p.key, card_id: id, company: String(p.company || "").slice(0, 80), url: p.apply_url });
  }
  if (items.length) await allowedAgain(items.map((it) => it.key));
  return { items, rejected };
}
const waitingItem = (it) => ({ ...it, state: "waiting", tabId: null, winId: null, filled: 0, left: 0, check: 0, captcha: false, deadline: 0 });

async function batchStart(m, sender) {
  const site = new URL(sender.url).origin;
  const list = Array.isArray(m.packs) ? m.packs : [];
  await prune();
  const { items, rejected } = await intake(site, list, new Set());
  if (!items.length) return { ok: false, rejected, items: [], active: false };
  const b = { site, siteTab: sender.tab ? sender.tab.id : null, items: items.map(waitingItem) };
  await settle(b);
  await saveBatch(b);
  return { ok: true, rejected, items: view(b), active: true };
}

/** "batch-add": more packs for the batch that is going on (same app origin); with none going on it is a "batch-start". Same
 *  checks as "batch-start"; a key already in the batch is "duplicate". The new forms wait; settle() opens them as room is made. */
async function batchAdd(m, sender) {
  const b = await loadBatch();
  if (!b || !same(b, sender)) return { ...(await batchStart(m, sender)), for: "start" };   // (the page is told it was a start)
  const list = Array.isArray(m.packs) ? m.packs : [];
  await prune();
  const { items, rejected } = await intake(b.site, list, new Set(b.items.map((i) => i.key)));
  if (sender.tab) b.siteTab = sender.tab.id;
  const before = JSON.stringify(view(b));
  b.items.push(...items.map(waitingItem));
  await settle(b);
  await saveBatch(b);
  if (JSON.stringify(view(b)) !== before) await push(b);
  return { ok: items.length > 0, rejected, items: view(b), active: true };
}

/** Remember a tab that was given a pack, so that "revoke" can tell it (this worker has no other way to find the open forms). */
function noteTab(tab, key) {
  if (!tab || tab.id == null) return Promise.resolve();
  return locked(async () => {
    const s = await chrome.storage.session.get(["formtabs", "formkeys"]);
    const seen = s.formtabs || {}, keys = s.formkeys || {};
    for (const id of Object.keys(seen)) if (Date.now() - seen[id] > TTL) { delete seen[id]; delete keys[id]; }
    seen[tab.id] = Date.now();
    if (typeof key === "string") keys[tab.id] = { key, at: Date.now() };      // which job's form this tab is: a stop of one job tells only its tabs
    await chrome.storage.session.set({ formtabs: seen, formkeys: keys });
  });
}

/** A pack carries "issued_at" (ms since 1970, taken by the app's page when the user asked for it). One issued before the
 *  latest revoke is stale: it was in flight when the user revoked. Once a revoke has happened, a pack with no time is
 *  refused too; before any revoke, packs are taken as they are. */
async function beforeRevoke(p) {
  const at = (await chrome.storage.session.get("revokedAt")).revokedAt;
  if (typeof at !== "number") return false;                    // never revoked: any pack is taken
  return !p || typeof p.issued_at !== "number" || p.issued_at < at;   // after a revoke, a pack with no time cannot be told from a stale one
}

/** The user no longer allows filling: every pack not yet used goes, the batch ends (so no tab is opened any more), and
 *  the forms that are open are told to stop. No tab is closed. */
function revoke(scope) {
  return locked(async () => {
    // (revokeN counts revokes: two in the same millisecond are still two, which "admit" must be able to tell)
    const n = (await chrome.storage.session.get("revokeN")).revokeN || 0;
    await chrome.storage.session.set({ revokedAt: Date.now(), revokeN: n + 1 });
    const all = await chrome.storage.session.get(null);
    const ids = new Set(Object.keys(all.formtabs || {}).map(Number));
    for (const it of (all.batch ? all.batch.items : [])) if (it.tabId != null) ids.add(it.tabId);
    // Only the job keys of the packs that go are kept (a key is an address, no personal data): a form that had a pack and is
    // refreshed or opened later can still be told why it is not filled. A new pack for the key takes it off again.
    const gone = Object.fromEntries(Object.keys(all).filter((k) => k.startsWith("job:")).map((k) => [k.slice(4), Date.now()]));
    const old = Object.fromEntries(Object.entries(all.revokedForms || {}).filter(([, t]) => Date.now() - t < TTL));
    await chrome.storage.session.set({ revokedForms: { ...old, ...gone } });
    // why each form stopped: "ai" (all AI stopped) is told to the form; a stop of one job ("card") that this revoke overtakes is dropped
    const why = Object.fromEntries(Object.entries(all.whyForms || {}).filter(([k, v]) => v && Date.now() - v.t < TTL && !(k in gone)));
    if (scope === "ai") for (const k of Object.keys(gone)) why[k] = { scope: "ai", t: Date.now() };
    await chrome.storage.session.set({ whyForms: why });
    await chrome.storage.session.remove([...Object.keys(all).filter((k) => k.startsWith("job:")), "batch", "last", "formtabs", "formkeys"]);
    for (const id of ids) { try { await chrome.tabs.sendMessage(id, scope === "ai" ? { type: "revoked", scope: "ai" } : { type: "revoked" }); } catch (e) { /* that tab is gone */ } }
    return { ok: true, items: [], active: false };
  });
}

/** Only one job's AI is stopped (the app said "card_stopped"): that job's pack goes, its form is told to stop, its row in the batch
 *  becomes "stopped". Every other pack, the rest of the batch and every other open form stay as they are. It is judged inside the
 *  lock, when the app's answer is in: the pack that goes is only the very pack that was asked about (same token); a full revoke
 *  meanwhile (revokeN changed) has already taken everything, and a new pack that took the old one's place was not asked about.
 *  Gives the reply for the form that asked. */
function stopCard(key, token, n0) {
  return locked(async () => {
    const k = "job:" + key;
    const s = await chrome.storage.session.get([k, "revokeN", "batch", "formkeys", "whyForms", "last"]);
    if ((s.revokeN || 0) !== n0) return { blocked: "revoked" };
    if (!s[k] || s[k].token !== token) return { blocked: "unconfirmed" };
    const why = Object.fromEntries(Object.entries(s.whyForms || {}).filter(([, v]) => v && Date.now() - v.t < TTL));
    why[key] = { scope: "card", t: Date.now() };
    await chrome.storage.session.set({ whyForms: why });
    await chrome.storage.session.remove(k);
    if (s.last && s.last.key === key) await chrome.storage.session.remove("last");
    const ids = new Set(Object.entries(s.formkeys || {}).filter(([, v]) => v && v.key === key).map(([id]) => Number(id)));
    const b = s.batch || null, it = b && b.items.find((i) => i.key === key);
    if (it) {
      if (it.tabId != null) ids.add(it.tabId);
      if (it.state !== "submitted") { it.state = "stopped"; it.deadline = 0; }
      await saveBatch(b);
      await push(b);
    }
    for (const id of ids) { try { await chrome.tabs.sendMessage(id, { type: "revoked", scope: "card" }); } catch (e) { /* that tab is gone */ } }
    return { blocked: "revoked", scope: "card" };
  });
}

/** What a form that has no pack is told: its job's AI was stopped on its own ("card"), all AI was ("ai"), or a plain revoke
 *  took the pack. null: nothing is known about this job. */
async function stoppedReply(key) {
  const s = await chrome.storage.session.get(["revokedForms", "whyForms"]);
  const fresh = (t) => typeof t === "number" && Date.now() - t < TTL;
  const w = (s.whyForms || {})[key];
  if (w && fresh(w.t) && (w.scope === "card" || w.scope === "ai")) return { blocked: "revoked", scope: w.scope };
  return fresh((s.revokedForms || {})[key]) ? { blocked: "revoked" } : null;
}
/** A new pack for these keys: they are no longer "revoked" or "stopped". (call inside the lock) */
async function allowedAgain(keys) {
  const s = await chrome.storage.session.get(["revokedForms", "whyForms"]);
  const r = s.revokedForms, w = s.whyForms;
  if (r && keys.some((k) => k in r)) { for (const k of keys) delete r[k]; await chrome.storage.session.set({ revokedForms: r }); }
  if (w && keys.some((k) => k in w)) { for (const k of keys) delete w[k]; await chrome.storage.session.set({ whyForms: w }); }
}

// A tab that was one of the batch's closes: that form is "closed" (not submitted), and the next one may open.
chrome.tabs.onRemoved.addListener((tabId) => {
  withBatch((b) => {
    const it = b.items.find((i) => i.tabId === tabId);
    if (it && it.state !== "submitted" && it.state !== "stopped") it.state = "closed";
  }).catch(() => {});
});
// Things that happen in the browser wake this worker: a chance to notice a form that took too long.
const sweepSoon = () => { withBatch(() => {}).catch(() => {}); };
chrome.tabs.onActivated.addListener(sweepSoon);
chrome.tabs.onUpdated.addListener((id, info) => { if (info.status === "complete") sweepSoon(); });

// The words for the pages' scripts (i18n.js asks): _locales/<language>/messages.json, read here with the extension's own address.
// The files are not web-accessible, so no website can tell the extension is installed by asking for them.
let dictionaries = null;
async function dictionary() {
  if (dictionaries) return dictionaries;
  const get = async (folder) => (await fetch(chrome.runtime.getURL(`_locales/${folder}/messages.json`))).json();
  const [en, zh_CN] = await Promise.all([get("en"), get("zh_CN")]);
  return (dictionaries = { en, zh_CN });
}

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  (async () => {
    if (m && m.type === "dict") return reply(await dictionary().catch(() => null));
    if (m.type === "handoff" && fromSite(sender)) {
      const p = m.payload;
      if (!p || typeof p.key !== "string" || typeof p.token !== "string") return reply({ ok: false });
      const site = new URL(sender.url).origin; // results go back only to the local app that handed the pack over
      // in the lock, like revoke: a pack that was made before the last revoke and only arrives now must not come back
      return reply(await locked(async () => {
        if (await beforeRevoke(p)) return { ok: false, reason: "revoked" };
        await prune();
        await chrome.storage.session.set({ ["job:" + p.key]: keep(p, site) });
        await allowedAgain([p.key]);
        // A job whose row in the batch was "stopped" (only its AI was stopped) and that the user has now handed over again: the
        // new form tab fills from the start, so the row is "filling" again. The old tab is not the row's any more; the new
        // tab's first report ("batch-progress") says which tab it is. (Same lock as the revoke check above.)
        const b = await loadBatch(), it = b && itemOf(b, p.key);
        if (it && it.state === "stopped" && same(b, sender)) {
          Object.assign(it, { state: "filling", tabId: null, deadline: Date.now() + FILL_MS, filled: 0, left: 0, check: 0, captcha: false, marked: false });
          await saveBatch(b);
          await push(b);
        }
        return { ok: true, key: p.key };
      }));
    }

    // ---- the app's page asks about the batch. "batch-get" is also what moves a stalled batch on: the app's page asks now
    // and then while it is open, and every ask settles the batch (a form that took too long is "timeout", the next opens).
    if (fromSite(sender) && ["batch-start", "batch-add", "batch-get", "batch-focus", "batch-end", "batch-mark", "revoke"].includes(m.type)) {
      try {
        if (m.type === "revoke") return reply(await revoke());
        if (m.type === "batch-start") return reply(await locked(() => batchStart(m, sender)));
        if (m.type === "batch-add") return reply(await locked(() => batchAdd(m, sender)));
        const out = await locked(async () => {
          const b = await loadBatch();
          if (!b || !same(b, sender)) return { ok: true, items: [], active: false };
          if (sender.tab) b.siteTab = sender.tab.id;            // the page may have been reloaded
          if (m.type === "batch-end") { await saveBatch(null); return { ok: true, items: [], active: false }; }
          let ok = true;
          const before = JSON.stringify(view(b));
          if (m.type === "batch-focus") {
            const it = b.items.find((i) => i.card_id === m.card_id);
            ok = !!it && (await focusItem(b, it));
          }
          if (m.type === "batch-mark") {
            // the user marked this form applied (or took it back) on the app's page: the app already knows, so nothing is
            // reported; only this batch's own forms, and only a real true / false
            const it = Number.isInteger(m.card_id) ? b.items.find((i) => i.card_id === m.card_id) : null;
            if (!it || typeof m.applied !== "boolean") ok = false;
            // marked: this "submitted" is the user's mark, not something the extension saw (the page offers "undo" for it)
            else if (m.applied && it.state !== "submitted") {
              it.prev = it.state; it.state = "submitted"; it.marked = true;
              await chrome.storage.session.remove("job:" + it.key);     // the pack goes: room for the queue
              const { last } = await chrome.storage.session.get("last");
              if (last && last.key === it.key) await chrome.storage.session.remove("last");
            }
            // taken back: the pack is gone, so the form cannot be filled from it again: "closed" (the app can hand it over again)
            else if (!m.applied && it.state === "submitted") { it.state = it.marked ? "closed" : (it.prev || "filled"); it.marked = false; delete it.prev; }
          }
          await settle(b);
          await saveBatch(b);
          if (m.type === "batch-mark" && before !== JSON.stringify(view(b))) await push(b);
          return { ok, items: view(b), active: true };
        });
        return reply(out);
      } catch (e) {
        return reply({ ok: false, items: [], active: false });
      }
    }

    if (!fromAts(sender)) return reply(null);
    // a page gets only the pack of its own job (a Workday address is the tenant's, the rest is read from the address)
    if (m.type === "last") {
      const { last } = await chrome.storage.session.get("last");
      // only what recording the application needs: never the answers, the resume or the token (see ats.js)
      const pack = last && Date.now() - last.at < 15 * 60 * 1000 ? await getPack(last.key) : null;
      return reply(pack ? { key: pack.key, applied: pack.applied, next_url: pack.next_url } : null);
    }
    const asked = m.type === "applied" && typeof m.key === "string"
      // the confirmation page may not carry the job in its address: the job last filled, on the same board
      ? keyFits(m.key, sender.url) || ((await chrome.storage.session.get("last")).last?.key === m.key && m.key.split(":")[1] === boardOf(sender.url).toLowerCase())
      : keyFits(m.key, sender.url);
    if (!asked) return reply(m.type === "get" || m.type === "confirm" || m.type === "recheck" ? null : { ok: false });

    if (m.type === "get") {
      if (!(await getPack(m.key))) return reply(await stoppedReply(m.key));
      await noteTab(sender.tab, m.key);       // before asking: a revoke while the app answers has to reach this tab too
      const got = await admit(m.key);
      if (got.no !== undefined) return reply(got.no);
      const { pack, batch: b } = got;
      const it = b && itemOf(b, m.key);
      // in a batch the form's page also learns whether it is to fill now or when it is shown
      return reply(it ? { ...pack, batch: { defer: it.state === "on_focus" } } : pack);
    }
    if (m.type === "recheck") {
      if (!(await getPack(m.key))) return reply(await stoppedReply(m.key));
      return reply(await recheck(m.key));
    }
    // a form that waited behind another tab asks again when it is shown (the permission may have changed meanwhile)
    if (m.type === "confirm") {
      const got = await admit(m.key);
      if (got.no === null) { const w = await stoppedReply(m.key); if (w) return reply(w); }
      return reply(got.no !== undefined ? got.no : { ok: true });
    }
    if (m.type === "batch-info") {
      const b = await loadBatch(), it = b && itemOf(b, m.key);
      if (!it) return reply(null);
      const nx = nextOf(b, it);
      const queued = b.items.filter((i) => i.state === "waiting").length;       // lined up, not open yet
      return reply({ pos: b.items.indexOf(it) + 1, total: b.items.length, next: nx ? { company: nx.company } : null,
        left: b.items.filter((i) => i !== it && i.state !== "submitted" && i.state !== "stopped" && i.state !== "waiting").length,
        ...(queued ? { queued } : {}), back: b.site + "/apply" });
    }
    if (m.type === "batch-next") {
      let ok = false;
      await withBatch(async (b) => { const it = itemOf(b, m.key), nx = it && nextOf(b, it); if (nx) ok = await focusItem(b, nx); });
      return reply({ ok });
    }
    const pack = await getPack(m.key);
    if (!pack) return reply({ ok: false });
    // progress of a form that is one of the batch's
    if (m.type === "batch-progress" || m.type === "batch-tick" || m.type === "captcha") {
      await withBatch((b) => {
        const it = itemOf(b, m.key);
        if (!it || (["submitted", "filled"].includes(it.state) && m.type !== "captcha")) return;
        if (it.tabId == null && sender.tab) { it.tabId = sender.tab.id; it.winId = sender.tab.windowId; }
        if (m.type === "captcha") it.captcha = !!m.on;
        else if (m.type === "batch-progress" && (m.state === "filling" || m.state === "no_form")) {
          it.state = m.state;
          if (m.state === "filling") it.deadline = Date.now() + FILL_MS;
        }
      });
      return reply({ ok: true });
    }
    if (m.type === "filled") {
      await locked(async () => { if (await getPack(m.key)) await chrome.storage.session.set({ last: { key: m.key, at: Date.now() } }); });
      const d = m.data && typeof m.data === "object" ? m.data : {};
      // only counts and the ids of questions: never the answers or what the page shows
      const n = (v) => (Number.isFinite(Number(v)) ? Math.max(0, Math.min(500, Math.round(Number(v)))) : 0);
      const data = { ats: String(d.ats || "").slice(0, 20), filled: n(d.filled), failed: Array.isArray(d.failed) ? d.failed.filter((x) => typeof x === "string").slice(0, 40) : [],
        left: n(d.left), check: n(d.check), captcha: !!d.captcha, resume: !!d.resume, ms: n(d.ms) };
      post(pack, "report", { ...data, version: chrome.runtime.getManifest().version });
      await withBatch((b) => {
        const it = itemOf(b, m.key);
        if (it && it.state !== "submitted") Object.assign(it, { state: "filled", filled: data.filled, left: data.left, check: data.check, captcha: data.captcha });
      });
      return reply({ ok: true });
    }
    if (m.type === "applied") {
      const done = async () => { await withBatch((b) => { const it = itemOf(b, m.key); if (it) { it.state = "submitted"; it.marked = false; delete it.prev; } }); };
      if (pack.applied) { await done(); return reply({ ok: true, next: pack.next_url }); }
      const ok = await post(pack, "applied", { how: m.how });
      if (ok) {
        // the request took a while: the user may have revoked in the meantime, and then the pack must not come back
        // (what stays of the pack is only what a confirmation page needs; the resume and answers go, to make room for the queue)
        await locked(async () => { if (await getPack(m.key)) await chrome.storage.session.set({ ["job:" + m.key]: slim(pack, true) }); });
        await done();
      }
      return reply({ ok, next: pack.next_url });
    }
    reply(null);
  })();
  return true;
});
