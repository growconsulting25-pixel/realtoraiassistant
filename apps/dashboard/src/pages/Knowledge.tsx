import { useState } from "react";
import { Plus } from "lucide-react";
import { api } from "../api";
import { L } from "../i18n";
import { Empty, ErrorBox, Field, fmtDate, Loading, Modal, PageHeader, Toast, useAsync } from "../ui";
import type { Role } from "../main";

type Art = { paired_key: string; locale: "fr" | "en"; topic: string; question: string; answer: string; status: string; regulated: boolean; review_due_at: string | null; reviewed_at: string | null };
const TOPICS: Record<string, [string, string]> = { broker: ["Le courtier", "The broker"], services: ["Services", "Services"], territory: ["Territoire", "Territory"], process: ["Façon de travailler", "How we work"], general: ["Général", "General"] };
const pair = (rows: Art[]) => { const m = new Map<string, { fr?: Art; en?: Art }>(); for (const r of rows) { const x = m.get(r.paired_key) ?? {}; x[r.locale] = r; m.set(r.paired_key, x); } return [...m.entries()]; };

export function Knowledge({ role }: { role: Role }) {
  const { data, error, loading, reload } = useAsync(() => api<{ global: Art[]; custom: Art[] }>("/dashboard/knowledge"), []);
  const [edit, setEdit] = useState<{ key: string | null; topic: string; fr: { question: string; answer: string }; en: { question: string; answer: string } } | null>(null);
  const [tab, setTab] = useState<"custom" | "global">("custom");
  const [toast, setToast] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  if (loading && !data) return <Loading />;
  const canEdit = role !== "viewer";
  const save = async () => {
    if (!edit) return; setErr(null);
    try {
      const body = { topic: edit.topic, fr: edit.fr, en: edit.en };
      if (edit.key) await api(`/dashboard/knowledge/${edit.key}`, { method: "PUT", body }); else await api("/dashboard/knowledge", { body });
      setEdit(null); setToast(L("Enregistré en brouillon. Publiez-le pour que l’assistant l’utilise.", "Saved as draft. Publish it so the assistant uses it.")); reload();
    } catch (e) { setErr((e as Error).message); }
  };
  const setStatus = async (key: string, status: string) => { try { await api(`/dashboard/knowledge/${key}/status`, { body: { status } }); reload(); } catch (e) { setToast((e as Error).message); } };
  return (
    <>
      <PageHeader title={L("Réponses (FAQ)", "Answers (FAQ)")} subtitle={L("L’assistant répond seulement à partir de réponses publiées. Les sujets réglementés (financement, fiscalité, contrats…) sont gérés et révisés par Utilmo.", "The assistant only answers from published answers. Regulated topics (financing, tax, contracts…) are managed and reviewed by Utilmo.")}
        actions={canEdit ? <button className="btn-primary" onClick={() => setEdit({ key: null, topic: "broker", fr: { question: "", answer: "" }, en: { question: "", answer: "" } })}><Plus size={16} /> {L("Ajouter une réponse", "Add an answer")}</button> : undefined} />
      <ErrorBox error={error} />
      <div className="mb-3 flex gap-2">
        <button className={tab === "custom" ? "btn-primary" : "btn-secondary"} onClick={() => setTab("custom")}>{L("Mes réponses", "My answers")} ({pair(data?.custom ?? []).length})</button>
        <button className={tab === "global" ? "btn-primary" : "btn-secondary"} onClick={() => setTab("global")}>{L("Réponses Utilmo", "Utilmo answers")} ({pair(data?.global ?? []).length})</button>
      </div>
      <div className="card divide-y divide-slate-100">
        {pair((tab === "custom" ? data?.custom : data?.global) ?? []).map(([key, p]) => {
          const a = (L("fr", "en") === "fr" ? p.fr : p.en) ?? p.fr ?? p.en!;
          return (
            <div key={key} className="flex flex-wrap items-start justify-between gap-3 p-4">
              <div className="min-w-0 flex-1">
                <div className="mb-1 flex flex-wrap gap-1.5 text-xs">
                  <span className="badge bg-slate-100 text-slate-600">{TOPICS[a.topic] ? L(TOPICS[a.topic][0], TOPICS[a.topic][1]) : a.topic}</span>
                  <span className={`badge ${a.status === "published" ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>{a.status === "published" ? L("Publiée", "Published") : a.status === "draft" ? L("Brouillon", "Draft") : a.status === "pending_review" ? L("En révision", "In review") : a.status}</span>
                  {a.regulated && <span className="badge bg-brand/10 text-brand">{L("Réglementé — révisé par Utilmo", "Regulated — reviewed by Utilmo")}</span>}
                  {a.review_due_at && <span className="text-slate-500">{L("Révision avant le", "Review due")} {fmtDate(a.review_due_at)}</span>}
                </div>
                <div className="font-semibold">{a.question}</div><p className="mt-1 text-sm text-slate-600">{a.answer}</p>
              </div>
              {tab === "custom" && canEdit && (
                <div className="flex gap-2">
                  <button className="btn-secondary" onClick={() => setEdit({ key, topic: a.topic, fr: { question: p.fr?.question ?? "", answer: p.fr?.answer ?? "" }, en: { question: p.en?.question ?? "", answer: p.en?.answer ?? "" } })}>{L("Modifier", "Edit")}</button>
                  {(role === "admin" || role === "owner") && (a.status === "published" ? <button className="btn-secondary" onClick={() => setStatus(key, "draft")}>{L("Dépublier", "Unpublish")}</button> : <button className="btn-primary" onClick={() => setStatus(key, "published")}>{L("Publier", "Publish")}</button>)}
                </div>
              )}
            </div>
          );
        })}
        {!pair((tab === "custom" ? data?.custom : data?.global) ?? []).length && <Empty>{tab === "custom" ? L("Ajoutez des réponses sur vous, vos services et votre territoire.", "Add answers about you, your services and your territory.") : L("Aucune réponse publiée par Utilmo.", "No answers published by Utilmo.")}</Empty>}
      </div>
      {edit && (
        <Modal title={edit.key ? L("Modifier la réponse", "Edit answer") : L("Nouvelle réponse", "New answer")} onClose={() => setEdit(null)} wide>
          <ErrorBox error={err} />
          <div className="space-y-4">
            <Field label={L("Sujet", "Topic")} hint={L("Les sujets réglementés ne peuvent pas être ajoutés ici.", "Regulated topics cannot be added here.")}>
              <select className="input" value={edit.topic} onChange={(e) => setEdit({ ...edit, topic: e.target.value })}>{Object.keys(TOPICS).map((k) => <option key={k} value={k}>{L(TOPICS[k][0], TOPICS[k][1])}</option>)}</select>
            </Field>
            <div className="grid gap-4 md:grid-cols-2">
              {(["fr", "en"] as const).map((l) => (
                <div key={l} className="space-y-3">
                  <div className="text-sm font-semibold">{l === "fr" ? "Français" : "English"}</div>
                  <Field label="Question"><input className="input" value={edit[l].question} maxLength={300} onChange={(e) => setEdit({ ...edit, [l]: { ...edit[l], question: e.target.value } })} /></Field>
                  <Field label={L("Réponse", "Answer")}><textarea className="input min-h-32" value={edit[l].answer} maxLength={1200} onChange={(e) => setEdit({ ...edit, [l]: { ...edit[l], answer: e.target.value } })} /></Field>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2"><button className="btn-secondary" onClick={() => setEdit(null)}>{L("Annuler", "Cancel")}</button><button className="btn-primary" onClick={save}>{L("Enregistrer", "Save")}</button></div>
          </div>
        </Modal>
      )}
      <Toast msg={toast} onDone={() => setToast(null)} />
    </>
  );
}
