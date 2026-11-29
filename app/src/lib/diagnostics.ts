// A live check of the website reader: real Dutch company sites, the real Claude call, and a plain report of what happened at each step.
// It only ever reads companies from this list, so it cannot be used to fetch an address someone chooses.
import type { Llm } from "./llm";
import { researchCompany } from "./agent/agent";
import type { PdfGetter } from "./agent/reader";
import type { TraceEvent } from "./agent/types";
import { buildProfile, type Fields } from "./profiler";
import { classify, type Getter, type Site } from "./site";
import { httpGet } from "./ssrf";

import { costUsd } from "./agent/cost";
import { type Company, DUTCH, MAX_COMPANIES, type Mode, maxFor, PRICE } from "./dutch";
export { DUTCH, MAX_COMPANIES, maxFor, PRICE, type Company, type Mode };
export { costUsd };
const flat = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/noord/g, "north").replace(/zuid/g, "south").replace(/[^a-z]/g, "");
export const sameRegion = (got: string, want: string) => { const a = flat(got), b = flat(want); return !!a && !!b && (a === b || a.includes(b) || b.includes(a)); };

type Info = { value: string; confidence: "stated" | "inferred" | "unknown" };
export interface Row {
  id: string; name: string; url: string; ok: boolean; stage: "fetch" | "read" | "done"; mode?: Mode; outcome?: string; error?: string; code?: string; hint?: string;
  pages?: number; chars?: number; fetchMs?: number; readMs?: number; unreadable?: boolean; why?: string; confidence?: string; stated?: number; calls?: number; unknown?: string[]; trace?: TraceEvent[];
  country?: Info; region?: Info; size?: Info; sectors?: Info; tokens?: { in: number; out: number }; costUsd?: number; countryRight?: boolean; regionRight?: boolean;
}
export interface Deps { fetchSite: (url: string) => Promise<Site>; llm: Llm; get?: Getter; getPdf?: PdfGetter; }
const withTimeout = <T,>(p: Promise<T>, ms: number): Promise<T> => new Promise((res, rej) => { const t = setTimeout(() => rej(new Error("timeout: the check took too long")), ms); p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); }); });
const defaultGet: Getter = (u) => httpGet(u);
export const defaultPdf: PdfGetter = async (u) => { const r = await httpGet(u, { pdf: true, maxBytes: 3_000_000, timeoutMs: 12_000 }); if (!r.bytes) throw new Error("unsupported content type: not a PDF"); return { bytes: r.bytes, finalUrl: r.finalUrl }; };
const fill = (row: Row, r: { fields: Fields; profile: { country?: string; region?: string; size?: string; sectors?: string[]; confidence?: string } }, c: Company) => {
  const f = r.fields; row.stage = "done"; row.ok = true; row.confidence = r.profile.confidence; row.stated = Object.values(f).filter((x) => x.confidence === "stated").length;
  row.country = { value: r.profile.country ?? "", confidence: f.country.confidence }; row.region = { value: r.profile.region || "", confidence: f.region.confidence }; row.size = { value: r.profile.size ?? "unknown", confidence: f.size.confidence }; row.sectors = { value: (r.profile.sectors ?? []).join("; "), confidence: f.sectors.confidence };
  row.countryRight = r.profile.country === "NL" && f.country.confidence !== "unknown"; row.regionRight = sameRegion(r.profile.region ?? "", c.region);
};
/** Runs one company in the chosen mode: "fetch" only reads the site (free), "oneshot" is the old reader (one Claude call), "agent" is the research agent. */
export async function checkOne(c: Company, d: Deps, mode: Mode = "oneshot", ms = 28_000): Promise<Row> {
  const row: Row = { id: c.id, name: c.name, url: c.url, ok: false, stage: "fetch", mode }; const t0 = Date.now();
  try {
    if (mode === "agent") {
      const r = await withTimeout(researchCompany(c.url, { get: d.get ?? defaultGet, getPdf: d.getPdf ?? defaultPdf, llm: d.llm }, { budget: { maxMs: ms - 2000 } }), ms); row.fetchMs = 0; row.readMs = r.ms; row.pages = r.pages.length; row.chars = undefined; row.tokens = { in: r.usage.in, out: r.usage.out }; row.calls = r.usage.calls; row.costUsd = r.costUsd; row.trace = r.trace; row.unknown = r.unknown.map((u) => u.field); row.hint = r.hint || undefined;
      row.outcome = r.ok ? r.stage : r.code ?? r.stage; if (r.ok) fill(row, r, c); else { row.stage = ["fetch", "robots", "thin_text", "resolve"].includes(r.stage) ? "fetch" : "read"; row.code = r.code ?? r.stage; row.error = r.hint || r.stage; row.unreadable = r.code === "unreadable"; } return row;
    }
    const site = await withTimeout(d.fetchSite(c.url), ms); row.fetchMs = Date.now() - t0; row.pages = site.pages.length; row.chars = site.text.length;
    if (mode === "fetch") { row.stage = "done"; row.ok = true; row.outcome = "ok"; return row; }
    row.stage = "read"; const t1 = Date.now(); const r = await withTimeout(buildProfile(site, d.llm), Math.max(1000, ms - row.fetchMs)); row.readMs = Date.now() - t1; row.tokens = r.usage; row.costUsd = costUsd(r.usage);
    if (r.unreadable) { row.unreadable = true; row.why = r.why; row.error = `Claude's reply could not be used (${r.why === "cut_off" ? "it was cut off" : "it was not in the expected format"}).`; row.code = "unreadable"; row.outcome = "unreadable"; return row; }
    fill(row, r, c); row.outcome = "ok";
  } catch (e) { const se = classify(e); row.error = se.message; row.code = se.code; row.outcome = se.code; }
  return row;
}
/** Runs the chosen companies a few at a time, so a rate limit is not hit and the page does not wait for the slowest first. */
export async function checkCompanies(ids: string[], d: Deps, concurrency = 3, ms = 28_000, mode: Mode = "oneshot"): Promise<Row[]> {
  const chosen = ids.map((i) => DUTCH.find((c) => c.id === i)).filter((c): c is Company => !!c).slice(0, maxFor(mode)); const out: Row[] = new Array(chosen.length); let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, chosen.length) }, async () => { while (next < chosen.length) { const i = next++; out[i] = await checkOne(chosen[i], d, mode, ms); } }));
  return out;
}
