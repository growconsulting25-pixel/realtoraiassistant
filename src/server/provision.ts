/** Tenant provisioning and knowledge import (service context: platform operations only). */
import fs from "node:fs";
import bundledKb from "../../spec/knowledge_base.json";
import { expandSeed, type SeedArticle } from "../core/knowledge-seed";
import { encrypt, hashPassword, randomToken } from "./crypto";
import { one, service, withTenant } from "./db";
import { env } from "./env";
import type { Theme } from "./assistants";

export interface NewTenant {
  name: string; slug: string; locale?: "fr" | "en"; isDemo?: boolean;
  broker?: { name?: string; agency?: string; areas?: string[]; publicEmail?: string; publicPhone?: string; website?: string; privacyUrl?: string };
  theme?: Partial<Theme>; welcomeFr?: string; welcomeEn?: string; status?: "draft" | "active";
  owner?: { email: string; password: string; name?: string };
  mockCrmSecret?: string; allowance?: number; aiMode?: "guided" | "smart";
}

export async function createTenant(t: NewTenant): Promise<{ tenantId: string; publicId: string; assistantId: string; ownerId: string | null }> {
  const tenant = await one<{ id: string }>(service(), `INSERT INTO tenants (name, slug, locale, is_demo, status) VALUES ($1,$2,$3,$4,'trial') RETURNING id`, [t.name, t.slug, t.locale ?? "fr", !!t.isDemo]);
  const tenantId = tenant!.id;
  const publicId = "ra_" + randomToken(12).replace(/[^A-Za-z0-9_-]/g, "");
  let ownerId: string | null = null;
  if (t.owner) {
    const u = await one<{ id: string }>(service(), `INSERT INTO users (email, name, password_hash) VALUES (lower($1),$2,$3) ON CONFLICT (email) DO UPDATE SET email = excluded.email RETURNING id`, [t.owner.email, t.owner.name ?? null, await hashPassword(t.owner.password)]);
    ownerId = u!.id;
  }
  const assistantId = await withTenant(tenantId, async (tx) => {
    const b = t.broker ?? {};
    await tx.query(`INSERT INTO broker_profiles (tenant_id, name, agency, areas, public_email, public_phone, website, privacy_url) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [tenantId, b.name ?? "", b.agency ?? "", b.areas ?? [], b.publicEmail ?? null, b.publicPhone ?? null, b.website ?? null, b.privacyUrl ?? null]);
    const a = await one<{ id: string }>(tx, `INSERT INTO assistants (tenant_id, public_id, status, theme_json, welcome_fr, welcome_en, ai_mode) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [tenantId, publicId, t.status ?? "draft", JSON.stringify(t.theme ?? {}), t.welcomeFr ?? "", t.welcomeEn ?? "", t.aiMode ?? "guided"]);
    await tx.query(`INSERT INTO subscriptions (tenant_id, plan, status, conversation_allowance) VALUES ($1,'pilot','trialing',$2)`, [tenantId, t.allowance ?? Number(env("DEFAULT_CONVERSATION_ALLOWANCE") ?? 300)]);
    if (t.mockCrmSecret) await tx.query(`INSERT INTO integrations (tenant_id, provider, encrypted_secret, secret_hint, status) VALUES ($1,'mock',$2,$3,'untested')`, [tenantId, encrypt(t.mockCrmSecret), t.mockCrmSecret.slice(-4)]);
    if (ownerId) await tx.query(`INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1,$2,'owner')`, [tenantId, ownerId]);
    return a!.id;
  });
  return { tenantId, publicId, assistantId, ownerId };
}

/** Import the handoff knowledge base as GLOBAL articles in pending_review (never auto-published). */
export async function importGlobalKnowledge(path?: string, opts: { publishAsDevFixture?: boolean } = {}) {
  // Bundled copy by default so serverless functions do not depend on the working directory.
  const kb = (path ? JSON.parse(fs.readFileSync(path, "utf8")) : bundledKb) as { articles: SeedArticle[] };
  let n = 0;
  for (const r of expandSeed(kb)) {
    const dev = opts.publishAsDevFixture;
    await service().query(`INSERT INTO knowledge_articles (tenant_id, paired_key, locale, topic, question, answer, suggested_intent, regulated, source_url, source_verified, status, reviewer, reviewed_at, review_due_at)
      VALUES (NULL,$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT DO NOTHING`,
      [r.paired_key, r.locale, r.topic, r.question, r.answer, r.suggested_intent, r.regulated, r.source_url, r.source_verified,
        dev ? "published" : "pending_review", dev ? "DEV FIXTURE — not legally reviewed" : null, dev ? new Date() : null, dev ? new Date(Date.now() + 90 * 86400_000) : null]);
    n++;
  }
  return n;
}

/** Utilmo-branded demo assistant for the sales team (mock CRM; test conversations excluded from metrics). */
export async function seedDemoTenant(base = "") {
  const existing = await one<{ id: string }>(service(), `SELECT id FROM tenants WHERE slug = 'demo-utilmo'`);
  if (existing) return null;
  return createTenant({
    name: "Démo Utilmo", slug: "demo-utilmo", isDemo: true, status: "active", mockCrmSecret: "mock_demo_" + randomToken(8),
    broker: { name: "Équipe Utilmo", agency: "Utilmo (démonstration)", areas: ["Montréal", "Laval", "Rive-Sud"], publicEmail: "demo@example.invalid", website: base || undefined },
    theme: { assistantName: "Utilmo AI", primaryColor: "#4c2b7b", accentColor: "#f47421", logoUrl: "/brand/utilmo-logo_2024.png", avatarUrl: "/brand/utilmo-icon.png", launcherLabelFr: "Une question immobilière ?", launcherLabelEn: "Real estate question?" },
    welcomeFr: "Bonjour! Je suis l’assistant virtuel (IA) de démonstration Utilmo, pas un courtier. Achat, vente, investissement ou évaluation : comment puis-je vous aider ?",
    welcomeEn: "Hello! I’m the Utilmo demo virtual assistant (AI), not a broker. Buying, selling, investing or a valuation: how can I help?",
  });
}

/**
 * First-run platform setup: global knowledge (pending review unless explicitly marked as a test fixture) and the
 * Utilmo-branded demo assistant for the sales team, owned by the first super-admin.
 */
export async function initialPlatformSetup(ownerUserId: string, base: string, opts: { knowledgeAsTestFixture?: boolean } = {}) {
  if (!(await one(service(), `SELECT 1 FROM knowledge_articles WHERE tenant_id IS NULL LIMIT 1`))) await importGlobalKnowledge(undefined, { publishAsDevFixture: opts.knowledgeAsTestFixture });
  const demo = await seedDemoTenant(base);
  if (demo) await withTenant(demo.tenantId, (tx) => tx.query(`INSERT INTO memberships (tenant_id, user_id, role) VALUES ($1,$2,'owner') ON CONFLICT DO NOTHING`, [demo.tenantId, ownerUserId]));
  return demo;
}
