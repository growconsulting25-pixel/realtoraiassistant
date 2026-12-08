import { env, isDevMode } from "../server/env";
import { AnthropicProvider } from "./anthropic";
import { OpenAICompatibleProvider } from "./openai-compatible";
import type { ModelProvider } from "./types";

let override: ModelProvider | null | undefined;
/** Tests only: inject a fake provider (refused outside dev/test). */
export function setModelOverride(p: ModelProvider | null | undefined) {
  if (p !== undefined && !isDevMode()) throw new Error("model overrides are not allowed in production");
  override = p;
}

/** Returns null for AI_PROVIDER=none (deterministic-only operation, the default). */
export function getModel(): ModelProvider | null {
  if (override !== undefined) return override;
  const p = env("AI_PROVIDER") ?? "none";
  const model = env("AI_MODEL");
  if (p === "none" || !model) return null;
  // On Netlify, the AI Gateway injects ANTHROPIC_API_KEY / ANTHROPIC_BASE_URL automatically: no provider account or key to manage.
  if (p === "anthropic") {
    const k = env("AI_API_KEY") ?? env("ANTHROPIC_API_KEY");
    return k ? new AnthropicProvider({ apiKey: k, model, baseUrl: env("AI_BASE_URL") ?? env("ANTHROPIC_BASE_URL") }) : null;
  }
  if (p === "openai-compatible") { const b = env("AI_BASE_URL"); return b ? new OpenAICompatibleProvider({ apiKey: env("AI_API_KEY"), model, baseUrl: b }) : null; }
  return null;
}

/** Whether the "smart AI" mode can work on this deployment (a model is configured or injected by the Netlify AI Gateway). */
export const aiAvailable = () => getModel() !== null;

export const modelLimits = () => ({ timeoutMs: Math.min(Number(env("AI_TIMEOUT_MS") ?? 8000), 20_000), maxOutputTokens: Math.min(Number(env("AI_MAX_OUTPUT_TOKENS") ?? 400), 800) });

/** Integer micro-CAD from configured per-million-token prices (no hardcoded pricing). */
export function estimateCostMicroCad(tokensIn: number, tokensOut: number): number {
  const pin = Number(env("AI_COST_PER_MTOK_IN_CAD") ?? 0), pout = Number(env("AI_COST_PER_MTOK_OUT_CAD") ?? 0);
  return Math.round(tokensIn * pin + tokensOut * pout); // (tokens / 1e6) * price * 1e6 micro
}
