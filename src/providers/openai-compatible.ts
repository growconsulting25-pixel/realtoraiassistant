import { fetchWithTimeout, ModelError, type ModelProvider, type ModelRequest } from "./types";

/** Any OpenAI-compatible chat completions endpoint (OpenAI, Mistral, Groq, Ollama, …) via fetch. */
export class OpenAICompatibleProvider implements ModelProvider {
  readonly name = "openai-compatible";
  constructor(private o: { apiKey?: string; model: string; baseUrl: string }) {}
  async complete(req: ModelRequest) {
    const res = await fetchWithTimeout(`${this.o.baseUrl.replace(/\/$/, "")}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(this.o.apiKey ? { authorization: `Bearer ${this.o.apiKey}` } : {}) },
      body: JSON.stringify({
        model: this.o.model, max_tokens: req.maxOutputTokens, temperature: 0.2,
        messages: [{ role: "system", content: req.system }, { role: "user", content: req.user }],
        response_format: { type: "json_schema", json_schema: { name: "turn", strict: false, schema: req.schema } },
      }),
    }, req.timeoutMs);
    if (!res.ok) throw new ModelError("http", `status ${res.status}`);
    const j = await res.json() as { choices?: { message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number }; model?: string };
    const raw = j.choices?.[0]?.message?.content;
    if (!raw) throw new ModelError("malformed", "empty output");
    return { raw, tokensIn: j.usage?.prompt_tokens ?? 0, tokensOut: j.usage?.completion_tokens ?? 0, model: j.model ?? this.o.model };
  }
}
