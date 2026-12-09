/** Structured, redacted logging: e-mails, phone numbers and secrets never reach logs (test S05). */
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const PHONE = /(?<![\w-])\+?\d[\d\s().-]{7,}\d(?![\w-])/g; // not inside identifiers (UUIDs, tokens)
const SECRETISH = /\b(sk|pk|key|tok|mock)[_-][A-Za-z0-9_-]{6,}\b/gi;

export function redact(s: string): string {
  return s.replace(EMAIL, "[email]").replace(PHONE, "[phone]").replace(SECRETISH, "[secret]");
}

export function log(level: "info" | "warn" | "error", event: string, data: Record<string, unknown> = {}) {
  // The timestamp is added after redaction: an ISO date would otherwise look like a phone number.
  const line = `{"at":"${new Date().toISOString()}",` + redact(JSON.stringify({ level, event, ...data })).slice(1);
  (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(line);
}
