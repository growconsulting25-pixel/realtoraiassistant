import { useState } from "react";
import { CheckCircle2, Circle } from "lucide-react";
import { api } from "../api";
import { intentLabel, L } from "../i18n";
import { ErrorBox, fmtNum, Loading, PageHeader, useAsync } from "../ui";
import type { Role } from "../main";

function Stat({ label, value, sub, href }: { label: string; value: string | number; sub?: string; href: string }) {
  return (
    <a href={href} className="card group block p-4 transition hover:-translate-y-0.5 hover:border-brand/40 hover:shadow-md focus-visible:ring-2 focus-visible:ring-brand-accent">
      <div className="flex items-start justify-between gap-2"><div className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</div><span className="text-slate-300 transition group-hover:text-brand" aria-hidden="true">→</span></div>
      <div className="mt-1 text-2xl font-semibold text-slate-900">{value}</div>{sub && <div className="text-xs text-slate-500">{sub}</div>}
    </a>
  );
}

const STEPS: Record<string, [string, string, string]> = {
  profile: ["Compléter le profil du courtier (nom, agence, politique de confidentialité)", "Complete the broker profile (name, agency, privacy policy)", "#/profile"],
  domain: ["Ajouter et vérifier le domaine du site", "Add and verify the website domain", "#/install"],
  crm: ["Connecter Utilmo CRM et tester la connexion", "Connect Utilmo CRM and test the connection", "#/integration"],
  branding: ["Personnaliser l’apparence (couleurs, logo, message d’accueil)", "Customize the look (colours, logo, welcome message)", "#/appearance"],
  test: ["Faire une conversation de test", "Run a test conversation", "#/appearance"],
  activate: ["Activer l’assistant", "Activate the assistant", "#/install"],
};

