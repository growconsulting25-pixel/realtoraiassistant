import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import type { Db, Queryable } from "./db";

/** Embedded Postgres for dev and tests — same migrations and RLS as production. */
export async function createLocalDb(dataDir?: string): Promise<{ db: Db; pg: PGlite }> {
  const pg = new PGlite({ dataDir });
  await pg.exec(`CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
  const dir = path.resolve("netlify/database/migrations");
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
    if ((await pg.query(`SELECT 1 FROM _migrations WHERE name = $1`, [f])).rows.length) continue;
    await pg.exec(fs.readFileSync(path.join(dir, f), "utf8"));
    await pg.query(`INSERT INTO _migrations (name) VALUES ($1)`, [f]);
  }
  // PGlite has a single connection: serialise work so a transaction is never interleaved with other queries.
  let chain: Promise<unknown> = Promise.resolve();
  const enqueue = <T>(fn: () => Promise<T>): Promise<T> => { const run = chain.then(fn); chain = run.catch(() => undefined); return run; };
  const db: Db = {
    query: (text, params) => enqueue(() => pg.query(text, params as unknown[])) as never,
    transaction: (fn) => enqueue(() => pg.transaction((tx) => fn({ query: (t, p) => tx.query(t, p as unknown[]) as never } as Queryable))),
  };
  return { db, pg };
}
