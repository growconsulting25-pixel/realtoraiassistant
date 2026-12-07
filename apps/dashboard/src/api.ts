export class ApiError extends Error { constructor(public status: number, public code: string, message: string) { super(message); } }

let tenantId: string | null = localStorage.getItem("ra-tenant");
export function setTenant(id: string) { tenantId = id; localStorage.setItem("ra-tenant", id); }
export const getTenant = () => tenantId;

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; raw?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = { "x-requested-with": "realtor-dashboard" };
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (tenantId && path.startsWith("/dashboard")) headers["x-tenant-id"] = tenantId;
  const r = await fetch("/api" + path, { method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"), headers, credentials: "same-origin", body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined });
  if (r.status === 401 && !path.startsWith("/auth") && path !== "/me") window.dispatchEvent(new Event("ra-unauth"));
  if (!r.ok) {
    let code = "http_" + r.status, msg = r.statusText;
    try { const j = await r.json(); code = j.error ?? code; msg = j.message ?? j.error ?? msg; } catch { /* */ }
    throw new ApiError(r.status, code, msg);
  }
  return opts.raw ? (r as unknown as T) : r.json();
}

/** Authenticated file download (the CSV export needs the tenant header, so a plain link will not do). */
export async function download(path: string, filename: string) {
  const r = await api<Response>(path, { raw: true });
  const url = URL.createObjectURL(await r.blob());
  const a = document.createElement("a"); a.href = url; a.download = filename; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
