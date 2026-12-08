/** Single entry point for /api/* and /w/:publicId. Kept framework-free so Netlify, the dev server and tests share it. */
import { createSession, handleAddressSuggest, handleConsent, handleMessage, handleStatus, type ReqCtx } from "./chat";
import { handleDashboard } from "./dashboard-api";
import { handleAdmin } from "./admin-api";
import { handleAuth, handleMe } from "./account-api";
import { handleBillingWebhook } from "./billing";
import { frameAncestors, resolveAssistant } from "./assistants";
import { HttpError, errorResponse, json } from "./http";
import { env } from "./env";
import { ensureSecrets } from "./auto-secrets";
import { one, service } from "./db";

const PUBLIC_CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type, authorization", "access-control-max-age": "600" };

export async function route(req: Request, ctx: ReqCtx = {}): Promise<Response> {
  const url = new URL(req.url);
  const p = url.pathname.replace(/\/+$/, "") || "/";
  const selfHost = ctx.selfHost ?? url.host;
  const c: ReqCtx = { ...ctx, selfHost };
  let m: RegExpMatchArray | null;
  try {
    await ensureSecrets();
    // Public visitor API (token-authenticated after session creation; called from the iframe, same origin).
    if ((m = p.match(/^\/api\/(widget|chat)\//))) {
      if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: PUBLIC_CORS });
      const r = await visitor(req, p, c);
      for (const [k, v] of Object.entries(PUBLIC_CORS)) r.headers.set(k, v);
      return r;
    }
    if ((m = p.match(/^\/w\/([A-Za-z0-9_-]{8,64})$/)) && req.method === "GET") return widgetFrame(m[1], url);
    if (p === "/api/health") return json({ ok: true });
    if (p === "/demo" && req.method === "GET") return await salesDemo();
    if (p.startsWith("/api/auth/")) return await handleAuth(req, p.slice(9), c);
    if (p === "/api/me") return await handleMe(req);
    if (p.startsWith("/api/dashboard/")) return await handleDashboard(req, p.slice(14), c);
    if (p.startsWith("/api/admin/")) return await handleAdmin(req, p.slice(10));
    if (p === "/api/billing/webhook" && req.method === "POST") return await handleBillingWebhook(req);
    throw new HttpError(404, "not_found");
  } catch (e) { return errorResponse(e); }
}

async function visitor(req: Request, p: string, c: ReqCtx): Promise<Response> {
  let m: RegExpMatchArray | null;
  try {
    if (req.method === "GET" && (m = p.match(/^\/api\/widget\/([\w-]+)\/bootstrap$/))) return await bootstrap(m[1]);
    if (req.method === "POST" && (m = p.match(/^\/api\/widget\/([\w-]+)\/session$/))) return await createSession(req, m[1], c);
    if (req.method === "POST" && (m = p.match(/^\/api\/chat\/([\w-]+)\/messages$/))) return await handleMessage(req, m[1], c);
    if (req.method === "POST" && (m = p.match(/^\/api\/chat\/([\w-]+)\/consent$/))) return await handleConsent(req, m[1], c);
    if (req.method === "GET" && (m = p.match(/^\/api\/chat\/([\w-]+)\/status$/))) return await handleStatus(req, m[1]);
    if (req.method === "GET" && (m = p.match(/^\/api\/chat\/([\w-]+)\/address$/))) return await handleAddressSuggest(req, m[1], c);
    throw new HttpError(404, "not_found");
  } catch (e) { return errorResponse(e); }
}

/** Public branding only: no domains, no integration, no internal ids. */
async function bootstrap(publicId: string): Promise<Response> {
  const a = await resolveAssistant(publicId);
  if (!a) throw new HttpError(404, "not_found");
  const live = a.status === "active" && ["active", "trial"].includes(a.tenantStatus);
  return json({
    publicId: a.publicId, available: live, locale: a.locale, theme: a.theme, isDemo: a.isDemo,
    broker: { name: a.broker.name, agency: a.broker.agency, privacyUrl: a.broker.privacyUrl ?? null, publicEmail: a.broker.publicEmail ?? null, publicPhone: a.broker.publicPhone ?? null },
    noticeVersion: a.broker.noticeVersion,
  }, { headers: { "cache-control": "public, max-age=60" } });
}

const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

/** The iframe document. frame-ancestors restricts embedding to the realtor's verified domains (+ this deployment). */
async function widgetFrame(publicId: string, url: URL): Promise<Response> {
  const a = await resolveAssistant(publicId);
  if (!a) return new Response("Not found", { status: 404 });
  const asset = env("WIDGET_ASSET_BASE") ?? "/widget";
  const html = `<!doctype html><html lang="${a.locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(a.theme.assistantName)}</title><link rel="stylesheet" href="${asset}/frame.css"></head>
<body><div id="app" data-public-id="${esc(publicId)}" data-preview="${url.searchParams.get("preview") === "1" ? "1" : "0"}"></div>
<script type="module" src="${asset}/frame.js"></script></body></html>`;
  return new Response(html, { headers: {
    "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin",
    "content-security-policy": `default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors ${frameAncestors(a)}; base-uri 'none'; form-action 'none'`,
  } });
}

/** Public sales demo: the Utilmo-branded assistant (mock CRM) on a neutral page. Realtor assistants are never shown here. */
async function salesDemo(): Promise<Response> {
  const d = await one<{ public_id: string }>(service(), `SELECT a.public_id FROM assistants a JOIN tenants t ON t.id = a.tenant_id WHERE t.slug = 'demo-utilmo' AND t.is_demo`);
  const body = d
    ? `<p>Version de démonstration aux couleurs d’Utilmo pour l’équipe de vente. Chaque courtier obtient son propre assistant à ses couleurs.</p>
       <p>Les conversations vont dans un CRM simulé : aucune donnée n’est envoyée à Utilmo CRM. Cliquez sur le bouton en bas à droite.</p>
       <script src="/widget.js" data-assistant="${esc(d.public_id)}" async></script>`
    : `<p>La plateforme n’est pas encore configurée. Ouvrez <a href="/app/">/app/</a> pour créer le premier compte administrateur.</p>`;
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">
<title>Utilmo AI — Démo assistant immobilier</title><link rel="icon" href="/brand/utilmo-icon.png">
<style>body{font-family:Montserrat,system-ui,sans-serif;margin:0;background:#f6f3fa;color:#1d2124}main{max-width:820px;margin:auto;padding:48px 24px}h1{color:#4c2b7b}img{height:40px}a{color:#4c2b7b}</style></head>
<body><main><img src="/brand/utilmo-logo_2024.png" alt="Utilmo"><h1>Assistant immobilier — démonstration</h1>${body}
<p style="margin-top:40px;font-size:14px"><a href="/app/">Tableau de bord →</a></p></main></body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "content-security-policy": "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline'; frame-src 'self'; connect-src 'self'; frame-ancestors 'none'" } });
}
