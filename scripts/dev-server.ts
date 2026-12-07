/**
 * Local development: embedded Postgres (PGlite, .data/), the API, the widget and the dashboard on :8888,
 * plus a fake realtor website on :3000 that embeds the widget cross-origin. Mock CRM only. Never used in production.
 */
process.env.APP_DEV ??= "1";
process.env.REQUIRE_DOMAIN_VERIFICATION ??= "false";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { setDb, one, service } from "../src/server/db";
import { createLocalDb } from "../src/server/pglite";
import { createTenant, importGlobalKnowledge, seedDemoTenant } from "../src/server/provision";
import { hashPassword } from "../src/server/crypto";
import { route } from "../src/server/router";
import { runMaintenance } from "../src/server/maintenance";

const PORT = Number(process.env.PORT ?? 8888), SITE_PORT = Number(process.env.SITE_PORT ?? 3000);
const DEV_PASSWORD = "Demo-Password-2026";
const TYPES: Record<string, string> = { ".js": "text/javascript", ".css": "text/css", ".html": "text/html; charset=utf-8", ".png": "image/png", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2" };

async function main() {
  const { db } = await createLocalDb(process.env.MEMORY_DB ? undefined : ".data/pglite");
  setDb(db);
  await seed();

  http.createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host}`);
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/w/")) {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      const body = ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : Buffer.concat(chunks);
      const r = await route(new Request(url, { method: req.method, headers: req.headers as Record<string, string>, body }), { ip: req.socket.remoteAddress ?? "127.0.0.1", waitUntil: (p) => void p.catch(() => {}), selfHost: url.host });
      res.writeHead(r.status, Object.fromEntries(r.headers));
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    if (url.pathname === "/") {
      const ids = JSON.parse(fs.readFileSync("demo-site/assistants.json", "utf8")) as Record<string, string>;
      res.writeHead(200, { "content-type": TYPES[".html"] });
      return res.end(fs.readFileSync("demo-site/sales-demo.html", "utf8").replace("__DEMO__", ids["demo-utilmo"] ?? ""));
    }
    if (url.pathname.startsWith("/app")) return file(res, path.join("dist", url.pathname.replace(/^\/app\/?/, "app/")), "dist/app/index.html");
    if (url.pathname.startsWith("/brand/")) return file(res, path.join("public", url.pathname));
    return file(res, path.join("dist", url.pathname));
  }).listen(PORT, () => console.log(`[dev] app + API on http://localhost:${PORT}  (dashboard: /app/, sales demo: /)`));

  http.createServer((req, res) => {
    const p = new URL(req.url ?? "/", "http://x").pathname;
    file(res, p === "/" ? "demo-site/index.html" : path.join("demo-site", p));
  }).listen(SITE_PORT, () => console.log(`[dev] fake realtor website on http://localhost:${SITE_PORT}`));

  setInterval(() => void runMaintenance().catch((e) => console.error("[dev] worker", e)), 5000);
}

function file(res: http.ServerResponse, p: string, fallback?: string) {
  const safe = path.normalize(p);
  if (safe.includes("..")) { res.writeHead(400); return res.end(); }
  const target = fs.existsSync(safe) && fs.statSync(safe).isFile() ? safe : fallback && fs.existsSync(fallback) ? fallback : null;
  if (!target) { res.writeHead(404); return res.end("Not found"); }
  res.writeHead(200, { "content-type": TYPES[path.extname(target)] ?? "application/octet-stream", "cache-control": "no-store" });
  fs.createReadStream(target).pipe(res);
}

async function seed() {
  if (!(await one(service(), `SELECT 1 FROM knowledge_articles LIMIT 1`))) await importGlobalKnowledge("spec/knowledge_base.json", { publishAsDevFixture: true });
  await seedDemoTenant(`http://localhost:${PORT}`);
  if (!(await one(service(), `SELECT 1 FROM tenants WHERE slug = 'marie-tremblay'`))) {
    await createTenant({ name: "Marie Tremblay Immobilier", slug: "marie-tremblay", status: "active", mockCrmSecret: "mock_marie_dev",
      owner: { email: "marie@example.test", password: DEV_PASSWORD, name: "Marie Tremblay" },
      broker: { name: "Marie Tremblay", agency: "Agence Exemple", areas: ["Laval", "Blainville", "Terrebonne"], publicEmail: "marie@example.test", publicPhone: "+15145550199" },
      theme: { assistantName: "Assistant de Marie", primaryColor: "#0f5f5c", accentColor: "#d9a441", launcherLabelFr: "Parlons immobilier", launcherLabelEn: "Let’s talk real estate" } });
  }
  if (!(await one(service(), `SELECT 1 FROM users WHERE is_super_admin`))) {
    await service().query(`INSERT INTO users (email, name, password_hash, is_super_admin) VALUES ('admin@example.test','Platform admin',$1,true)`, [await hashPassword(DEV_PASSWORD)]);
  }
  const ids = (await service().query<{ slug: string; public_id: string }>(`SELECT t.slug, a.public_id FROM tenants t JOIN assistants a ON a.tenant_id = t.id`)).rows;
  fs.writeFileSync("demo-site/assistants.json", JSON.stringify(Object.fromEntries(ids.map((r) => [r.slug, r.public_id]))));
  console.log(`[dev] logins (dev only): marie@example.test / admin@example.test — password ${DEV_PASSWORD}`);
  console.log(`[dev] assistants:`, Object.fromEntries(ids.map((r) => [r.slug, r.public_id])));
}

main().catch((e) => { console.error(e); process.exit(1); });
