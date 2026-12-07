-- Row-level security (spec §5, test S01).
-- Tenant-scoped requests run inside a transaction that does:
--   SET LOCAL ROLE app_tenant; SELECT set_config('app.tenant_id', <uuid>, true);
-- app_tenant is NOLOGIN and has no BYPASSRLS, so every query it runs is filtered by these policies.
-- Service code (public-ID resolution, worker claiming, login, super-admin) runs as the connection owner and is
-- confined to src/server/service-*.ts.

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_tenant') THEN CREATE ROLE app_tenant NOLOGIN; END IF;
END $$;
GRANT app_tenant TO CURRENT_USER;

CREATE OR REPLACE FUNCTION app_tenant_id() RETURNS uuid LANGUAGE sql STABLE AS
$$ SELECT nullif(current_setting('app.tenant_id', true), '')::uuid $$;

GRANT USAGE ON SCHEMA public TO app_tenant;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['broker_profiles','assistants','domains','integrations','conversations','messages','leads',
                           'consents','outbox','subscriptions','usage_events','memberships'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id())', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO app_tenant', t);
  END LOOP;
END $$;

-- tenants: a tenant session can read/update only its own row.
ALTER TABLE tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE tenants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_self ON tenants USING (id = app_tenant_id()) WITH CHECK (id = app_tenant_id());
GRANT SELECT, UPDATE ON tenants TO app_tenant;

-- knowledge: global published articles are readable by every tenant; writes only on the tenant's own rows.
ALTER TABLE knowledge_articles ENABLE ROW LEVEL SECURITY;
ALTER TABLE knowledge_articles FORCE ROW LEVEL SECURITY;
CREATE POLICY knowledge_read ON knowledge_articles FOR SELECT USING (tenant_id = app_tenant_id() OR (tenant_id IS NULL AND status = 'published'));
CREATE POLICY knowledge_write ON knowledge_articles FOR INSERT WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY knowledge_update ON knowledge_articles FOR UPDATE USING (tenant_id = app_tenant_id()) WITH CHECK (tenant_id = app_tenant_id());
CREATE POLICY knowledge_delete ON knowledge_articles FOR DELETE USING (tenant_id = app_tenant_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON knowledge_articles TO app_tenant;

-- audit: tenants may append and read their own entries, never modify them.
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
CREATE POLICY audit_read ON audit_logs FOR SELECT USING (tenant_id = app_tenant_id());
CREATE POLICY audit_insert ON audit_logs FOR INSERT WITH CHECK (tenant_id = app_tenant_id());
GRANT SELECT, INSERT ON audit_logs TO app_tenant;

-- Platform-only tables: no grants to app_tenant (users, billing_events, rate_limits, mock_crm_contacts).
