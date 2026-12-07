-- Utilmo AI — Assistant immobilier: core schema (spec §5). UUID PKs, timestamptz (UTC), tenant_id on every tenant row.
-- Rollback: see docs/04_OPERATIONS.md (drop in reverse order on a fresh staging DB; never on prod without a backup).

CREATE TABLE tenants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 200),
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9-]{2,60}$'),
  status text NOT NULL DEFAULT 'trial' CHECK (status IN ('trial','active','past_due','suspended','cancelled')),
  is_demo boolean NOT NULL DEFAULT false,
  retention_days integer NOT NULL DEFAULT 730 CHECK (retention_days BETWEEN 30 AND 3650),
  locale text NOT NULL DEFAULT 'fr' CHECK (locale IN ('fr','en')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL UNIQUE,
  name text,
  password_hash text NOT NULL,
  is_super_admin boolean NOT NULL DEFAULT false,
  active boolean NOT NULL DEFAULT true,
  ui_language text NOT NULL DEFAULT 'fr' CHECK (ui_language IN ('fr','en')),
  failed_logins integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  last_login_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner','admin','agent','viewer')),
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);

CREATE TABLE broker_profiles (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  name text NOT NULL DEFAULT '',
  agency text NOT NULL DEFAULT '',
  licence_scope text NOT NULL DEFAULT 'residential',
  bio_fr text NOT NULL DEFAULT '',
  bio_en text NOT NULL DEFAULT '',
  areas text[] NOT NULL DEFAULT '{}',
  public_email text,
  public_phone text,
  website text,
  privacy_url text,
  booking_url text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE assistants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  public_id text NOT NULL UNIQUE CHECK (public_id ~ '^[A-Za-z0-9_-]{8,64}$'),
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused')),
  theme_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  welcome_fr text NOT NULL DEFAULT '',
  welcome_en text NOT NULL DEFAULT '',
  enabled_intents text[] NOT NULL DEFAULT ARRAY['buyer','seller','investor','valuation','visit','handover'],
  prompt_version integer NOT NULL DEFAULT 1,
  notice_version text NOT NULL DEFAULT 'v1',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id)
);
CREATE UNIQUE INDEX assistants_one_per_tenant ON assistants (tenant_id);

CREATE TABLE domains (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  assistant_id uuid NOT NULL,
  tenant_id uuid NOT NULL,
  hostname text NOT NULL CHECK (hostname ~ '^[a-z0-9.-]{1,253}$'),
  verification_token text NOT NULL,
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (assistant_id, hostname),
  FOREIGN KEY (assistant_id, tenant_id) REFERENCES assistants(id, tenant_id) ON DELETE CASCADE
);

CREATE TABLE integrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('mock','utilmo')),
  encrypted_secret text,          -- AES-256-GCM ciphertext; never returned by any API
  secret_hint text,               -- last 4 characters, for display only
  mapping_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'untested' CHECK (status IN ('untested','ok','error','disabled')),
  last_test_at timestamptz,
  last_error_code text,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (tenant_id)
);

