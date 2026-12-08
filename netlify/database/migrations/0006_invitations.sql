-- Single-use links: invitations (new broker, team member) and password resets. Only a hash of the token is stored.
CREATE TABLE IF NOT EXISTS invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  token_hash text NOT NULL UNIQUE,
  purpose text NOT NULL CHECK (purpose IN ('invite','reset')),
  email text NOT NULL,
  tenant_id uuid REFERENCES tenants(id) ON DELETE CASCADE,
  role text CHECK (role IN ('owner','admin','agent','viewer')),
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS invitations_tenant ON invitations (tenant_id, created_at DESC);
REVOKE ALL ON invitations FROM PUBLIC;
-- Accounts created by invitation have no usable password until the link is accepted.
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_set boolean NOT NULL DEFAULT true;
