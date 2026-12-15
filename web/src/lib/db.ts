import "server-only";
import fs from "node:fs";
import path from "node:path";
import { privateDir } from "./agent-token";

// One SQL door for the whole app: an embedded Postgres (PGlite) kept in web/.devdata/pg, set up from db/local_auth.sql,
// db/schema.sql and db/parts/*.sql on first use (all safe to run again, so every start picks up new columns). Nothing
// leaves this computer. Queries use $1, $2 ... parameters. The database counts days in this computer's time zone.

type Row = Record<string, unknown>;
type Backend = { query: (sql: string, params?: unknown[]) => Promise<Row[]>; exec: (sql: string) => Promise<void> };

// OJ_DATA_DIR: another folder, for the tests (scripts/agent.test.mjs), so they never touch the user's data
export const DEV_DIR = process.env.OJ_DATA_DIR ? path.resolve(process.env.OJ_DATA_DIR) : path.resolve(process.cwd(), ".devdata");
const SQL_DIR = path.resolve(process.cwd(), "..", "db");

const g = globalThis as unknown as { __db?: Promise<Backend> };

async function open(): Promise<Backend> {
  const { PGlite } = await import("@electric-sql/pglite");
  const { pg_trgm } = await import("@electric-sql/pglite/contrib/pg_trgm");
  privateDir(DEV_DIR);
  const pg = await PGlite.create(path.join(DEV_DIR, "pg"), { extensions: { pg_trgm } });
  // "today" in SQL (current_date, timestamptz::date) means today on this computer
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  if (/^[A-Za-z0-9_+\-/]+$/.test(zone)) await pg.exec(`set time zone '${zone}'`);
  await pg.exec(fs.readFileSync(path.join(SQL_DIR, "local_auth.sql"), "utf8"));
  await pg.exec(fs.readFileSync(path.join(SQL_DIR, "schema.sql"), "utf8"));
  const parts = path.join(SQL_DIR, "parts");
  if (fs.existsSync(parts)) {
    for (const f of fs.readdirSync(parts).filter((n) => n.endsWith(".sql")).sort()) await pg.exec(fs.readFileSync(path.join(parts, f), "utf8"));
  }
  const db: Backend = {
    query: async (sql, params) => (await pg.query<Row>(sql, params as unknown[])).rows,
    exec: async (sql) => void (await pg.exec(sql)),
  };
  await (await import("./sample")).importSampleIfEmpty(db);
  // jobs from before the cities column get theirs (a failure is only logged)
  await (await import("./cities-backfill.mjs")).backfillCities(db);
  return db;
}

function backend() {
  g.__db ??= open();
  return g.__db;
}

/** Rows of one query. */
export async function q<T = Row>(sql: string, params: unknown[] = []): Promise<T[]> {
  return (await (await backend()).query(sql, params)) as T[];
}

/** The first row, or null. */
export async function one<T = Row>(sql: string, params: unknown[] = []): Promise<T | null> {
  return (await q<T>(sql, params))[0] ?? null;
}

/** Run a script with no parameters (several statements). */
export async function exec(sql: string) {
  await (await backend()).exec(sql);
}

/** Text arrays and JSON go in as parameters. */
export const json = (v: unknown) => JSON.stringify(v);
