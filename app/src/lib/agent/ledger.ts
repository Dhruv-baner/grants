// The fact ledger: what pages say about a company, each fact with the words that say it. Nothing enters it unless it passes the checks here,
// and the profile is built from the ledger by plain rules, so the model never gets to write the profile itself.
import { canonRegions } from "../matcher";
import { sizeBand } from "../notes/numbers";
import { type FieldInfo, type Fields, tldCountry } from "../profiler";
import { SECTORS } from "../ui";
import { SETTLE } from "./failure";
import type { Fact, FactField, LedgerEntry, Unknown } from "./types";

const squash = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
/** A quote counts only if it is long enough to mean something and really appears in the text. */
export const quoteOk = (quote: string, text: string) => { const q = squash(quote); return q.length >= 8 && squash(text).includes(q); };
const NUM = String.raw`(\d{1,3}(?:[.,]\d{3})+|\d+)`;
const UNIT = String.raw`(?:fte|employees|staff|people|colleagues|workers|medewerkers|werknemers|collega'?s|mensen|personen|mitarbeiter(?:innen)?|besch\u00e4ftigte)`;
/** The headcount a quote states, or null. A size is only ever taken from a number in the quote, never from the model's word. */
export function headcount(quote: string): number | null {
  const m = new RegExp(String.raw`${NUM}\s*\+?\s*${UNIT}\b`, "i").exec(quote); if (!m) return null; const raw = m[1];
  const n = /^\d{1,3}([.,]\d{3})+$/.test(raw) ? Number(raw.replace(/[.,]/g, "")) : Number(raw); return Number.isFinite(n) && n > 0 && n < 2_000_000 ? Math.round(n) : null;
}
const COUNTRIES = ["NL", "DE", "EU", "OTHER"];
const SAYS: Record<string, RegExp> = { NL: /\b(netherlands|nederland|dutch|holland)\b/i, DE: /\b(germany|deutschland|german)\b/i, EU: /\b(europe|european)\b/i };
export type Checked = { ok: true; fact: Fact } | { ok: false; reason: string };
/** Checks one fact the model reported from a page against the page's own text. */
export function checkFact(raw: { field?: unknown; value?: unknown; quote?: unknown }, pageText: string, url: string): Checked {
  const field = String(raw.field ?? "") as FactField; let value = String(raw.value ?? "").replace(/\s+/g, " ").trim(); const quote = String(raw.quote ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  if (!["name", "country", "region", "size", "sectors", "activities", "signals"].includes(field)) return { ok: false, reason: "unknown field" }; if (!value) return { ok: false, reason: "empty value" };
  if (!quote) return { ok: false, reason: "no quote" }; if (!quoteOk(quote, pageText)) return { ok: false, reason: "the quote is not on the page" };
  let confidence: Fact["confidence"] = "stated";
  if (field === "size") { const n = headcount(quote); if (n === null) return { ok: false, reason: "no headcount in the quote" }; value = sizeBand(n); }
  else if (field === "region") { const r = [...canonRegions(value)][0]; if (!r) return { ok: false, reason: "not a known province or state" }; value = r; confidence = canonRegions(quote).has(r) ? "stated" : "inferred"; }
  else if (field === "country") { value = value.toUpperCase(); if (!COUNTRIES.includes(value)) return { ok: false, reason: "not NL, DE, EU or OTHER" }; confidence = (SAYS[value]?.test(quote) || (value === "NL" && /\b\d{4}\s?[A-Z]{2}\b/.test(quote))) ? "stated" : "inferred"; }
  else if (field === "sectors") { if (!SECTORS.includes(value)) return { ok: false, reason: "not a sector on the list" }; }
  else if (field === "name") value = value.slice(0, 80); else if (field === "activities") value = value.slice(0, 300); else value = value.slice(0, 80);
  return { ok: true, fact: { field, value, quote, url, confidence } };
}
/** The ledger, from every fact checked so far. Stated beats inferred, then more pages agreeing, then the page read first. Differing stated values are kept as conflicts. */
export function mergeFacts(facts: Fact[], order: string[]): LedgerEntry[] {
  const rank = (u: string) => { const i = order.indexOf(u); return i < 0 ? 99 : i; }; const out: LedgerEntry[] = [];
  const firstPerUrl = (fs: Fact[]) => { const seen = new Set<string>(); return fs.filter((f) => (seen.has(f.url) ? false : (seen.add(f.url), true))).slice(0, 3).map((f) => ({ url: f.url, quote: f.quote })); };
  for (const field of ["name", "country", "region", "size"] as const) {
    const fs = facts.filter((f) => f.field === field); if (!fs.length) continue; const groups = new Map<string, Fact[]>(); for (const f of fs) groups.set(f.value, [...(groups.get(f.value) ?? []), f]);
    const scored = [...groups.entries()].map(([value, g]) => ({ value, g: [...g].sort((a, b) => rank(a.url) - rank(b.url)), stated: g.some((f) => f.confidence === "stated"), n: new Set(g.map((f) => f.url)).size, first: Math.min(...g.map((f) => rank(f.url))) }))
      .sort((a, b) => Number(b.stated) - Number(a.stated) || b.n - a.n || a.first - b.first); const best = scored[0];
    out.push({ field, value: best.value, confidence: best.stated ? "stated" : "inferred", sources: firstPerUrl(best.g), conflicts: scored.slice(1).filter((s) => s.stated).map((s) => ({ value: s.value, url: s.g[0].url })) });
  }
  const votes = new Map<string, Fact[]>(); for (const f of facts.filter((x) => x.field === "sectors")) votes.set(f.value, [...(votes.get(f.value) ?? []), f]);
  const top = [...votes.entries()].map(([v, g]) => ({ v, g, n: new Set(g.map((f) => f.url)).size, first: Math.min(...g.map((f) => rank(f.url))) })).sort((a, b) => b.n - a.n || a.first - b.first).slice(0, 3);
  if (top.length) out.push({ field: "sectors", value: top.map((t) => t.v).join("; "), confidence: "stated", sources: top.map((t) => ({ url: t.g[0].url, quote: t.g[0].quote })), conflicts: [] });
  const acts = facts.filter((f) => f.field === "activities").sort((a, b) => rank(a.url) - rank(b.url)); if (acts.length) out.push({ field: "activities", value: acts[0].value, confidence: "stated", sources: [{ url: acts[0].url, quote: acts[0].quote }], conflicts: [] });
  const sig: Fact[] = []; for (const f of facts.filter((x) => x.field === "signals").sort((a, b) => rank(a.url) - rank(b.url))) if (!sig.some((s) => squash(s.value) === squash(f.value))) sig.push(f);
  if (sig.length) out.push({ field: "signals", value: sig.slice(0, 8).map((s) => s.value).join("; "), confidence: "stated", sources: sig.slice(0, 8).map((s) => ({ url: s.url, quote: s.quote })), conflicts: [] });
  return out;
}
/** What the run still needs before it can stop early. Region is a bonus; these four are the minimum for a useful screening. */
export const REQUIRED: FactField[] = ["country", "sectors", "activities", "size"];
export const gapsOf = (ledger: LedgerEntry[], required: FactField[] = REQUIRED): FactField[] => required.filter((f) => !ledger.some((e) => e.field === f));
export const unknownOf = (ledger: LedgerEntry[]): Unknown[] => (["country", "region", "size", "sectors", "activities"] as FactField[]).filter((f) => !ledger.some((e) => e.field === f)).map((field) => ({ field, settle: SETTLE[field] }));
/** The profile, from the ledger, by plain rules. A country nothing states is taken from the site's own domain if that says so, and otherwise left unknown. */
export function toProfile(ledger: LedgerEntry[], url: string) {
  const get = (f: FactField) => ledger.find((e) => e.field === f); const info = (f: FactField): FieldInfo => { const e = get(f); return e ? { confidence: e.confidence === "unknown" ? "unknown" : e.confidence, evidence: e.sources[0]?.quote } : { confidence: "unknown" }; };
  const tld = tldCountry(url); const c = get("country"); const country = (c?.value as "NL" | "DE" | "EU" | "OTHER" | undefined) ?? tld ?? "OTHER";
  const fields: Fields = { country: c ? info("country") : tld ? { confidence: "inferred" } : { confidence: "unknown" }, region: info("region"), size: info("size"), sectors: info("sectors"), activities: info("activities") };
  const stated = Object.values(fields).filter((f) => f.confidence === "stated").length; let host = url.replace(/^document:/, ""); try { host = new URL(url).hostname.replace(/^www\./, "") || host; } catch { /* keep */ }
  const activities = get("activities")?.value ?? ""; const confidence = stated >= 4 ? "high" : stated >= 2 ? "medium" : "low";
  const profile = { name: get("name")?.value ?? host, country, region: get("region")?.value ?? "", size: (get("size")?.value ?? "unknown") as "micro" | "small" | "medium" | "large" | "unknown", sectors: get("sectors")?.value.split("; ") ?? [], activities, description: activities, signals: get("signals")?.value.split("; ") ?? [], confidence, website: url };
  return { profile, fields };
}
