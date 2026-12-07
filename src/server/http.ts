export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string) { super(message ?? code); }
}

export function json(data: unknown, init: { status?: number; headers?: Record<string, string> } = {}): Response {
  return new Response(JSON.stringify(data), { status: init.status ?? 200, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", ...(init.headers ?? {}) } });
}

export async function readJson(req: Request, maxBytes = 16 * 1024): Promise<unknown> {
  if (Number(req.headers.get("content-length") ?? 0) > maxBytes) throw new HttpError(413, "payload_too_large");
  const text = await req.text();
  if (text.length > maxBytes) throw new HttpError(413, "payload_too_large");
  try { return JSON.parse(text || "{}"); } catch { throw new HttpError(400, "invalid_json"); }
}

export function errorResponse(err: unknown): Response {
  if (err instanceof HttpError) return json({ error: err.code, message: err.message }, { status: err.status });
  if (err && typeof err === "object" && "issues" in err) return json({ error: "validation_error" }, { status: 400 });
  // Never echo internal errors (they may contain SQL or identifiers); log a redacted line instead.
  console.error("[realtor-ai] unhandled", err instanceof Error ? err.name + ": " + err.message.slice(0, 200) : "unknown");
  return json({ error: "internal_error" }, { status: 500 });
}
