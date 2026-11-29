// Turns what the person typed into a website to read: an address is used as it is; a company name is looked up with a web search and the best match is chosen by plain rules.
import { parseJson } from "../jsonish";
import type { Llm } from "../llm";
export class ResolveError extends Error { code = "resolve" as const; }
export const looksLikeAddress = (s: string) => { const t = s.trim(); return !!t && !/\s/.test(t) && (/^[a-z][a-z0-9+.-]*:\/\//i.test(t) || /^[\w-]+(\.[\w-]+)+(:\d+)?(\/\S*)?$/i.test(t)); };
const NOT_A_HOMEPAGE = new Set(["linkedin.com", "facebook.com", "instagram.com", "twitter.com", "x.com", "youtube.com", "wikipedia.org", "wikidata.org", "bloomberg.com", "reuters.com", "crunchbase.com", "opencorporates.com", "kvk.nl", "openkvk.nl", "oozo.nl", "drimble.nl", "glassdoor.com", "glassdoor.nl", "indeed.com", "zoominfo.com", "dnb.com", "graydon.nl", "infobel.com", "yelp.com", "tripadvisor.com", "marktplaats.nl", "amazon.com", "google.com", "bing.com", "nu.nl", "nos.nl", "fd.nl", "telegraaf.nl", "volkskrant.nl", "rvo.nl", "overheid.nl"]);
const flat = (s: string) => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const registrable = (host: string) => host.replace(/^www\./, "").split(".").slice(-2).join(".");
/** The best homepage among search results for a company name, or null. */
export function pickHomepage(name: string, results: { url: string; title?: string }[]): { url: string; score: number }[] {
  const tokens = flat(name).split(" ").filter((t) => t.length >= 3); const scored: { url: string; score: number }[] = [];
  for (const r of results) { try { const u = new URL(r.url); if (!/^https?:$/.test(u.protocol) || NOT_A_HOMEPAGE.has(registrable(u.hostname))) continue; const host = flat(u.hostname.replace(/^www\./, "")).replace(/ /g, ""); const hits = tokens.filter((t) => host.includes(t)).length; if (!hits) continue;
    const score = hits * 10 + (u.hostname.endsWith(".nl") ? 3 : u.hostname.endsWith(".com") ? 2 : 0) + (flat(r.title ?? "").includes(flat(name)) ? 3 : 0) - (u.pathname.split("/").filter(Boolean).length > 1 ? 2 : 0); scored.push({ url: `${u.protocol}//${u.host}/`, score }); } catch { /* bad url */ } }
  const best = new Map<string, number>(); for (const s of scored) best.set(s.url, Math.max(best.get(s.url) ?? -99, s.score)); return [...best.entries()].map(([url, score]) => ({ url, score })).sort((a, b) => b.score - a.score);
}
export async function resolveCompany(input: string, llm?: Llm): Promise<{ url: string; via: "address" | "search"; others: string[] }> {
  const text = input.trim().slice(0, 120); if (!text) throw new ResolveError("Enter a company website or name.");
  if (looksLikeAddress(text)) return { url: /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : "https://" + text, via: "address", others: [] };
  if (!llm) throw new ResolveError("Looking up a name needs live mode. Enter the website address instead.");
  let results: { url: string; title?: string }[] = [];
  try { const res = await llm.complete({ system: "Find the official website of the company the user names. Search for it.", user: `Company: ${text} (a company in the Netherlands)`, task: "profile", maxTokens: 400, search: { maxUses: 2 } }); const list = parseJson(res.text ?? "")?.results; results = Array.isArray(list) ? list : []; }
  catch (e) { throw new ResolveError(`Looking up the name did not work (${e instanceof Error ? e.message : "error"}). Enter the website address instead.`); }
  const ranked = pickHomepage(text, results); if (!ranked.length) throw new ResolveError(`No official website was found for "${text}". Enter the website address instead.`);
  return { url: ranked[0].url, via: "search", others: ranked.slice(1, 3).map((r) => r.url) };
}
