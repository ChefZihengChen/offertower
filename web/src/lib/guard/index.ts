import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DEV_DIR, q, tx } from "../db";
import { restartNeeded, started } from "./code-version";
import { API_DOC_VERSION, createGuard, type Guard } from "./core.ts";
import { bodyLooksLikeKey } from "./key-shape";
import { hasPageCookie } from "./page-cookie";
import { loadPii, piiKinds, refreshPii } from "./pii";
import { defaultMailDir, KINDS, type StopKind } from "./stopfile.mjs";

export * from "./core.ts";
export { bodyLooksLikeKey, looksLikeKey } from "./key-shape";

// The one guard of this process (see README.md in this folder). Kept on globalThis so that the pages, the API routes and
// the start-up hook, which the bundler may load as separate copies of this file, all talk to the same one.

const DOCS = path.resolve(process.cwd(), "..", "docs");

/** The version line of the API billing notice: `<!-- version: 2026-12-16 -->` on the first line of docs/api-billing.md. */
export function apiDocVersion(): string {
  try { return /<!--\s*version:\s*([0-9A-Za-z._-]+)\s*-->/.exec(fs.readFileSync(path.join(DOCS, "api-billing.md"), "utf8").slice(0, 300))?.[1] ?? API_DOC_VERSION; } catch { return API_DOC_VERSION; }
}
/** The notice itself, in the page's language, with its version (api/guard/doc, the /help/api page). */
export function apiDoc(lang: "zh" | "en") {
  const file = path.join(DOCS, lang === "zh" ? "api-billing.zh-CN.md" : "api-billing.md");
  try { return { version: apiDocVersion(), markdown: fs.readFileSync(file, "utf8").replace(/^<!--.*?-->\s*/, "") }; } catch { return null; }
}

const g = globalThis as unknown as { __guard?: Guard; __guardTokens?: Map<string, number>; __guardStarted?: boolean; __guardExtNoted?: string };
export const guard: Guard = (g.__guard ??= createGuard({ db: { q, tx }, dir: DEV_DIR, mailDirs: [defaultMailDir()], docVersion: apiDocVersion,
  // The tests' servers (they set OJ_NEXT_DIST) and OJ_GUARD_APPEND_FLAG=0 leave the flag off: the tests delete their folders afterwards,
  // which the flag would refuse. scripts/guard-core.test.mjs tests the flag itself.
  appendOnlyFlag: process.env.OJ_GUARD_APPEND_FLAG !== "0" && !process.env.OJ_NEXT_DIST,
  version: () => started().version,
  restartNeeded,
  // the index is brought up to date first (rebuilt only when the profile, the facts or the answers changed); without one no error words are kept
  checkText: async (text) => { await refreshPii(); return loadPii() ? piiKinds(text) : null; },
  // the daily email check takes its own writes back (it keeps a taken-back email on record); loaded when needed (it imports this file)
  undoVia: { mail_run: async (userId, arg) => (await import("../mail-auto")).mail.undoDelegate(userId, arg) } }));

/** Called once when the server starts (src/instrumentation.ts): the marker and the log are brought to agree, the
 *  personal-information file is made, and it is kept up to date. */
export function startGuard() {
  if (g.__guardStarted) return;
  g.__guardStarted = true;
  void guard.ready().then(() => refreshPii(true));
  setInterval(() => void refreshPii(), 30_000).unref();
}

// ---------------------------------------------------------------------------------- who is asking

/** True for a request made by this app's own page in the user's browser. `node oj.mjs` (and anything that carries the
 *  agent's token) is never taken for one. Another program on this computer can still write the headers of a browser;
 *  that is said in the README. */
export function fromWebPage(req: Request): boolean {
  const h = req.headers;
  if (h.get("x-oj-token")) return false;
  // the request must carry the cookie only a page load of this app hands out (lib/guard/page-cookie.ts): a header written by hand is not enough
  if (!hasPageCookie(req)) return false;
  if (h.get("sec-fetch-site") === "same-origin") return true;
  const origin = h.get("origin");
  return !!origin && origin !== "null" && new URL(origin).host.toLowerCase() === (h.get("host") ?? "").toLowerCase();
}

/** For what only the user does, on the page: a press that starts their AI (and spends their plan) or lets it go on, their word that a
 *  line is still right, a change of their facts, their saved list. The 403 for anything that is not this app's own page, or null.
 *  The user's AI has commands of its own for what it may do (`node oj.mjs`): those are logged and can be taken back; a call to
 *  the page's own addresses would be neither. */
export const pageOnly = (req: Request): Response | null => (fromWebPage(req) ? null : Response.json({ error: "web_page_only" }, { status: 403 }));

/** One-time tokens for the requests that only the user may make (resume, API billing on). Handed to the page, used once,
 *  valid for five minutes. */
const tokens = (g.__guardTokens ??= new Map());
export function issueToken(): string {
  const t = crypto.randomBytes(24).toString("base64url");
  const now = Date.now();
  for (const [k, exp] of tokens) if (exp < now) tokens.delete(k);
  tokens.set(t, now + 5 * 60_000);
  return t;
}
export function takeToken(t: unknown): boolean {
  if (typeof t !== "string") return false;
  const exp = tokens.get(t);
  tokens.delete(t);
  return !!exp && exp > Date.now();
}

