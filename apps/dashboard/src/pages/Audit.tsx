import { api } from "../api";
import { L } from "../i18n";
import { Empty, ErrorBox, fmtDate, Loading, PageHeader, useAsync } from "../ui";

export function Audit() {
  const { data, error, loading } = useAsync(() => api("/dashboard/audit"), []);
  if (loading && !data) return <Loading />;
  return (
    <>
      <PageHeader title={L("Journal d'audit", "Audit log")} subtitle={L("Actions sensibles : exportations, suppressions, accès support, changements de configuration.", "Sensitive actions: exports, deletions, support access, configuration changes.")} />
      <ErrorBox error={error} />
      <div className="card overflow-x-auto">
        <table className="min-w-full divide-y divide-slate-100">
          <thead className="bg-slate-50"><tr><th className="th">Date</th><th className="th">Action</th><th className="th">{L("Ressource", "Resource")}</th><th className="th">{L("Détails", "Details")}</th></tr></thead>
          <tbody className="divide-y divide-slate-100">{(data?.items ?? []).map((r: any, i: number) => (
            <tr key={i}><td className="td whitespace-nowrap text-slate-500">{fmtDate(r.created_at)}</td><td className="td font-mono text-xs">{r.action}</td><td className="td text-xs">{r.resource_type} {r.resource_id ?? ""}</td><td className="td max-w-md truncate font-mono text-xs text-slate-500">{JSON.stringify(r.redacted_metadata ?? {})}</td></tr>))}</tbody>
        </table>
        {!data?.items?.length && <Empty>{L("Aucune entrée.", "No entries.")}</Empty>}
      </div>
    </>
  );
}
