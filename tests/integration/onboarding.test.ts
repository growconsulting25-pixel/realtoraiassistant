import { beforeAll, describe, expect, it } from "vitest";
import { setup } from "../helpers/harness";
import { route } from "../../src/server/router";
import { service } from "../../src/server/db";
import { hashPassword } from "../../src/server/crypto";
import { isPrivateAddress, setSiteFetcher, siteHasSnippet } from "../../src/server/site-check";

beforeAll(async () => { await setup(); });
const PW = "Correct-Horse-9-Battery";
const q = async (sql: string, p: unknown[] = []) => (await service().query<any>(sql, p)).rows;
const B = "http://localhost:8888";
let n = 0;

async function session(email: string, password = PW) {
  const r = await route(new Request(`${B}/api/auth/login`, { method: "POST", body: JSON.stringify({ email, password }) }), { ip: `10.20.0.${++n}` });
  return r.status === 200 ? r.headers.get("set-cookie")!.split(";")[0] : null;
}
const call = (cookie: string, method: string, path: string, body?: unknown, tenant?: string) => route(new Request(`${B}/api${path}`, {
  method, body: body === undefined ? undefined : JSON.stringify(body), headers: { cookie, "x-requested-with": "realtor-dashboard", ...(tenant ? { "x-tenant-id": tenant } : {}) } }), { ip: "10.21.0.1" });
const token = (url: string) => url.split("#/invite/")[1];
const open = (t: string, method = "GET", body?: unknown) => route(new Request(`${B}/api/auth/invite/${t}`, { method, body: body ? JSON.stringify(body) : undefined }), { ip: `10.22.0.${++n}` });

async function superAdmin() {
  const email = `sa${Date.now()}@example.test`;
  await q(`INSERT INTO users (email, password_hash, is_super_admin) VALUES ($1,$2,true)`, [email, await hashPassword(PW)]);
  return (await session(email))!;
}

