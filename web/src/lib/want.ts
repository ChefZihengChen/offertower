import "server-only";
import crypto from "node:crypto";
import { after } from "next/server";
import { prepare } from "@/app/apply/form-pack";
import { ensureTailorTask } from "./agent";
import { json, one } from "./db";
import { logEvent } from "./events";
import { quotaOf, QuotaFull } from "./quota";
import type { CustomJob } from "./types";

/** Thrown when the job has closed (from a search or a link), or its text is gone: no pack can be made for it. */
export class JobClosed extends Error {
  constructor() { super("job_closed"); }
}

type Outcome = { outcome: "ok" | "already" | "full" | "closed" | "not_found"; card_id?: number | null; start_prep?: boolean };

/** The same posting pasted twice is one card: what identifies it is its text, whatever the spacing or capitals. */
export const customHash = (c: CustomJob) =>
  crypto.createHash("sha256").update(c.jd_text.toLowerCase().replace(/\s+/g, " ").trim()).digest("hex");

/** The one place a card becomes "want". The check of today's limit and the write are one database call (want_card,
 *  db/parts/30_packs.sql), so two requests at the same moment cannot both take the last place. Starts the pack when
 *  this call is the one that set it running. Returns the card id, or null when there is no such card or job; throws
 *  QuotaFull or JobClosed. */
export async function want(userId: string, source: "feed" | "search" | "paste", o: { cardId?: number; jobKey?: string; custom?: CustomJob }, view?: string | null, force = false) {
  const row = await one<{ r: Outcome }>(
    "select want_card($1::uuid, $2::bigint, $3::text, $4::jsonb, $5::text, $6::text, $7::boolean) as r",
    [userId, o.cardId ?? null, o.jobKey ?? null, o.custom ? json(o.custom) : null, o.custom ? customHash(o.custom) : null, source, force]);
  const r = row?.r;
  if (!r || r.outcome === "not_found") return null;
  if (r.outcome === "closed") throw new JobClosed();
  if (r.outcome === "full") {
    await logEvent(userId, "quota_full", { cardId: r.card_id ?? null, view, data: { source: o.cardId ? "card" : source } });
    throw new QuotaFull(await quotaOf(userId));
  }
  const id = Number(r.card_id);
  // the pack and, beside it, the answers to the form's open questions (app/apply/form-pack.ts)
  if (r.start_prep) after(() => prepare(userId, id));
  // the user's own AI gets the task at once: one click, no "hand it to your AI" step (lib/agent.ts)
  await ensureTailorTask(userId, id);
  if (r.outcome === "ok") {
    if (o.cardId) await logEvent(userId, "swipe", { cardId: id, view, data: { dir: "want" } });
    else await logEvent(userId, "want", { cardId: id, data: { source } });
  }
  return id;
}

/** A job the user wants from a search or a pasted link: a card already decided "want", with its pack started.
 *  A job already wanted keeps its card and its place in the day it was wanted. */
export async function wantJob(userId: string, source: "search" | "paste", o: { jobKey?: string; custom?: CustomJob }, force = false) {
  const id = await want(userId, source, o, null, force);
  if (id === null) throw new Error("job not found");
  return id;
}
