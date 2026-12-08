/**
 * Domain verification without DNS: the realtor installs the snippet, we fetch their home page and look for their own
 * assistant id. Only someone who controls the site's content can do that. Guarded against server-side request forgery:
 * public https hosts only, private/loopback/link-local addresses refused, redirects limited to the same site, small body.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number);
    return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168)
      || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x.startsWith("::ffff:")) return isPrivateAddress(x.slice(7));
    return x === "::1" || x === "::" || x.startsWith("fc") || x.startsWith("fd") || x.startsWith("fe8") || x.startsWith("fe9") || x.startsWith("fea") || x.startsWith("feb") || x.startsWith("ff");
  }
  return true;
}

type Fetcher = (url: string) => Promise<{ status: number; location: string | null; body: string }>;

async function publicOnly(host: string) {
  if (isIP(host)) throw new Error("ip_not_allowed");
  const addrs = await lookup(host, { all: true });
  if (!addrs.length || addrs.some((a) => isPrivateAddress(a.address))) throw new Error("private_address");
}

const defaultFetcher: Fetcher = async (url) => {
  await publicOnly(new URL(url).hostname);
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 6000);
  try {
    const r = await fetch(url, { redirect: "manual", signal: ctl.signal, headers: { "user-agent": "UtilmoAI-InstallCheck/1.0", accept: "text/html" } });
    let body = "";
    if (r.body && r.status < 300) {
      const reader = r.body.getReader(); const dec = new TextDecoder(); let n = 0;
      for (;;) { const { done, value } = await reader.read(); if (done) break; n += value.length; body += dec.decode(value, { stream: true }); if (n > 1_500_000) { await reader.cancel(); break; } }
    }
    return { status: r.status, location: r.headers.get("location"), body };
  } finally { clearTimeout(t); }
};
let fetcher: Fetcher = defaultFetcher;
export function setSiteFetcher(f: Fetcher | null) { fetcher = f ?? defaultFetcher; }

/** True when the site's page contains this assistant's id (the installed snippet). */
export async function siteHasSnippet(hostname: string, publicId: string): Promise<{ found: boolean; reason?: string }> {
  const allowed = new Set([hostname, `www.${hostname}`]);
  for (const start of [`https://${hostname}/`, `https://www.${hostname}/`]) {
    let url = start;
    try {
      for (let hop = 0; hop < 4; hop++) {
        const r = await fetcher(url);
        if (r.status >= 300 && r.status < 400 && r.location) {
          const next = new URL(r.location, url);
          if (next.protocol !== "https:" || !allowed.has(next.hostname)) return { found: false, reason: "redirect_to_other_site" };
          url = next.toString(); continue;
        }
        if (r.status >= 400) break;
        if (r.body.includes(publicId)) return { found: true };
        break;
      }
    } catch (e) {
      const m = (e as Error).message;
      if (m === "private_address" || m === "ip_not_allowed") return { found: false, reason: m };
    }
  }
  return { found: false, reason: "snippet_not_found" };
}
