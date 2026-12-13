import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { cache } from "react";
import { privateDir } from "./agent-token";
import { DEV_DIR, one, q } from "./db";
import { LOCAL_ZONE } from "./feed";

// Who is using the app. This app runs on one person's own computer and only listens on 127.0.0.1, so there is
// exactly one user and no sign-in: the first time anything asks, a local user row is made, and every later call
// gets the same one. Its id is what every per-user table points at.

export type User = { id: string; email: string };

/** The key used to sign tokens (the browser extension's per-card token). Made once and kept in .devdata/secret. */
function secret() {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const f = path.join(DEV_DIR, "secret");
  privateDir(DEV_DIR);
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString("hex"), { mode: 0o600 });
  return fs.readFileSync(f, "utf8").trim();
}

export function sign(value: string) {
  return crypto.createHmac("sha256", secret()).update(value).digest("base64url");
}

export function verify(value: string, mac: string) {
  const a = Buffer.from(sign(value));
  const b = Buffer.from(mac);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

const LOCAL_EMAIL = "me@localhost";

let made: Promise<User> | null = null;

/** The one local user: the oldest row in auth.users, made (with its profile, in this computer's time zone) if none. */
async function localUser(): Promise<User> {
  const had = await one<User>("select id::text, email from auth.users order by created_at, id limit 1");
  const u = had ?? (await one<User>(
    "insert into auth.users (email) values ($1) on conflict (email) do update set email = excluded.email returning id::text, email", [LOCAL_EMAIL]))!;
  await q("insert into profiles (user_id, timezone) values ($1, $2) on conflict (user_id) do nothing", [u.id, LOCAL_ZONE]);
  // the stored address only keeps auth.users happy; nothing shows or uses it
  return { id: u.id, email: "" };
}

const current = cache(async () => {
  made ??= localUser().catch((e) => {
    made = null; // a failed first try (the database still starting) must not stick
    throw e;
  });
  return made;
});

/** The local user. Never null: there is no signed-out state. */
export async function getUser(): Promise<User> {
  return current();
}

/** Same as getUser(); pages call this one. */
export async function requireUser(): Promise<User> {
  return current();
}

export async function ensureProfile(userId: string) {
  await q("insert into profiles (user_id, timezone) values ($1, $2) on conflict do nothing", [userId, LOCAL_ZONE]);
}
