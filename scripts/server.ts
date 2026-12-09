/**
 * Self-hosted production server (VPS / Docker): one Node process serves the API, the widget iframe, the public demo,
 * the dashboard and the static files, and runs the CRM worker. Same router as the Netlify functions.
 * Postgres comes from DATABASE_URL; migrations are applied at start-up (advisory-locked, idempotent).
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { route } from "../src/server/router";
import { migrate } from "../src/server/migrate";
import { runMaintenance } from "../src/server/maintenance";

const PORT = Number(process.env.PORT ?? 8080);
const STATIC = path.resolve(process.env.STATIC_DIR ?? "dist");
const TRUST_PROXY = process.env.TRUST_PROXY === "true"; // behind Caddy/Nginx: take the client IP from X-Forwarded-For
const TYPES: Record<string, string> = {
  ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".html": "text/html; charset=utf-8",
  ".png": "image/png", ".svg": "image/svg+xml", ".webp": "image/webp", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".json": "application/json", ".woff2": "font/woff2", ".txt": "text/plain; charset=utf-8",
};
// Same security headers as netlify.toml.
const APP_HEADERS = {
  "x-frame-options": "DENY", "referrer-policy": "strict-origin-when-cross-origin", "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'self'; img-src 'self' https: data:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; script-src 'self'; frame-src 'self'; frame-ancestors 'none'",
};

function log(msg: string) { console.log(`{"at":"${new Date().toISOString()}","event":"server","msg":${JSON.stringify(msg)}}`); }

function clientIp(req: http.IncomingMessage): string {
  const fwd = TRUST_PROXY ? String(req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() : "";
  return fwd || req.socket.remoteAddress || "0.0.0.0";
}

function sendFile(res: http.ServerResponse, file: string, extra: Record<string, string> = {}) {
  const ext = path.extname(file);
  // Hashed build assets can be cached for a year; everything else is revalidated.
  const cache = /\/assets\//.test(file) ? "public, max-age=31536000, immutable" : file.endsWith("widget.js") ? "public, max-age=300" : "no-cache";
  res.writeHead(200, { "content-type": TYPES[ext] ?? "application/octet-stream", "cache-control": cache, "x-content-type-options": "nosniff", ...extra });
  fs.createReadStream(file).pipe(res);
}

/** Resolves a URL path inside the static folder only (no path traversal). */
function staticPath(urlPath: string): string | null {
  let rel: string;
  try { rel = decodeURIComponent(urlPath); } catch { return null; }
  const full = path.resolve(STATIC, "." + rel);
  if (full !== STATIC && !full.startsWith(STATIC + path.sep)) return null;
  return fs.existsSync(full) && fs.statSync(full).isFile() ? full : null;
}

const server = http.createServer(async (req, res) => {
  try {
    const host = req.headers.host ?? `localhost:${PORT}`;
    const proto = TRUST_PROXY && req.headers["x-forwarded-proto"] === "https" ? "https" : TRUST_PROXY ? String(req.headers["x-forwarded-proto"] ?? "http") : "http";
    const url = new URL(req.url ?? "/", `${proto}://${host}`);
    const p = url.pathname;

    if (p.startsWith("/api/") || p.startsWith("/w/") || p === "/demo") {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req) { size += (c as Buffer).length; if (size > 1_000_000) { res.writeHead(413); return res.end(); } chunks.push(c as Buffer); }
      const body = ["GET", "HEAD"].includes(req.method ?? "GET") ? undefined : Buffer.concat(chunks);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(", ") : v);
      const r = await route(new Request(url, { method: req.method, headers, body }), {
        ip: clientIp(req), selfHost: host, waitUntil: (pr) => void pr.catch((e) => log(`background task failed: ${(e as Error).name}`)),
      });
      const out: Record<string, string | string[]> = {};
      r.headers.forEach((v, k) => { out[k] = k === "set-cookie" ? r.headers.getSetCookie() : v; });
      res.writeHead(r.status, out);
      return res.end(Buffer.from(await r.arrayBuffer()));
    }
    if (p === "/") { res.writeHead(302, { location: "/demo" }); return res.end(); }
    if (p === "/app" || p.startsWith("/app/")) {
      const f = staticPath(p);
      return sendFile(res, f ?? path.join(STATIC, "app/index.html"), APP_HEADERS); // single-page app fallback
    }
    const f = staticPath(p);
    if (f) return sendFile(res, f, p === "/widget.js" ? { "access-control-allow-origin": "*" } : {});
    res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
    res.end("Not found");
  } catch (e) {
    log(`request failed: ${(e as Error).name}`);
    if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
    res.end('{"error":"internal_error"}');
  }
});

async function main() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");
  await migrate(process.env.DATABASE_URL, log);
  server.listen(PORT, () => log(`listening on :${PORT}`));
  // CRM outbox every minute; retention and housekeeping once an hour (same schedule as the Netlify worker).
  let running = false;
  setInterval(async () => {
    if (running) return;
    running = true;
    try { await runMaintenance({ retention: new Date().getUTCMinutes() === 0 }); } catch (e) { log(`worker failed: ${(e as Error).message.slice(0, 160)}`); }
    finally { running = false; }
  }, 60_000).unref();
}

for (const sig of ["SIGTERM", "SIGINT"]) process.on(sig, () => { log(`${sig}: shutting down`); server.close(() => process.exit(0)); setTimeout(() => process.exit(0), 10_000).unref(); });

main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
