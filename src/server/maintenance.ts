import { many, service, withTenant } from "./db";
import { audit } from "./audit";
import { processOutbox } from "./outbox";
import { ensureSecrets } from "./auto-secrets";

/** Scheduled every minute: CRM outbox; hourly-ish housekeeping: retention purge and rate-limit cleanup. */
export async function runMaintenance(opts: { retention?: boolean } = {}) {
  await ensureSecrets();
  const outbox = await processOutbox({ limit: 50 });
  let purged = 0;
  if (opts.retention) {
    const tenants = await many<{ id: string; retention_days: number }>(service(), `SELECT id, retention_days FROM tenants`);
    for (const t of tenants) {
      purged += await withTenant(t.id, async (tx) => {
        const r = await tx.query(`DELETE FROM conversations WHERE last_seen_at < now() - make_interval(days => $1) RETURNING id`, [t.retention_days]);
        if (r.rows.length) await audit(tx, t.id, null, "retention.purged", "conversation", null, { count: r.rows.length, retention_days: t.retention_days });
        return r.rows.length;
      });
    }
    await service().query(`DELETE FROM rate_limits WHERE window_start < now() - interval '1 day'`);
    await service().query(`DELETE FROM support_grants WHERE expires_at < now() - interval '30 days'`);
  }
  return { outbox: outbox.length, purged };
}