CREATE TABLE conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  assistant_id uuid NOT NULL,
  session_hash text NOT NULL,
  locale text NOT NULL DEFAULT 'fr' CHECK (locale IN ('fr','en')),
  state text NOT NULL DEFAULT 'new',
  intent_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  collected_fields_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  pending_field text,
  is_test boolean NOT NULL DEFAULT false,
  source_path text,
  started_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (assistant_id, tenant_id) REFERENCES assistants(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX conversations_tenant_time ON conversations (tenant_id, started_at DESC);

CREATE TABLE messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  role text NOT NULL CHECK (role IN ('visitor','assistant','system')),
  content text NOT NULL,
  model_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  client_message_id text,
  response_json jsonb,            -- stored reply for idempotent replays
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (conversation_id, client_message_id),
  FOREIGN KEY (conversation_id, tenant_id) REFERENCES conversations(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX messages_conv ON messages (tenant_id, conversation_id, created_at);

CREATE TABLE leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  name text NOT NULL,
  normalized_email text,
  normalized_phone text,
  preferred_channel text CHECK (preferred_channel IN ('email','phone','sms')),
  language text NOT NULL DEFAULT 'fr',
  intents text[] NOT NULL DEFAULT '{}',
  project_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  qualification_status text NOT NULL DEFAULT 'partial' CHECK (qualification_status IN ('partial','qualified')),
  priority boolean NOT NULL DEFAULT false,
  summary text NOT NULL DEFAULT '',
  crm_contact_id text,
  sync_status text NOT NULL DEFAULT 'pending' CHECK (sync_status IN ('pending','syncing','synced','failed','manual_review')),
  revision integer NOT NULL DEFAULT 1,
  synced_revision integer NOT NULL DEFAULT 0,
  content_hash text NOT NULL DEFAULT '',
  welcome_triggered_at timestamptz,
  conflict_reason text,
  duplicate_of uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (normalized_email IS NOT NULL OR normalized_phone IS NOT NULL),
  UNIQUE (conversation_id),
  UNIQUE (id, tenant_id),
  FOREIGN KEY (conversation_id, tenant_id) REFERENCES conversations(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX leads_tenant_time ON leads (tenant_id, created_at DESC);
CREATE INDEX leads_email ON leads (tenant_id, normalized_email);
CREATE INDEX leads_phone ON leads (tenant_id, normalized_phone);

CREATE TABLE consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  conversation_id uuid NOT NULL,
  lead_id uuid,
  purpose text NOT NULL CHECK (purpose IN ('inquiry','marketing')),
  channel text NOT NULL CHECK (channel IN ('email','phone','sms','any')),
  granted boolean NOT NULL,
  notice_version text NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  evidence_ref text NOT NULL,      -- e.g. "ui:consent_form:<client_message_id>"
  FOREIGN KEY (conversation_id, tenant_id) REFERENCES conversations(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX consents_conv ON consents (tenant_id, conversation_id, recorded_at);

CREATE TABLE outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL,
  lead_id uuid NOT NULL,
  revision integer NOT NULL,
  event_type text NOT NULL CHECK (event_type IN ('lead.created','lead.updated')),
  idempotency_key text NOT NULL UNIQUE,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','syncing','retry','synced','failed','manual_review','dead','superseded')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  last_error_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (lead_id, tenant_id) REFERENCES leads(id, tenant_id) ON DELETE CASCADE
);
CREATE INDEX outbox_due ON outbox (status, next_attempt_at);
CREATE INDEX outbox_lead ON outbox (tenant_id, lead_id, revision);

CREATE TABLE knowledge_articles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid REFERENCES tenants(id) ON DELETE CASCADE,   -- NULL = global article (super-admin managed)
  paired_key text NOT NULL,                                   -- shared by the FR and EN versions
  locale text NOT NULL CHECK (locale IN ('fr','en')),
  topic text NOT NULL,
  question text NOT NULL,
  answer text NOT NULL,
  suggested_intent text,
  regulated boolean NOT NULL DEFAULT false,                   -- legal/tax/financing facts: suppressed when stale
  source_url text,
  source_verified boolean NOT NULL DEFAULT false,
  reviewer text,
  reviewed_at timestamptz,
  review_due_at timestamptz,
  status text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','pending_review','published','archived')),
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX knowledge_unique ON knowledge_articles (coalesce(tenant_id, '00000000-0000-0000-0000-000000000000'::uuid), paired_key, locale);

CREATE TABLE subscriptions (
  tenant_id uuid PRIMARY KEY REFERENCES tenants(id) ON DELETE CASCADE,
  provider text NOT NULL DEFAULT 'manual',
  provider_ref text,
  plan text NOT NULL DEFAULT 'pilot',
  status text NOT NULL DEFAULT 'trialing' CHECK (status IN ('trialing','active','past_due','cancelled')),
  period_end timestamptz,
  conversation_allowance integer NOT NULL DEFAULT 300,
  over_quota_mode text NOT NULL DEFAULT 'deterministic' CHECK (over_quota_mode IN ('deterministic','pause')),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
  conversation_id uuid,
  event_type text NOT NULL CHECK (event_type IN ('conversation_counted','model_call','model_fallback')),
  tokens_in integer NOT NULL DEFAULT 0,
  tokens_out integer NOT NULL DEFAULT 0,
  estimated_cost_micro_cad bigint NOT NULL DEFAULT 0,       -- integer micro-dollars CAD, never floats
  occurred_at timestamptz NOT NULL DEFAULT now(),
  dedupe_key text UNIQUE
);
CREATE INDEX usage_tenant_time ON usage_events (tenant_id, occurred_at);

CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id uuid,
  actor_id uuid,
  action text NOT NULL,
  resource_type text,
  resource_id text,
  redacted_metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_tenant_time ON audit_logs (tenant_id, created_at DESC);

-- Platform tables (no tenant data): replay protection, rate limits, mock CRM storage for dev/staging.
CREATE TABLE billing_events (provider_event_id text PRIMARY KEY, received_at timestamptz NOT NULL DEFAULT now());
CREATE TABLE rate_limits (key text PRIMARY KEY, window_start timestamptz NOT NULL DEFAULT now(), count integer NOT NULL DEFAULT 0);
CREATE TABLE mock_crm_contacts (
  id text PRIMARY KEY,
  account text NOT NULL,             -- hash of the tenant's mock credential: each tenant sees its own mock "account"
  email text, phone text,
  data jsonb NOT NULL DEFAULT '{}'::jsonb,
  tags text[] NOT NULL DEFAULT '{}',
  workflows text[] NOT NULL DEFAULT '{}',
  idempotency_keys text[] NOT NULL DEFAULT '{}',
  updated_at timestamptz NOT NULL DEFAULT now()
);
