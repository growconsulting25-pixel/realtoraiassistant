import { useState } from "react";
import { api } from "../api";
import { L } from "../i18n";
import { ErrorBox, Field, fmtDate, fmtNum, Loading, PageHeader, Toast, useAsync } from "../ui";
import type { Role } from "../main";

export function Account({ role }: { role: Role }) {
  const { data, error, loading, reload } = useAsync(() => api("/dashboard/account"), []);
  const [toast, setToast] = useState<string | null>(null);
  if (loading && !data) return <Loading />;
  const u = data?.usage ?? {}, s = data?.subscription ?? {}, t = data?.tenant ?? {};
  const pct = u.allowance ? Math.min(100, Math.round((u.used / u.allowance) * 100)) : 0;
  const patch = async (body: Record<string, unknown>) => { try { await api("/dashboard/account", { method: "PATCH", body }); setToast(L("Enregistré.", "Saved.")); reload(); } catch (e) { setToast((e as Error).message); } };
  return (
    <>
      <PageHeader title={L("Compte et forfait", "Account & plan")} />
      <ErrorBox error={error} />
      <div className="grid gap-5 lg:grid-cols-2">
        <div className="card space-y-3 p-5">
          <h2 className="text-sm font-semibold">{L("Forfait", "Plan")}</h2>
          <dl className="grid grid-cols-2 gap-y-1.5 text-sm">
            <dt className="text-slate-500">{L("Forfait", "Plan")}</dt><dd>{s.plan}</dd>
            <dt className="text-slate-500">{L("Statut", "Status")}</dt><dd>{s.status}</dd>
            <dt className="text-slate-500">{L("Fin de période", "Period end")}</dt><dd>{fmtDate(s.period_end)}</dd>
          </dl>
          <div>
            <div className="mb-1 flex justify-between text-sm"><span>{L("Conversations ce mois-ci", "Conversations this month")}</span><span className="font-semibold tabular-nums">{fmtNum(u.used)} / {fmtNum(u.allowance)}</span></div>
            <div className="h-2 rounded bg-slate-100"><div className={`h-2 rounded ${pct >= 90 ? "bg-red-500" : "bg-brand"}`} style={{ width: `${pct}%` }} /></div>
            {u.exhausted && <p className="mt-2 text-sm text-amber-700">{s.over_quota_mode === "pause" ? L("Forfait atteint : les nouvelles conversations sont en pause.", "Allowance reached: new conversations are paused.") : L("Forfait atteint : l’assistant continue en mode questions guidées (sans IA).", "Allowance reached: the assistant continues in guided mode (no AI).")}</p>}
          </div>
          <p className="text-xs text-slate-500">{L("Pour changer de forfait, contactez votre conseiller Utilmo.", "To change plans, contact your Utilmo advisor.")}</p>
        </div>
        <div className="card space-y-4 p-5">
          <h2 className="text-sm font-semibold">{L("Données et langue", "Data and language")}</h2>
          <Field label={L("Conservation des conversations", "Conversation retention")} hint={L("Les conversations plus anciennes sont supprimées automatiquement. Les contacts déjà transmis restent dans votre CRM.", "Older conversations are deleted automatically. Contacts already sent stay in your CRM.")}>
            <select className="input" disabled={role !== "owner"} value={t.retention_days} onChange={(e) => patch({ retention_days: +e.target.value })}>
              {[30, 90, 180, 365, 730].map((d) => <option key={d} value={d}>{d} {L("jours", "days")}</option>)}
            </select>
          </Field>
          <Field label={L("Langue par défaut de l’assistant", "Assistant default language")}>
            <select className="input" disabled={role !== "owner"} value={t.locale} onChange={(e) => patch({ locale: e.target.value })}><option value="fr">Français</option><option value="en">English</option></select>
          </Field>
        </div>
      </div>
      <Toast msg={toast} onDone={() => setToast(null)} />
    </>
  );
}
