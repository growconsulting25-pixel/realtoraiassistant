/** Provider-neutral model interface: one bounded JSON-producing call per turn. Swap providers via env only. */
export interface ModelRequest { system: string; user: string; schema: Record<string, unknown>; maxOutputTokens: number; timeoutMs: number }
export interface ModelResult { raw: string; tokensIn: number; tokensOut: number; model: string }
export interface ModelProvider { readonly name: string; complete(req: ModelRequest): Promise<ModelResult> }

export class ModelError extends Error {
  constructor(public category: "timeout" | "http" | "malformed" | "unavailable", message: string) { super(message); this.name = "ModelError"; }
}

export async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number): Promise<Response> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try { return await fetch(url, { ...init, signal: ctl.signal }); }
  catch (e) { throw new ModelError((e as Error).name === "AbortError" ? "timeout" : "http", "model request failed"); }
  finally { clearTimeout(timer); }
}
