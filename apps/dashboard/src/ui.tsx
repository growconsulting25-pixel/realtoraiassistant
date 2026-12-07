import { useCallback, useEffect, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { L, locale } from "./i18n";

export function useAsync<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const reload = useCallback(() => {
    setLoading(true);
    fn().then((d) => { setData(d); setError(null); }).catch((e) => setError(e.message ?? String(e))).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { reload(); }, [reload]);
  return { data, error, loading, reload, setData };
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div><h1 className="text-2xl font-semibold text-slate-900">{title}</h1>{subtitle && <p className="mt-1 text-sm text-slate-500">{subtitle}</p>}</div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}
export function Loading() { return <div className="p-8 text-sm text-slate-500">{L("Chargement…", "Loading…")}</div>; }
export function ErrorBox({ error }: { error: string | null }) { return error ? <div role="alert" className="mb-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div> : null; }
export function Empty({ children }: { children: ReactNode }) { return <div className="p-10 text-center text-sm text-slate-500">{children}</div>; }

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-slate-900/40 p-4 sm:p-10" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} className={`card w-full ${wide ? "max-w-5xl" : "max-w-2xl"}`}>
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3"><h2 className="text-lg font-semibold">{title}</h2><button className="rounded p-1 hover:bg-slate-100" aria-label={L("Fermer", "Close")} onClick={onClose}><X size={18} /></button></div>
        <div className="p-5">{children}</div>
      </div>
    </div>
  );
}

const SYNC: Record<string, string> = { synced: "bg-emerald-100 text-emerald-800", pending: "bg-amber-100 text-amber-800", syncing: "bg-amber-100 text-amber-800", failed: "bg-red-100 text-red-700", manual_review: "bg-orange-100 text-orange-800", not_eligible: "bg-slate-100 text-slate-500" };
const SYNC_L: Record<string, [string, string]> = { synced: ["Transmis au CRM", "Sent to CRM"], pending: ["En attente", "Pending"], syncing: ["Envoi…", "Sending…"], failed: ["Échec", "Failed"], manual_review: ["À vérifier", "Needs review"], not_eligible: ["Non transmis", "Not sent"] };
export const SyncBadge = ({ s }: { s: string | null }) => { const k = s ?? "not_eligible"; const l = SYNC_L[k]; return <span className={`badge ${SYNC[k] ?? SYNC.not_eligible}`}>{l ? L(l[0], l[1]) : k}</span>; };
const QUAL: Record<string, [string, string, string]> = { qualified: ["Qualifié", "Qualified", "bg-emerald-100 text-emerald-800"], partial: ["Partiel", "Partial", "bg-amber-100 text-amber-800"], contact_only: ["Contact seulement", "Contact only", "bg-slate-100 text-slate-600"] };
export const QualBadge = ({ s }: { s: string }) => { const q = QUAL[s]; return <span className={`badge ${q?.[2] ?? "bg-slate-100 text-slate-600"}`}>{q ? L(q[0], q[1]) : s}</span>; };
export const PriorityBadge = () => <span className="badge bg-brand-accent/15 text-brand-accent">{L("Prioritaire", "Priority")}</span>;
export const fmtDate = (d?: string | null) => (d ? new Date(d).toLocaleString(locale(), { dateStyle: "medium", timeStyle: "short" }) : "—");
export const fmtNum = (n?: number | null) => (n ?? 0).toLocaleString(locale());

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="block"><span className="label">{label}</span>{children}{hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}</label>;
}
export function Toast({ msg, onDone }: { msg: string | null; onDone: () => void }) {
  useEffect(() => { if (msg) { const t = setTimeout(onDone, 3000); return () => clearTimeout(t); } }, [msg, onDone]);
  return msg ? <div role="status" className="fixed bottom-5 right-5 z-50 rounded-lg bg-slate-900 px-4 py-2.5 text-sm text-white shadow-lg">{msg}</div> : null;
}

/** Resize an image client-side and return a compact data URL (no file storage service needed). */
export async function resizeImage(file: File, max = 256): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const scale = Math.min(1, max / Math.max(img.width, img.height));
    const c = document.createElement("canvas");
    c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const webp = c.toDataURL("image/webp", 0.86);
    return webp.startsWith("data:image/webp") ? webp : c.toDataURL("image/png");
  } finally { URL.revokeObjectURL(url); }
}
export function ImagePicker({ value, onChange, disabled, round, label }: { value: string; onChange: (v: string) => void; disabled?: boolean; round?: boolean; label: string }) {
  const [err, setErr] = useState<string | null>(null);
  return (
    <div className="flex items-center gap-3">
      <div className={`flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden border border-slate-200 bg-white ${round ? "rounded-full" : "rounded-lg"}`}>
        {value ? <img src={value} alt="" className="h-full w-full object-contain" /> : <span className="text-xs text-slate-400">—</span>}
      </div>
      <div className="space-y-1">
        <label className={`btn-secondary cursor-pointer ${disabled ? "pointer-events-none opacity-50" : ""}`}>
          {label}
          <input type="file" accept="image/png,image/jpeg,image/webp" className="sr-only" disabled={disabled}
            onChange={async (e) => { const f = e.target.files?.[0]; if (!f) return; if (f.size > 8_000_000) { setErr("Max 8 Mo"); return; } setErr(null); onChange(await resizeImage(f)); e.target.value = ""; }} />
        </label>
        {value && !disabled && <button type="button" className="block text-xs text-slate-500 hover:text-red-600" onClick={() => onChange("")}>{L("Retirer", "Remove")}</button>}
        {err && <div className="text-xs text-red-600">{err}</div>}
      </div>
    </div>
  );
}
