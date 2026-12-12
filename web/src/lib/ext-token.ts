import "server-only";
import { sign, verify } from "./auth";

// What the browser extension carries for one card: a signed card id, user id and expiry. It lets the extension record
// the application and send fill counts without the site's cookies, and only for that one card.
const TTL_S = 12 * 3600;

export function extToken(cardId: number, userId: string) {
  const body = `${cardId}.${userId}.${Math.floor(Date.now() / 1000) + TTL_S}`;
  return `${Buffer.from(body).toString("base64url")}.${sign("ext:" + body)}`;
}

export function readExtToken(token: unknown): { cardId: number; userId: string } | null {
  if (typeof token !== "string" || token.length > 400) return null;
  const [b, mac] = token.split(".");
  if (!b || !mac) return null;
  const body = Buffer.from(b, "base64url").toString("utf8");
  if (!verify("ext:" + body, mac)) return null;
  const [card, userId, exp] = body.split(".");
  if (!card || !userId || Number(exp) < Date.now() / 1000) return null;
  return { cardId: Number(card), userId };
}
