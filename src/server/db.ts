import pg from "pg";
import { env } from "./env";

/** Minimal query interface shared by node-postgres and PGlite. */
export interface Queryable { query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<{ rows: T[] }> }
export interface Db extends Queryable { transaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T> }

let instance: Db | null = null;
export function setDb(db: Db | null) { instance = db; }

export function getDb(): Db {
  if (instance) return instance;
  const url = env("DATABASE_URL") ?? env("NETLIFY_DB_URL");
  if (!url) throw new Error("DATABASE_URL is not configured");
  const pool = new pg.Pool({ connectionString: url, max: Number(env("DB_POOL_MAX") ?? 5), ssl: /sslmode=(require|verify)/.test(url) ? { rejectUnauthorized: true } : undefined, statement_timeout: 10_000 });
  instance = {
    query: (t, p) => pool.query(t, p as unknown[]) as never,
    async transaction(fn) {
      const c = await pool.connect();
      try { await c.query("BEGIN"); const r = await fn({ query: (t, p) => c.query(t, p as unknown[]) as never }); await c.query("COMMIT"); return r; }
      catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
      finally { c.release(); }
    },
  };
  return instance;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (s: unknown): s is string => typeof s === "string" && UUID.test(s);

/**
 * Run `fn` with Postgres RLS enforcing a single tenant: the transaction switches to the restricted
 * app_tenant role and sets app.tenant_id. Every tenant-owned read/write in the app goes through here.
 */
export async function withTenant<T>(tenantId: string, fn: (tx: Queryable) => Promise<T>): Promise<T> {
  if (!isUuid(tenantId)) throw new Error("invalid tenant id");
  return getDb().transaction(async (tx) => {
    await tx.query("SET LOCAL ROLE app_tenant");
    await tx.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
    return fn(tx);
  });
}

/**
 * Platform ("service") access without RLS. Only for: public-ID resolution, auth, worker job claiming,
 * rate limits, super-admin endpoints. Kept explicit so reviewers can grep every use.
 */
export function service(): Db { return getDb(); }

export async function one<T>(q: Queryable, text: string, params?: unknown[]): Promise<T | null> {
  return (await q.query<T>(text, params)).rows[0] ?? null;
}
export async function many<T>(q: Queryable, text: string, params?: unknown[]): Promise<T[]> {
  return (await q.query<T>(text, params)).rows;
}
