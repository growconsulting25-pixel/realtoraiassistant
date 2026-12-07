import type { Queryable } from "./db";
import { redact } from "./log";

/** Audit trail with personal content stripped (spec §5, S06). */
export async function audit(tx: Queryable, tenantId: string | null, actorId: string | null, action: string, resourceType: string | null, resourceId: string | null, meta: Record<string, unknown> = {}) {
  await tx.query(`INSERT INTO audit_logs (tenant_id, actor_id, action, resource_type, resource_id, redacted_metadata) VALUES ($1,$2,$3,$4,$5,$6)`,
    [tenantId, actorId, action, resourceType, resourceId, redact(JSON.stringify(meta))]);
}
