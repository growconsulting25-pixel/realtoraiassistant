import { service } from "./db";

/** Fixed-window counter shared across function instances (platform table, no tenant data). */
export async function rateLimit(key: string, limit: number, windowSeconds: number): Promise<boolean> {
  const r = await service().query<{ count: number }>(
    `INSERT INTO rate_limits (key, window_start, count) VALUES ($1, now(), 1)
     ON CONFLICT (key) DO UPDATE SET
       count = CASE WHEN rate_limits.window_start < now() - make_interval(secs => $2) THEN 1 ELSE rate_limits.count + 1 END,
       window_start = CASE WHEN rate_limits.window_start < now() - make_interval(secs => $2) THEN now() ELSE rate_limits.window_start END
     RETURNING count`, [key, windowSeconds]);
  return (r.rows[0]?.count ?? 0) <= limit;
}
