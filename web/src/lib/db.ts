import "server-only";
import fs from "node:fs";
import path from "node:path";
import { AsyncLocalStorage } from "node:async_hooks";
import { privateDir } from "./agent-token";

// One SQL door for the whole app: an embedded Postgres (PGlite) kept in web/.devdata/pg, set up from db/local_auth.sql,
// db/schema.sql and db/parts/*.sql on first use (all safe to run again, so every start picks up new columns). Nothing
// leaves this computer. Queries use $1, $2 ... parameters. The database counts days in this computer's time zone.

type Row = Record<string, unknown>;
type Runner = { query: (sql: string, params?: unknown[]) => Promise<Row[]>; exec: (sql: string) => Promise<void> };
type Backend = Runner & { transaction: <T>(fn: (tx: Runner) => Promise<T>) => Promise<T> };
// the transaction the running code is inside, if any: q() and one() then use it without being told (lib/guard commits
// everything an AI writes, and its log line, as one transaction). `open` goes false when it ends, so a task that was
// started inside it and outlives it goes back to the plain connection.
type Scope = { tx: Runner; open: boolean };

// OJ_DATA_DIR: another folder, for the tests (scripts/agent.test.mjs), so they never touch the user's data
export const DEV_DIR = process.env.OJ_DATA_DIR ? path.resolve(process.env.OJ_DATA_DIR) : path.resolve(process.cwd(), ".devdata");
const SQL_DIR = path.resolve(process.cwd(), "..", "db");

const g = globalThis as unknown as { __db?: Promise<Backend>; __dbScope?: AsyncLocalStorage<Scope> };
const scope = (g.__dbScope ??= new AsyncLocalStorage<Scope>());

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
    transaction: (fn) => pg.transaction(async (t) => {
      // A statement that fails must not poison the transaction: code that expects an error and goes on (a time zone
      // name Postgres refuses, say) keeps working, so every statement runs under a savepoint that a failure rolls back.
      const run: Runner = {
        query: async (sql, params) => {
          await t.exec("savepoint oj_stmt");
          try {
            const rows = (await t.query<Row>(sql, params as unknown[])).rows;
            await t.exec("release savepoint oj_stmt");
            return rows;
          } catch (e) {
            await t.exec("rollback to savepoint oj_stmt");
            throw e;
          }
        },
        exec: async (sql) => void (await t.exec(sql)),
      };
      const s: Scope = { tx: run, open: true };
      try { return await scope.run(s, () => fn(run)); } finally { s.open = false; }
    }),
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
  const s = scope.getStore();
  if (s?.open) return (await s.tx.query(sql, params)) as T[];
  return (await (await backend()).query(sql, params)) as T[];
}

/** Run `fn` as one transaction: all of its q() / one() calls (and those of the code it calls) commit together, or
 *  none does when it throws. Inside a transaction already, it joins it. The database has one connection, so other
 *  queries wait until this ends: keep slow work (network, a model) out of it. */
export async function tx<T>(fn: () => Promise<T>): Promise<T> {
  if (scope.getStore()?.open) return fn();
  return (await backend()).transaction(() => fn());
}

/** A piece of work inside a transaction that can be taken back on its own: when `fn` throws, what it wrote is undone and the error goes on; the
 *  transaction around it stays alive. (A plain `savepoint` sent through q() does not work here: q() runs each statement under a savepoint of its
 *  own, and releasing or rolling back to ours removes that one, so q() itself then fails.) Outside a transaction it just runs `fn`. */
export async function sub<T>(fn: () => Promise<T>): Promise<T> {
  const s = scope.getStore();
  if (!s?.open) return fn();
  const name = `oj_sub_${++subCount}`;
  await s.tx.exec(`savepoint ${name}`);
  try {
    const v = await fn();
    await s.tx.exec(`release savepoint ${name}`);
    return v;
  } catch (e) {
    await s.tx.exec(`rollback to savepoint ${name}`);
    await s.tx.exec(`release savepoint ${name}`);
    throw e;
  }
}
let subCount = 0;

/** The first row, or null. */
export async function one<T = Row>(sql: string, params: unknown[] = []): Promise<T | null> {
  return (await q<T>(sql, params))[0] ?? null;
}

/** Run a script with no parameters (several statements). */
export async function exec(sql: string) {
  const s = scope.getStore();
  if (s?.open) return s.tx.exec(sql);
  await (await backend()).exec(sql);
}

/** Text arrays and JSON go in as parameters. */
export const json = (v: unknown) => JSON.stringify(v);
