export type Intent = string;
export type UiAction =
  | { type: "intent_buttons"; options: { intent: Intent; label: string }[] }
  | { type: "skip_button"; label: string }
  | { type: "consent_form"; noticeVersion: string; privacyUrl: string | null; inquiryLabel: string; marketingLabel: string; declineLabel: string; submitLabel: string }
  | { type: "contact_alternative"; email: string | null; phone: string | null }
  | { type: "choices"; field: string; options: { value: string | number; label: string }[]; other?: { label: string; placeholder: string; submitLabel: string; suggestions?: string[] } }
  | { type: "address_picker"; field: "sell_location" | "listing_ref"; placeholder: string; unitLabel: string; source: string; typeHint: string }
  | { type: "budget_slider"; field: "budget"; min: number; max: number; step: number; initial: number; confirmLabel: string; maxLabel: string };
export interface Turn { reply: string; ui: UiAction[]; language?: "fr" | "en"; lead?: { captured: boolean; syncStatus: string | null }; paused?: boolean }
export interface Bootstrap {
  publicId: string; available: boolean; locale: "fr" | "en"; isDemo: boolean; noticeVersion: string;
  theme: { assistantName: string; primaryColor: string; accentColor: string; textColor: string; backgroundColor: string; logoUrl: string; avatarUrl: string; radius: number };
  broker: { name: string; agency: string; privacyUrl: string | null; publicEmail: string | null; publicPhone: string | null };
}
export class ApiError extends Error { constructor(public status: number, public code: string) { super(code); } }

export const cid = () => (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2) + Date.now().toString(36)).replace(/[^A-Za-z0-9_-]/g, "").slice(0, 40);

async function call<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const r = await fetch(path, { ...init, headers: { "content-type": "application/json", ...(init.token ? { authorization: `Bearer ${init.token}` } : {}) } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, (j as { error?: string }).error ?? "error");
  return j as T;
}
export const api = {
  bootstrap: (id: string) => call<Bootstrap>(`/api/widget/${id}/bootstrap`),
  session: (id: string, body: { hostOrigin: string; path: string; language: "fr" | "en"; test: boolean }) =>
    call<Turn & { token: string; conversationId: string }>(`/api/widget/${id}/session`, { method: "POST", body: JSON.stringify(body) }),
  message: (conv: string, token: string, body: { clientMessageId: string; text?: string; action?: Record<string, unknown> }) =>
    call<Turn>(`/api/chat/${conv}/messages`, { method: "POST", token, body: JSON.stringify(body) }),
  consent: (conv: string, token: string, body: { clientMessageId: string; inquiry: boolean; marketing: boolean }) =>
    call<Turn>(`/api/chat/${conv}/consent`, { method: "POST", token, body: JSON.stringify(body) }),
  address: (conv: string, token: string, q: string) => call<{ suggestions: { text: string; key: string }[] }>(`/api/chat/${conv}/address?q=${encodeURIComponent(q)}`, { token }),
  status: (conv: string, token: string) => call<{ lead: { captured: boolean; syncStatus: string | null }; alternative: { email: string | null; phone: string | null } | null }>(`/api/chat/${conv}/status`, { token }),
};