describe("1. invitation links (no password typed by staff)", () => {
  it("creating a broker returns a single-use link; the broker picks their password and lands in their own account", async () => {
    const sa = await superAdmin();
    const r = await (await call(sa, "POST", "/admin/tenants", { name: "Courtier Invité", slug: `invite-${Date.now()}`, owner: { email: "nouveau.courtier@example.test" } })).json();
    expect(r.inviteUrl).toMatch(/\/app\/#\/invite\/[A-Za-z0-9_-]{20,}$/);
    const t = token(r.inviteUrl);
    expect(await session("nouveau.courtier@example.test")).toBeNull(); // no usable password before accepting
    expect(await (await open(t)).json()).toMatchObject({ purpose: "invite", email: "nouveau.courtier@example.test", tenantName: "Courtier Invité", needsNewPassword: true });
    expect((await open(t, "POST", { password: "short" })).status).toBe(400);
    const ok = await open(t, "POST", { password: PW, name: "Nouveau" });
    expect(ok.status).toBe(200);
    const cookie = ok.headers.get("set-cookie")!.split(";")[0];
    const me = await (await call(cookie, "GET", "/me")).json();
    expect(me.tenants).toEqual([expect.objectContaining({ id: r.tenantId, role: "owner" })]);
    expect((await open(t, "POST", { password: PW })).status).toBe(404); // single use
    expect(JSON.stringify(await q(`SELECT * FROM invitations`))).not.toContain(t); // only a hash is stored
  });

  it("expired links are refused; a new link replaces the old one", async () => {
    const sa = await superAdmin();
    const r = await (await call(sa, "POST", "/admin/tenants", { name: "Courtier Exp", slug: `exp-${Date.now()}`, owner: { email: "exp@example.test" } })).json();
    const again = await (await call(sa, "POST", `/admin/tenants/${r.tenantId}/invite`, { email: "exp@example.test" })).json();
    expect((await open(token(r.inviteUrl))).status).toBe(404);
    await q(`UPDATE invitations SET expires_at = now() - interval '1 minute' WHERE email = 'exp@example.test' AND used_at IS NULL`);
    expect((await open(token(again.url))).status).toBe(410);
  });
});

describe("2. password reset link", () => {
  it("staff generates a 24h link; the old password stops working", async () => {
    const sa = await superAdmin();
    await q(`INSERT INTO users (email, password_hash) VALUES ('forgot@example.test', $1)`, [await hashPassword(PW)]);
    const link = await (await call(sa, "POST", "/admin/reset-link", { email: "forgot@example.test" })).json();
    expect(new Date(link.expiresAt).getTime() - Date.now()).toBeLessThanOrEqual(24 * 3600_000 + 5000);
    expect((await open(token(link.url), "POST", { password: "New-Password-2027x" })).status).toBe(200);
    expect(await session("forgot@example.test")).toBeNull();
    expect(await session("forgot@example.test", "New-Password-2027x")).not.toBeNull();
    expect((await call(sa, "POST", "/admin/reset-link", { email: "nobody@example.test" })).status).toBe(404);
  });
});

describe("4. team members", () => {
  it("owner invites an assistant (agent); roles are bounded; the last owner cannot be removed", async () => {
    const sa = await superAdmin();
    const r = await (await call(sa, "POST", "/admin/tenants", { name: "Équipe", slug: `team-${Date.now()}`, owner: { email: "owner.team@example.test" } })).json();
    const owner = (await open(token(r.inviteUrl), "POST", { password: PW })).headers.get("set-cookie")!.split(";")[0];
    const inv = await (await call(owner, "POST", "/dashboard/team", { email: "adjointe@example.test", role: "agent" }, r.tenantId)).json();
    const agentCookie = (await open(token(inv.url), "POST", { password: PW })).headers.get("set-cookie")!.split(";")[0];
    const team = await (await call(owner, "GET", "/dashboard/team", undefined, r.tenantId)).json();
    expect(team.members.map((m: any) => [m.email, m.role]).sort()).toEqual([["adjointe@example.test", "agent"], ["owner.team@example.test", "owner"]]);
    expect((await call(agentCookie, "GET", "/dashboard/team", undefined, r.tenantId)).status).toBe(403); // agents don't manage the team
    const ownerId = team.members.find((m: any) => m.role === "owner").user_id;
    expect((await call(owner, "DELETE", `/dashboard/team/${ownerId}`, undefined, r.tenantId)).status).toBe(400);
    const agentId = team.members.find((m: any) => m.role === "agent").user_id;
    expect((await call(owner, "PATCH", `/dashboard/team/${agentId}`, { role: "admin" }, r.tenantId)).status).toBe(200);
    // an admin cannot promote anyone to owner
    const adminCookie = agentCookie;
    expect((await call(adminCookie, "POST", "/dashboard/team", { email: "x@example.test", role: "owner" }, r.tenantId)).status).toBe(403);
    expect((await call(owner, "DELETE", `/dashboard/team/${agentId}`, undefined, r.tenantId)).status).toBe(200);
  });

  it("an existing user joining another account confirms with their current password", async () => {
    const sa = await superAdmin();
    await q(`INSERT INTO users (email, password_hash) VALUES ('deux.comptes@example.test', $1)`, [await hashPassword(PW)]);
    const r = await (await call(sa, "POST", "/admin/tenants", { name: "Deuxième", slug: `second-${Date.now()}`, owner: { email: "deux.comptes@example.test" } })).json();
    const t = token(r.inviteUrl);
    expect(await (await open(t)).json()).toMatchObject({ needsNewPassword: false });
    expect((await open(t, "POST", { password: "Wrong-Password-99" })).status).toBe(401);
    expect((await open(t, "POST", { password: PW })).status).toBe(200);
  });
});

describe("3. simpler domain verification", () => {
  it("verified once the snippet is on the site; redirects elsewhere and private addresses are refused; staff can approve", async () => {
    const sa = await superAdmin();
    const r = await (await call(sa, "POST", "/admin/tenants", { name: "Domaine", slug: `dom-${Date.now()}`, owner: { email: "dom@example.test" } })).json();
    const owner = (await open(token(r.inviteUrl), "POST", { password: PW })).headers.get("set-cookie")!.split(";")[0];
    await call(owner, "POST", "/dashboard/domains", { hostname: "courtier-test.ca" }, r.tenantId);
    const [d] = (await (await call(owner, "GET", "/dashboard/domains", undefined, r.tenantId)).json()).items;
    setSiteFetcher(async () => ({ status: 200, location: null, body: "<html>no snippet</html>" }));
    expect(await (await call(owner, "POST", `/dashboard/domains/${d.id}/check-install`, undefined, r.tenantId)).json()).toEqual({ verified: false, reason: "snippet_not_found" });
    setSiteFetcher(async (url) => url.startsWith("https://courtier-test.ca/") ? { status: 301, location: "https://evil.example/", body: "" } : { status: 404, location: null, body: "" });
    expect((await (await call(owner, "POST", `/dashboard/domains/${d.id}/check-install`, undefined, r.tenantId)).json()).verified).toBe(false);
    setSiteFetcher(async () => ({ status: 200, location: null, body: `<script src="https://x/widget.js" data-assistant="${r.publicId}" async></script>` }));
    expect((await (await call(owner, "POST", `/dashboard/domains/${d.id}/check-install`, undefined, r.tenantId)).json()).verified).toBe(true);
    setSiteFetcher(null);
    // manual approval is staff-only
    await call(owner, "POST", "/dashboard/domains", { hostname: "autre-site.ca" }, r.tenantId);
    const other = (await (await call(owner, "GET", "/dashboard/domains", undefined, r.tenantId)).json()).items.find((x: any) => x.hostname === "autre-site.ca");
    expect((await call(owner, "POST", `/dashboard/domains/${other.id}/approve`, undefined, r.tenantId)).status).toBe(403);
    await call(sa, "POST", "/admin/support-access", { tenantId: r.tenantId, reason: "Aide installation du domaine", minutes: 15 });
    expect((await call(sa, "POST", `/dashboard/domains/${other.id}/approve`, undefined, r.tenantId)).status).toBe(200);
  });

  it("refuses private, loopback and metadata addresses", async () => {
    for (const ip of ["127.0.0.1", "10.0.0.5", "192.168.1.1", "172.20.0.1", "169.254.169.254", "100.64.0.1", "::1", "fd00::1", "::ffff:127.0.0.1"]) expect(isPrivateAddress(ip)).toBe(true);
    for (const ip of ["8.8.8.8", "142.250.80.46", "2606:4700::1111"]) expect(isPrivateAddress(ip)).toBe(false);
    expect(await siteHasSnippet("localhost", "ra_x")).toMatchObject({ found: false });
  });
});

describe("managed service: create and set up a realtor entirely from the platform", () => {
  it("creates the account with its profile, no realtor login needed; staff configure it directly", async () => {
    const sa = await superAdmin();
    const r = await (await call(sa, "POST", "/admin/tenants", { name: "Géré par Utilmo", slug: `managed-${Date.now()}`,
      broker: { name: "Sophie Lavoie", agency: "Agence Ex", publicEmail: "sophie@example.test", publicPhone: "450 555-0147", areas: ["Laval", "Mascouche"] } })).json();
    expect(r.inviteUrl).toBeUndefined();
    expect(await q(`SELECT 1 FROM memberships WHERE tenant_id=$1`, [r.tenantId])).toHaveLength(0);
    const prof = await (await call(sa, "GET", "/dashboard/profile", undefined, r.tenantId)).json();
    expect(prof).toMatchObject({ name: "Sophie Lavoie", agency: "Agence Ex", areas: ["Laval", "Mascouche"] });
    expect((await call(sa, "PUT", "/dashboard/integration", { provider: "utilmo", secret: "https://app.utilmo.com/webhook/ndP0mVbBTestTok3n" }, r.tenantId)).status).toBe(200);
    expect((await call(sa, "PATCH", "/dashboard/assistant", { status: "active", theme: { primaryColor: "#123456" } }, r.tenantId)).status).toBe(200);
  });
});