export function Overview({ role: _role }: { role: Role }) {
  const [days, setDays] = useState(30);
  const from = new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
  const { data, error, loading } = useAsync(() => api(`/dashboard/metrics?from=${from}`), [days]);
  const ob = useAsync(() => api<{ steps: { id: string; done: boolean }[]; complete: boolean }>("/dashboard/onboarding"), []);
  if (loading && !data) return <Loading />;
  const t = data?.totals ?? {};
  // One bar per day of the period, including days without activity.
  const byDay = new Map<string, { conversations: number; leads: number }>((data?.daily ?? []).map((d: { day: string; conversations: number; leads: number }) => [String(d.day).slice(0, 10), d]));
  const daily = Array.from({ length: days }, (_, i) => { const day = new Date(Date.now() - (days - 1 - i) * 86400_000).toISOString().slice(0, 10); return { day, conversations: 0, leads: 0, ...byDay.get(day) }; });
  const maxD = Math.max(1, ...daily.map((d) => d.conversations));
  const byIntent: { intent: string; n: number }[] = data?.by_intent ?? [];
  const maxI = Math.max(1, ...byIntent.map((r) => r.n));
  const cad = (n: number) => `${n.toLocaleString(L("fr-CA", "en-CA"), { minimumFractionDigits: 2, maximumFractionDigits: 2 })} $`;
  return (
    <>
      <PageHeader title={L("Tableau de bord", "Dashboard")} subtitle={L("Conversations réelles uniquement — les conversations de test sont exclues.", "Real conversations only — test conversations are excluded.")}
        actions={<select className="input w-auto" value={days} onChange={(e) => setDays(+e.target.value)} aria-label={L("Période", "Period")}>{[7, 30, 90, 365].map((d) => <option key={d} value={d}>{L(`${d} derniers jours`, `Last ${d} days`)}</option>)}</select>} />
      <ErrorBox error={error} />
      {ob.data && !ob.data.complete && (
        <div className="card mb-4 p-5">
          <h2 className="mb-3 text-sm font-semibold">{L("Mise en route", "Getting started")}</h2>
          <ol className="grid gap-2 md:grid-cols-2">
            {ob.data.steps.map((s) => (
              <li key={s.id}><a href={STEPS[s.id]?.[2] ?? "#"} className="flex items-start gap-2 rounded-lg p-2 text-sm hover:bg-slate-50">
                {s.done ? <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-emerald-600" /> : <Circle size={18} className="mt-0.5 shrink-0 text-slate-300" />}
                <span className={s.done ? "text-slate-400 line-through" : ""}>{STEPS[s.id] ? L(STEPS[s.id][0], STEPS[s.id][1]) : s.id}</span></a></li>
            ))}
          </ol>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <Stat href="#/conversations" label="Conversations" value={fmtNum(t.conversations)} />
        <Stat href="#/leads" label={L("Leads captés", "Leads captured")} value={fmtNum(t.leads)} sub={L(`Conversion ${t.conversion_rate ?? 0} %`, `Conversion ${t.conversion_rate ?? 0}%`)} />
        <Stat href="#/leads?status=qualified" label={L("Leads qualifiés", "Qualified leads")} value={fmtNum(t.qualified)} sub={`${t.qualified_rate ?? 0} %`} />
        <Stat href="#/leads" label={L("Prioritaires", "Priority")} value={fmtNum(t.priority)} />
        <Stat href="#/leads?sync=failed" label={L("Erreurs CRM", "CRM errors")} value={fmtNum(t.sync_errors)} sub={L(`Livraison CRM ${t.crm_delivery_rate ?? 0} %`, `CRM delivery ${t.crm_delivery_rate ?? 0}%`)} />
        <Stat href="#/account" label={L("Coût IA estimé", "Estimated AI cost")} value={cad(Number(t.est_model_cost_cad ?? 0))} sub={`${fmtNum(t.tokens)} ${L("jetons", "tokens")}`} />
      </div>
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="card p-5 lg:col-span-2">
          <h2 className="mb-3 text-sm font-semibold">{L("Activité quotidienne", "Daily activity")}</h2>
          <div className="flex h-32 items-end gap-[2px]" role="img" aria-label={L("Conversations et leads par jour", "Conversations and leads per day")}>
            {daily.map((d) => (
              <div key={d.day} className="relative h-full flex-1" title={`${String(d.day).slice(0, 10)}: ${d.conversations} conversations, ${d.leads} leads`}><div className="absolute bottom-0 w-full">
                <div className="w-full rounded-t bg-brand/25" style={{ height: `${(d.conversations / maxD) * 120}px` }} />
                <div className="absolute bottom-0 w-full rounded-t bg-brand-accent" style={{ height: `${(d.leads / maxD) * 120}px` }} />
              </div></div>))}
          </div>
          <div className="mt-2 flex gap-4 text-xs text-slate-500"><span><span className="mr-1 inline-block h-2 w-2 rounded bg-brand/25" />Conversations</span><span><span className="mr-1 inline-block h-2 w-2 rounded bg-brand-accent" />Leads</span></div>
        </div>
        <div className="card p-5">
          <h2 className="mb-3 text-sm font-semibold">{L("Projets des leads", "Lead projects")}</h2>
          {byIntent.length ? <ul className="space-y-1">{byIntent.map((r) => (
            <li key={r.intent} className="text-sm"><a href={`#/leads?intent=${r.intent}`} className="-mx-2 block rounded-lg px-2 py-1 hover:bg-slate-50"><div className="flex justify-between gap-3"><span>{intentLabel(r.intent)}</span><span className="font-semibold tabular-nums">{r.n}</span></div>
              <div className="mt-1 h-1.5 rounded bg-slate-100"><div className="h-1.5 rounded bg-brand" style={{ width: `${(r.n / maxI) * 100}%` }} /></div></a></li>))}</ul>
            : <p className="text-sm text-slate-500">{L("Aucun lead pour la période.", "No leads for this period.")}</p>}
        </div>
      </div>
    </>
  );
}
