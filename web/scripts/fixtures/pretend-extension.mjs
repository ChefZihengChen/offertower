// A stand-in for the browser extension, put into the app's own page by the browser tests (Playwright addInitScript): it
// answers the messages of extension/site.js as the real one does and writes down what the page said (window.__sent).
// window.__push: the extension reports a change; window.__refuse: it refuses every pack; window.__mute: it never answers
// "handoff". One plain function: it is sent to the browser as text, so it may use nothing from outside itself.
export function pretendExtension(version) {
  const load = () => JSON.parse(sessionStorage.getItem("ext") || '{"active":false,"items":[]}');
  const save = (s) => sessionStorage.setItem("ext", JSON.stringify(s));
  window.__sent = [];
  const say = (s, why, more = {}) => window.postMessage({ source: "jh-ext", type: "batch-state", for: why, ok: true, active: s.active, items: s.items, rejected: [], ...more }, location.origin);
  window.__push = (patch) => { const s = load(); for (const i of s.items) Object.assign(i, patch[i.card_id]); save(s); say(s, "push"); };
  const mark = () => { if (document.documentElement) document.documentElement.dataset.jhExt = version; else setTimeout(mark, 0); };
  mark();
  window.addEventListener("message", (e) => {
    const m = e.data;
    if (e.source !== window || m?.source !== "jh-page") return;
    window.__sent.push(JSON.parse(JSON.stringify(m)));
    // __refuse: the packs were asked for before the user took the permission back
    if (window.__refuse && m.type === "handoff") return window.postMessage({ source: "jh-ext", type: "handoff-ok", ok: false, reason: "revoked" }, location.origin);
    if (window.__refuse && m.type === "batch-start") return say({ active: false, items: [] }, "start", { ok: false, rejected: m.payload.packs.map((p) => ({ card_id: p.card_id, reason: "revoked" })) });
    if (window.__mute && m.type === "handoff") return;
    if (m.type === "handoff") return window.postMessage({ source: "jh-ext", type: "handoff-ok", ok: true, key: m.payload.key }, location.origin);
    let s = load();
    if (m.type === "batch-start") s = { active: true, items: m.payload.packs.map((p, n) => ({ card_id: p.card_id, state: n ? "on_focus" : "filling", filled: 0, left: 0, check: 0, captcha: false, marked: false })) };
    // 0.5.0 and later: more jobs into the batch that is open (no batch: it is a start)
    if (m.type === "batch-add") {
      // window.__cap: the most forms the extension holds that are not sent or closed; one more is turned away as the real one does ("too_many")
      const held = s.active ? s.items.filter((i) => i.state !== "submitted" && i.state !== "closed").length : 0;
      if (window.__cap && held + m.payload.packs.length > window.__cap) { save(s); return say(s, "add", { ok: false, rejected: m.payload.packs.map((p) => ({ card_id: p.card_id, reason: "too_many" })) }); }
      const more = m.payload.packs.map((p) => ({ card_id: p.card_id, state: "on_focus", filled: 0, left: 0, check: 0, captcha: false, marked: false }));
      s = { active: true, items: [...(s.active ? s.items : []), ...more.filter((x) => !(s.active ? s.items : []).some((i) => i.card_id === x.card_id))] };
    }
    // as the real one does: a form the user marked is reported as submitted, with marked; taken back, it is as before
    if (m.type === "batch-mark") {
      const it = s.items.find((i) => i.card_id === m.payload.card_id);
      if (it && m.payload.applied && it.state !== "submitted") Object.assign(it, { prev: it.state, state: "submitted", marked: true });
      else if (it && !m.payload.applied && it.state === "submitted") Object.assign(it, { state: it.prev || "filled", marked: false });
    }
    if (m.type === "batch-end" || m.type === "revoke") s = { active: false, items: [] };
    save(s);
    say(s, m.type === "revoke" ? "revoke" : m.type.slice(6));
  });
}
