import React, { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BarChart3, BookOpen, Code2, LogOut, Menu, MessagesSquare, Palette, Plug, ScrollText, Settings, Shield, UserRound, IdCard, Users } from "lucide-react";
import "./index.css";
import { api, getTenant, setTenant } from "./api";
import { getLang, L, setLang } from "./i18n";
import { Login } from "./pages/Login";
import { Overview } from "./pages/Overview";
import { Leads } from "./pages/Leads";
import { Conversations } from "./pages/Conversations";
import { Knowledge } from "./pages/Knowledge";
import { Appearance } from "./pages/Appearance";
import { BrokerProfile } from "./pages/BrokerProfile";
import { Integration } from "./pages/Integration";
import { Install } from "./pages/Install";
import { Account } from "./pages/Account";
import { Audit } from "./pages/Audit";
import { Platform } from "./pages/Platform";
import { AcceptInvite } from "./pages/AcceptInvite";
import { Team } from "./pages/Team";

export type Role = "owner" | "admin" | "agent" | "viewer";
export interface Me {
  user: { id: string; email: string; name: string | null; isSuperAdmin: boolean; uiLanguage: string };
  tenants: { id: string; name: string; is_demo: boolean; role: Role }[];
  /** Utilmo staff: every realtor account they manage (managed service). */
  managedTenants: { id: string; name: string; is_demo: boolean; role: Role; status?: string }[];
}
const RANK: Record<Role, number> = { viewer: 1, agent: 2, admin: 3, owner: 4 };

