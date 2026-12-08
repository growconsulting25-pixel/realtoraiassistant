import { fetchWithTimeout, ModelError, type ModelProvider, type ModelRequest } from "./types";

/** Anthropic Messages API via fetch (no SDK). Structured output enforced by a forced tool call. */
export class AnthropicProvider implements ModelProvider {
  readonly name = "anthropic";
  constructor(private o: { apiKey: string; model: string; baseUrl?: string }) {}
  async complete(req: ModelRequest) {
    const res = await fetchWithTimeout(`${this.o.baseUrl ?? "https://api.anthropic.com"}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": this.o.apiKey, "anthropic-version": "2023-06-01" },
      body: JSON.stringify({
        model: this.o.model, max_tokens: req.maxOutputTokens, system: req.system,
        messages: [{ role: "user", content: req.user }],
        tools: [{ name: "respond", description: "Return the assistant turn.", input_schema: req.schema }],
        tool_choice: { type: "tool", name: "respond" },
      }),
    }, req.timeoutMs);
    if (!res.ok) {
      let kind = "";
      try { kind = String(((await res.json()) as { error?: { type?: string; message?: string } }).error?.message ?? "").slice(0, 120); } catch { /* not JSON */ }
      throw new ModelError("http", `status ${res.status}${kind ? `: ${kind}` : ""}`);
    }
    const j = await res.json() as { content?: { type: string; input?: unknown }[]; usage?: { input_tokens?: number; output_tokens?: number }; model?: string };
    const tool = j.content?.find((c) => c.type === "tool_use");
    if (!tool) throw new ModelError("malformed", "no tool output");
    return { raw: JSON.stringify(tool.input), tokensIn: j.usage?.input_tokens ?? 0, tokensOut: j.usage?.output_tokens ?? 0, model: j.model ?? this.o.model };
  }
}
