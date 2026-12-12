import "server-only";
import { headers } from "next/headers";
import { json, q } from "./db";

export async function deviceOf(): Promise<"mobile" | "desktop"> {
  const ua = (await headers()).get("user-agent") ?? "";
  return /Mobi|Android|iPhone|iPad/i.test(ua) ? "mobile" : "desktop";
}

/** The note that comes with an event is at most this many characters of JSON (security review H2). */
export const MAX_EVENT_DATA = 1024;

/** Append one event (PRD F18). Never throws: a lost event must not break the page. A note over the limit is dropped
 *  and the event is kept: the count matters more than the note. */
export async function logEvent(userId: string | null, kind: string, o: { cardId?: number | null; view?: string | null; data?: Record<string, unknown> } = {}) {
  try {
    let data = json(o.data ?? {});
    if (data.length > MAX_EVENT_DATA) data = json({ dropped: "too large" });
    await q("insert into events (user_id, card_id, kind, view, device, data) values ($1, $2, $3, $4, $5, $6::jsonb)",
      [userId, o.cardId ?? null, kind, o.view ?? null, await deviceOf(), data]);
  } catch {
    // ignore
  }
}
