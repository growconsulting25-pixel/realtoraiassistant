/** Migration runner for Postgres (staging/prod). Applies netlify/database/migrations/*.sql (Netlify Database applies them itself on deploy; this is for other Postgres hosts) in order, once each, under an advisory lock. */
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

export async function migrate(connectionString: string, log: (m: string) => void = console.log) {
  const dir = path.resolve("netlify/database/migrations");
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    await client.query(`SELECT pg_advisory_lock(771001)`);
    await client.query(`CREATE TABLE IF NOT EXISTS _migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const done = new Set((await client.query<{ name: string }>(`SELECT name FROM _migrations`)).rows.map((r) => r.name));
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".sql")).sort()) {
      if (done.has(f)) continue;
      await client.query("BEGIN");
      try { await client.query(fs.readFileSync(path.join(dir, f), "utf8")); await client.query(`INSERT INTO _migrations (name) VALUES ($1)`, [f]); await client.query("COMMIT"); log(`applied ${f}`); }
      catch (e) { await client.query("ROLLBACK"); throw new Error(`Migration ${f} failed: ${(e as Error).message}`); }
    }
  } finally {
    await client.query(`SELECT pg_advisory_unlock(771001)`).catch(() => {});
    await client.end();
  }
}

if (process.argv[1] && /migrate\.(ts|js|mjs)$/.test(process.argv[1])) {
  const url = process.env.DATABASE_URL;
  if (!url) { console.error("DATABASE_URL is required"); process.exit(1); }
  migrate(url).then(() => console.log("migrations: up to date")).catch((e) => { console.error(e.message); process.exit(1); });
}