// ---------------------------------------------------------------------------------- answers other code gives

/** The answer for the browser extension's questions while AI is stopped: 403, never 5xx or a redirect (the extension
 *  treats 403 as "stopped" and anything else as "try again"). null when it may go on. Cheap: the stop marker is a
 *  stat of one small file; no database, no log row for each question. */
export function extStopped(card: number | null = null, issuedAt?: number): Response | null {
  const c = guard.check("fill", card, issuedAt);
  if (!c.stopped) return null;
  // the plug-in's fixed shapes: one job stopped -> card_stopped (it stops only that form); everything else -> ai_stopped (it clears all)
  const body = c.code === "card_stopped" && card ? { error: "card_stopped", code: "card_stopped", card_id: card } : { error: "ai_stopped", code: "ai_stopped" };
  return Response.json(body, { status: 403, headers: { "Cache-Control": "no-store" } });
}

/** `{ kind?, card? }` from a request body: null when it is not one. No body or an empty one = the whole stop. */
export function parseScope(b: unknown): { kind: StopKind | null; card: number | null } | null {
  const o = (b && typeof b === "object" ? b : {}) as { kind?: unknown; card?: unknown };
  const kind = o.kind === undefined || o.kind === null ? null : typeof o.kind === "string" && (KINDS as string[]).includes(o.kind) ? (o.kind as StopKind) : undefined;
  const card = o.card === undefined || o.card === null ? null : Number.isSafeInteger(o.card) && (o.card as number) > 0 ? (o.card as number) : undefined;
  return kind === undefined || card === undefined ? null : { kind, card };
}

const EXT_TOKEN_TTL_S = 12 * 3600;   // lib/ext-token.ts: the token carries its expiry, not its issue time: issue time = expiry - this
/** When a plug-in token (lib/ext-token.ts) was issued, in ms, read from its expiry; undefined when it cannot be read. */
export function extTokenIssuedAt(token: unknown): number | undefined {
  if (typeof token !== "string") return undefined;
  try {
    const exp = Number(Buffer.from(token.split(".")[0] ?? "", "base64url").toString("utf8").split(".")[2]);
    return Number.isFinite(exp) && exp > 0 ? (exp - EXT_TOKEN_TTL_S) * 1000 : undefined;
  } catch { return undefined; }
}

/** Called by the extension routes (api/ext/allowed on the hands-off branch; api/cards/[id]/handoff here) before they answer.
 *  Returns the 403 to send, or null. The first refusal of each stop is written to the log (the questions the extension
 *  asks every 300 ms are not: only that first one). */
export function gateForExtension(subject: string | null = null, o: { token?: unknown; quiet?: boolean } = {}): Response | null {
  const m = /^card:(\d{1,12})$/.exec(subject ?? "");
  const card = m ? Number(m[1]) : null;
  const r = extStopped(card, extTokenIssuedAt(o.token));
  // quiet: the page asking "may the extension fill?" (card 0, or the warm-up when a page opens) is not a form to fill: it is answered,
  // never written down (the AI log would grow by a line at every page load while AI is stopped)
  if (r && !o.quiet && card !== 0) {
    // once per stop, not per question
    const st = guard.stopState();
    const mark = `${st.epoch}|${(st.items ?? []).map((i) => `${i.kind}:${i.card}:${i.epoch}`).join(",")}|${subject}`;
    // (card_stopped: this job alone is paused; the record then says so, not "AI was stopped")
    const why = guard.check("fill", card, extTokenIssuedAt(o.token)).code === "card_stopped" ? "card_stopped" : "stopped";
    if (g.__guardExtNoted !== mark) { g.__guardExtNoted = mark; void guard.note({ event: "denied", actor: "extension", action: "fill", subject, status: "refused", note: why }); }
  }
  return r;
}
/** One log row for a card handed to the extension. */
export const noteHandoff = (cardId: number) => {
  guard.handedOver(cardId);   // that form is open now: "stop all AI" lists it as cut short if it comes before the form is sent
  void guard.note({ event: "handoff", actor: "extension", action: "handoff", subject: `card:${cardId}` });
};

/** 422 for a body that holds something shaped like a credential (the text is not repeated). */
export function keyRefusal(): Response {
  void guard.note({ event: "denied", actor: "system", action: "save_text", status: "refused", note: "looks_like_key" });
  // `error` is what the web page reads, `ok`/`code`/`message` what `node oj.mjs` prints
  return Response.json({ error: "looks_like_key", ok: false, code: "looks_like_key",
    message: "Nothing was saved: the text looks like a password or access key. Keys are never stored here. Remove it and tell the user." }, { status: 422 });
}
/** null when the body is fine; a refusal to return when it holds something shaped like a credential. */
export const refuseKeys = (body: unknown): Response | null => (bodyLooksLikeKey(body) ? keyRefusal() : null);
