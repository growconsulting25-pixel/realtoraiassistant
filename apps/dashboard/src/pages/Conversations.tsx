import { useState } from "react";
import { api } from "../api";
import { fieldLabel, intentLabel, L, valueLabel } from "../i18n";
import { Empty, ErrorBox, fmtDate, Loading, Modal, PageHeader, useAsync } from "../ui";
import type { Role } from "../main";

export function Conversations({ id, role: _role }: { id?: string; role: Role }) {
  const [tests, setTests] = useState(false);
  const [page, setPage] = useState(0);
  const { data, error, loading } = useAsync(() => api(`/dashboard/conversations?page=${page}${tests ? "&tests=1" : ""}`), [page, tests]);
  return (
    <>
      <PageHeader title="Conversations" subtitle={L("Historique des échanges avec les visiteurs.", "History of visitor conversations.")}
        actions={<label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={tests} onChange={(e) => { setPage(0); setTests(e.target.checked); }} /> {L("Conversations de test", "Test conversations")}</label>} />
      <ErrorBox error={error} />
      {loading && !data ? <Loading /> : (
        <div className="card overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-100">
            <thead className="bg-slate-50"><tr><th className="th">{L("Début", "Started")}</th><th className="th">{L("Projet", "Project")}</th><th className="th">{L("Étape", "Stage")}</th><th className="th">Messages</th><th className="th">Lead</th><th className="th">Page</th></tr></thead>
            <tbody className="divide-y divide-slate-100">
              {(data?.items ?? []).map((c: any) => (
                <tr key={c.id} className="cursor-pointer hover:bg-slate-50" onClick={() => (location.hash = `#/conversations/${c.id}`)}>
                  <td className="td whitespace-nowrap"><a href={`#/conversations/${c.id}`} className="hover:text-brand">{fmtDate(c.started_at)}</a></td>
                  <td className="td">{(Array.isArray(c.intent_json) ? c.intent_json : []).map(intentLabel).join(", ") || "—"}</td>
                  <td className="td text-slate-600">{c.state}</td>
                  <td className="td tabular-nums">{c.visitor_messages}</td>
                  <td className="td">{c.lead_id ? <a className="font-semibold text-brand" href={`#/leads/${c.lead_id}`} onClick={(e) => e.stopPropagation()}>{c.lead_name}</a> : "—"}</td>
                  <td className="td max-w-xs truncate text-slate-500">{c.source_path ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data?.items?.length && <Empty>{L("Aucune conversation.", "No conversations.")}</Empty>}
          <div className="flex justify-between border-t border-slate-100 p-3"><button className="btn-secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>←</button><button className="btn-secondary" disabled={!data?.hasMore} onClick={() => setPage(page + 1)}>→</button></div>
        </div>
      )}
      {id && <ConversationDetail id={id} />}
    </>
  );
}

/** "[ui:answer:first_time=yes]" → "Premier achat : oui" ; "[ui:select_intent:buyer]" → "Achat". */
function readable(content: string): string {
  const m = content.match(/^\[ui:([a-z_]+)(?::([a-z_]+)(?:=(.*))?)?\]$/);
  if (!m) return content;
  const [, kind, a, b] = m;
  if (kind === "select_intent" && a) return `▸ ${intentLabel(a)}`;
  if (kind === "skip") return `▸ ${L("Passer", "Skip")}`;
  if (kind === "set_language" && a) return `▸ ${a.toUpperCase()}`;
  if (kind === "answer" && a) return `▸ ${fieldLabel(a)} : ${valueLabel(a, b ?? "")}`;
  return content;
}

function ConversationDetail({ id }: { id: string }) {
  const { data, error } = useAsync(() => api(`/dashboard/conversations/${id}`), [id]);
  const fields = Object.entries((data?.conversation?.fields ?? {}) as Record<string, { value: unknown; status: string; provenance: string }>);
  return (
    <Modal title="Conversation" onClose={() => (location.hash = "#/conversations")} wide>
      <ErrorBox error={error} />
      {data && (
        <div className="grid gap-5 md:grid-cols-3">
          <div className="space-y-2 md:col-span-2">
            {data.messages.map((m: any, i: number) => (
              <div key={i} className={`flex ${m.role === "visitor" ? "justify-end" : ""}`}>
                <div className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3.5 py-2 text-sm ${m.role === "visitor" ? "rounded-br-md bg-brand text-white" : "rounded-bl-md bg-slate-100"}`}>
                  {m.role === "visitor" ? readable(m.content) : m.content}
                  <div className={`mt-1 text-[11px] ${m.role === "visitor" ? "text-white/70" : "text-slate-400"}`}>{fmtDate(m.created_at)}{m.model_metadata?.source && m.role !== "visitor" ? ` · ${m.model_metadata.source === "model" ? L("IA", "AI") : L("règles", "rules")}` : ""}{m.model_metadata?.fallback ? ` · ${L("repli", "fallback")}` : ""}</div>
                </div>
              </div>
            ))}
          </div>
          <aside className="space-y-3 text-sm">
            <h3 className="label">{L("Informations recueillies", "Collected details")}</h3>
            {fields.length ? <dl className="space-y-1.5">{fields.map(([k, v]) => (
              <div key={k}><dt className="text-xs text-slate-500">{fieldLabel(k)}</dt><dd>{v.status === "skipped" ? <i className="text-slate-400">{L("passé", "skipped")}</i> : valueLabel(k, v.value)}{(v as { verified?: string }).verified && <span className="badge ml-1 bg-emerald-100 text-emerald-800">✓ {L("vérifiée", "verified")}</span>}</dd></div>))}</dl>
              : <p className="text-slate-500">—</p>}
            <div className="text-xs text-slate-500">{data.conversation.is_test ? L("Conversation de test", "Test conversation") : ""}</div>
          </aside>
        </div>
      )}
    </Modal>
  );
}
