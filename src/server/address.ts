/**
 * Address lookup against the Government of Québec address repository (Adresses Québec, CC-BY 4.0), so a seller's
 * or visit address is a real civic address. Public ArcGIS GeocodeServer: `suggest` while typing, then
 * `findAddressCandidates` with the chosen suggestion's magicKey to confirm it server-side before it is stored.
 * Verified against the live service: capabilities "Geocode,ReverseGeocode,Suggest"; candidate fields include
 * Loc_name, Num, Odonyme, City, ZIP, Latitude, Longitude.
 */
import { env } from "./env";
import { log } from "./log";

export interface AddressSuggestion { text: string; key: string }
export interface VerifiedAddress { label: string; postalCode: string | null; city: string | null; lat: number | null; lon: number | null; source: "adresses-quebec" }
export interface AddressProvider {
  suggest(q: string): Promise<AddressSuggestion[]>;
  verify(text: string, key: string): Promise<VerifiedAddress | null>;
}

const DEFAULT_URL = "https://servicescarto.mrnf.gouv.qc.ca/pes/rest/services/Territoire/Adresse_Geocodage/GeocodeServer";

async function getJson(url: string, timeoutMs = 4000): Promise<any> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctl.signal, headers: { accept: "application/json" } });
    if (!r.ok) throw new Error(`http_${r.status}`);
    return await r.json();
  } finally { clearTimeout(t); }
}

export class QuebecAddressProvider implements AddressProvider {
  constructor(private base = env("ADDRESS_GEOCODER_URL") ?? DEFAULT_URL) {}
  async suggest(q: string): Promise<AddressSuggestion[]> {
    const u = new URL(this.base + "/suggest");
    u.search = new URLSearchParams({ text: q, maxSuggestions: "8", f: "json" }).toString();
    try {
      const d = await getJson(u.toString());
      // Civic addresses only (a number first); street-only results are not precise enough for a property.
      return (d.suggestions ?? []).filter((s: any) => typeof s.text === "string" && /^\d/.test(s.text) && typeof s.magicKey === "string")
        .slice(0, 6).map((s: any) => ({ text: s.text.slice(0, 200), key: s.magicKey.slice(0, 400) }));
    } catch (e) { log("warn", "address.suggest_failed", { err: (e as Error).message }); return []; }
  }
  async verify(text: string, key: string): Promise<VerifiedAddress | null> {
    const u = new URL(this.base + "/findAddressCandidates");
    u.search = new URLSearchParams({ SingleLine: text, magicKey: key, outFields: "Loc_name,Num,City,ZIP,Latitude,Longitude", maxLocations: "1", f: "json" }).toString();
    try {
      const c = (await getJson(u.toString())).candidates?.[0];
      const a = c?.attributes ?? {};
      if (!c || c.score < 100 || !String(a.Loc_name ?? "").startsWith("RQA_Adresse") || !a.Num) return null;
      const num = (v: unknown) => (v === undefined || v === null || v === "" || isNaN(Number(v)) ? null : Number(v));
      return { label: String(c.address).slice(0, 200), postalCode: a.ZIP || null, city: a.City || null, lat: num(a.Latitude), lon: num(a.Longitude), source: "adresses-quebec" };
    } catch (e) { log("warn", "address.verify_failed", { err: (e as Error).message }); return null; }
  }
}

let provider: AddressProvider | null = null;
export function setAddressProvider(p: AddressProvider | null) { provider = p; }
export function getAddressProvider(): AddressProvider | null {
  if (provider) return provider;
  return env("ADDRESS_PROVIDER") === "none" ? null : (provider = new QuebecAddressProvider());
}