function useHash() {
  const [h, setH] = useState(() => location.hash.slice(2) || "overview");
  useEffect(() => { const f = () => setH(location.hash.slice(2) || "overview"); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);
  return h;
}

function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const [tenant, setT] = useState<string | null>(getTenant());
  const [mobileNav, setMobileNav] = useState(false);
  const hash = useHash();
  const [page, ...rest] = hash.split("?")[0].split("/");

  const loadMe = () => api<Me>("/me").then((m) => {
    if (m.user.uiLanguage && m.user.uiLanguage !== getLang() && !localStorage.getItem("ra-lang")) { setLang(m.user.uiLanguage as "fr" | "en"); return; }
    const all = [...m.tenants, ...(m.managedTenants ?? [])];
    const cur = all.find((t) => t.id === getTenant()) ?? all[0];
    if (cur) { setTenant(cur.id); setT(cur.id); }
    setMe(m);
  }).catch(() => setMe(null));
  useEffect(() => { loadMe(); const f = () => setMe(null); window.addEventListener("ra-unauth", f); return () => window.removeEventListener("ra-unauth", f); }, []);

  if (page === "invite" && rest[0]) return <AcceptInvite token={rest[0]} onDone={(tid) => { if (tid) setTenant(tid); location.hash = "#/overview"; location.reload(); }} />;
  if (me === undefined) return <div className="p-10 text-sm text-slate-500">{L("Chargement…", "Loading…")}</div>;
  if (me === null) return <Login onLoggedIn={loadMe} />;
  const all = [...me.tenants, ...(me.managedTenants ?? [])];
  const current = all.find((t) => t.id === tenant);
  const role: Role = current?.role ?? "viewer";
  const staff = me.user.isSuperAdmin;

  const NAV = [
    { id: "overview", label: L("Tableau de bord", "Dashboard"), icon: BarChart3, min: "viewer" },
    { id: "leads", label: "Leads", icon: UserRound, min: "viewer" },
    { id: "conversations", label: "Conversations", icon: MessagesSquare, min: "viewer" },
    { id: "knowledge", label: L("Réponses (FAQ)", "Answers (FAQ)"), icon: BookOpen, min: "viewer" },
    { id: "profile", label: L("Profil du courtier", "Broker profile"), icon: IdCard, min: "viewer" },
    { id: "appearance", label: L("Apparence", "Appearance"), icon: Palette, min: "viewer" },
    { id: "install", label: L("Installation", "Installation"), icon: Code2, min: "viewer" },
    { id: "integration", label: "Utilmo CRM", icon: Plug, min: "viewer" },
    { id: "account", label: L("Compte et forfait", "Account & plan"), icon: Settings, min: "viewer" },
    { id: "team", label: L("Équipe", "Team"), icon: Users, min: "admin" },
    { id: "audit", label: L("Journal d'audit", "Audit log"), icon: ScrollText, min: "admin" },
  ] as const;
  const nav = current ? NAV.filter((n) => RANK[role] >= RANK[n.min as Role]) : [];
  const pages: Record<string, React.ReactElement> = {
    overview: <Overview role={role} />, leads: <Leads id={rest[0]} role={role} />, conversations: <Conversations id={rest[0]} role={role} />,
    knowledge: <Knowledge role={role} />, profile: <BrokerProfile role={role} />, appearance: <Appearance role={role} />, install: <Install role={role} staff={staff} />, team: <Team role={role} />,
    integration: <Integration role={role} />, account: <Account role={role} />, audit: <Audit />, platform: <Platform />,
  };
  const logout = async () => { await api("/auth/logout", { method: "POST" }).catch(() => {}); setMe(null); };
  const shown = page === "platform" && me.user.isSuperAdmin ? pages.platform : current ? pages[page] ?? pages.overview : me.user.isSuperAdmin ? pages.platform : <div className="text-sm text-slate-500">{L("Aucun compte courtier associé.", "No broker account linked.")}</div>;
  return (
    <div className="flex min-h-screen">
      <aside className={`${mobileNav ? "fixed inset-0 z-40 flex" : "hidden"} w-64 flex-col border-r border-slate-200 bg-white md:static md:flex`}>
        <div className="flex items-center gap-2 px-5 py-5"><img src="/brand/utilmo-logo_2024.png" alt="Utilmo" className="h-7" /><span className="rounded bg-brand-accent/10 px-1.5 py-0.5 text-[11px] font-bold text-brand-accent">{L("IMMOBILIER", "REAL ESTATE")}</span></div>
        {(all.length > 1 || staff) && <TenantPicker all={all} tenant={tenant} />}
        {staff && current && <div className="mx-4 mb-3 rounded-lg bg-brand/10 p-2 text-xs text-brand"><b>{L("Vous gérez :", "You are managing:")}</b> {current.name}<br /><span className="text-slate-500">{L("Chaque modification est inscrite au journal d’audit.", "Every change is written to the audit log.")}</span></div>}
        <nav className="flex-1 space-y-0.5 px-3" aria-label={L("Navigation principale", "Main navigation")}>
          {nav.map((n) => (
            <a key={n.id} href={`#/${n.id}`} onClick={() => setMobileNav(false)} aria-current={page === n.id ? "page" : undefined}
              className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${page === n.id ? "bg-brand/10 text-brand" : "text-slate-600 hover:bg-slate-100"}`}>
              <n.icon size={17} />{n.label}
            </a>
          ))}
          {me.user.isSuperAdmin && (
            <a href="#/platform" onClick={() => setMobileNav(false)} aria-current={page === "platform" ? "page" : undefined}
              className={`mt-4 flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium ${page === "platform" ? "bg-brand/10 text-brand" : "text-slate-600 hover:bg-slate-100"}`}><Shield size={17} />{L("Plateforme (Utilmo)", "Platform (Utilmo)")}</a>
          )}
        </nav>
        <div className="border-t border-slate-200 p-4 text-xs text-slate-500">
          <div className="mb-2 flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-brand/10 font-semibold text-brand">{(me.user.name || me.user.email).slice(0, 1).toUpperCase()}</span>
            <span className="min-w-0"><span className="block truncate font-semibold text-slate-700">{me.user.name || me.user.email}</span>{me.user.name && <span className="block truncate">{me.user.email}</span>}</span>
          </div>
          {current && <div>{current.name} · {role}</div>}
          <div className="mt-2 flex items-center gap-3">
            <button className="inline-flex items-center gap-1.5 text-slate-600 hover:text-brand" onClick={logout}><LogOut size={14} /> {L("Déconnexion", "Log out")}</button>
            <button className="font-semibold text-slate-600 hover:text-brand" onClick={() => { const l = getLang() === "fr" ? "en" : "fr"; api("/me", { method: "PATCH", body: { ui_language: l } }).finally(() => setLang(l)); }}>{getLang() === "fr" ? "English" : "Français"}</button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1">
        <div className="flex items-center gap-3 border-b border-slate-200 bg-white px-4 py-3 md:hidden">
          <button aria-label="Menu" onClick={() => setMobileNav(!mobileNav)}><Menu /></button><img src="/brand/utilmo-logo_2024.png" alt="Utilmo" className="h-6" />
        </div>
        <div className="mx-auto max-w-7xl p-4 sm:p-8" key={(tenant ?? "") + hash}>{shown}</div>
      </main>
    </div>
  );
}

/** Realtor switcher with search (Utilmo staff may manage many accounts). */
function TenantPicker({ all, tenant }: { all: { id: string; name: string; is_demo: boolean }[]; tenant: string | null }) {
  const [q, setQ] = useState("");
  const f = q.trim().toLowerCase();
  const list = f ? all.filter((t) => t.name.toLowerCase().includes(f)) : all;
  const go = (id: string) => { setTenant(id); location.hash = "#/overview"; location.reload(); };
  return (
    <div className="space-y-1.5 px-4 pb-3">
      <label className="label" htmlFor="tenant">{L("Courtier", "Broker")}</label>
      {all.length > 8 && <input className="input py-1.5" placeholder={L("Rechercher un courtier…", "Search a broker…")} value={q} onChange={(e) => setQ(e.target.value)} aria-label={L("Rechercher un courtier", "Search a broker")} />}
      <select id="tenant" className="input" value={list.some((t) => t.id === tenant) ? tenant ?? "" : ""} onChange={(e) => e.target.value && go(e.target.value)}>
        {!list.some((t) => t.id === tenant) && <option value="">{L(`${list.length} résultat(s)…`, `${list.length} result(s)…`)}</option>}
        {list.map((t) => <option key={t.id} value={t.id}>{t.name}{t.is_demo ? " (démo)" : ""}</option>)}
      </select>
    </div>
  );
}

document.documentElement.lang = getLang();
createRoot(document.getElementById("root")!).render(<StrictMode><App /></StrictMode>);
