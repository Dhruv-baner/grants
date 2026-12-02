// Request handlers for live mode, with injected dependencies so they can be tested without network or API key.
import { timingSafeEqual } from "node:crypto";
import { BY_ID, SCHEMES } from "./data";
import type { Llm } from "./llm";
import { MODELS, LlmError, modelLabel } from "./llm";
import { Limiter } from "./limits";
import { match } from "./matcher";
import { DocumentError, extractDocumentText, MAX_DOC_BYTES } from "./document";
import { buildProfile } from "./profiler";
import { llmOverview } from "./overview";
import { llmProse } from "./prose";
import { type Getter, classify, fetchCompany, type SiteErrorCode, type Site } from "./site";
import { researchCompany, researchDocument } from "./agent/agent";
import type { AgentResult } from "./agent/types";
import type { PdfGetter } from "./agent/reader";
import { ResolveError, resolveCompany } from "./agent/resolve";
import { UnsafeUrl, httpGet } from "./ssrf";
import { askAbout } from "./assistant/followup";
import { enhanceNotes } from "./notes/enhance";
import { inScope } from "./assistant/knowledge";
import { BUILD } from "./build";
import { checkCompanies, defaultPdf, DUTCH, type Mode, maxFor } from "./diagnostics";
import { routeQuestion } from "./assistant/router";
import type { Profile } from "./types";

export interface Deps { llm?: Llm; fetchSite?: (url: string) => Promise<Site>; get?: Getter; getPdf?: PdfGetter; limiter: Limiter; accessCode?: string; cacheNow?: () => number; }
const MAX_BODY = 20_000;
const cache = new Map<string, { at: number; value: unknown }>();
const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };
const ipOf = (req: Request) => (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";

async function guard(req: Request, d: Deps): Promise<{ body: any } | Response> {
  if (!d.llm) return json({ error: "Live mode is not configured on this server." }, 503);
  if (d.accessCode && !same(req.headers.get("x-access-code") ?? "", d.accessCode)) return json({ error: "Access code required or incorrect." }, 401);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BODY) return json({ error: "Request too large." }, 413);
  let text = ""; try { text = await req.text(); } catch { return json({ error: "Could not read the request." }, 400); }
  if (text.length > MAX_BODY) return json({ error: "Request too large." }, 413);
  let body: any; try { body = JSON.parse(text); } catch { return json({ error: "Body must be JSON." }, 400); }
  const lim = d.limiter.check(ipOf(req)); if (!lim.ok) return json({ error: lim.reason }, 429);
  return { body };
}
export function handleStatus(d: Deps) { return json({ build: BUILD, live: !!d.llm, needsCode: !!d.accessCode, limits: d.limiter.snapshot() }); }

const unusable = (why: "cut_off" | "not_json") => `The AI's reply could not be used (${why === "cut_off" ? "it was cut off" : "it was not in the expected format"}). Try again.`;
const SITE_MSG: Record<SiteErrorCode, string> = {
  blocked: "That site blocks automated reading (it refused the request). Upload its annual report or another file, or enter the profile by hand.", not_found: "That page was not found. Check the website address.",
  timeout: "The site took too long to answer. Try again, or enter the profile by hand.", dns: "That website address could not be found. Check the spelling.", tls: "The site's security certificate could not be verified, so it was not read.",
  server: "The site is having problems and did not answer. Try again later, or enter the profile by hand.", robots: "The site's robots.txt does not allow automated reading. Enter the profile by hand.",
  too_little_text: "That site shows almost no text without running its scripts, so there is nothing to read. Upload its annual report or another file, or enter the profile by hand.",
  not_html: "That address is a file, not a web page. Upload the file instead.", other: "Could not read that website. Enter the profile by hand.",
};
export async function handleProfile(req: Request, d: Deps) {
  const g = await guard(req, d); if (g instanceof Response) return g;
  const url = String(g.body?.url ?? "").trim(); if (!url || url.length > 300) return json({ error: "Provide a company website URL." }, 400);
  const key = "v2:" + url.toLowerCase(); const hit = cache.get(key); const now = (d.cacheNow ?? Date.now)();
  if (g.body?.refresh !== true && hit && now - hit.at < 3_600_000) return json({ ...(hit.value as object), cached: true });
  try {
    const site = await (d.fetchSite ?? ((u: string) => fetchCompany(u)))(url);
    const { profile, fields, usage, unreadable, why } = await buildProfile(site, d.llm!);
    d.limiter.addTokens(usage.in + usage.out); if (unreadable) return json({ error: unusable(why), code: "unreadable" }, 502);
    const value = { profile, fields, pages: site.pages, usage };
    if (profile.confidence !== "low" && fields.country.confidence !== "unknown") { cache.set(key, { at: now, value }); if (cache.size > 200) cache.delete(cache.keys().next().value!); } // a weak read is not kept, so trying again reads the site again
    return json(value);
  } catch (e: any) {
    if (e instanceof UnsafeUrl) return json({ error: `That URL cannot be fetched: ${e.message}.` }, 400);
    if (e instanceof LlmError) return json({ error: e.message }, e.status);
    const se = classify(e); return json({ error: SITE_MSG[se.code], code: se.code }, 422);
  }
}
export async function handleProse(req: Request, d: Deps) {
  const g = await guard(req, d); if (g instanceof Response) return g;
  const p = g.body?.profile; if (!p || !["NL", "DE", "EU", "OTHER"].includes(p.country)) return json({ error: "Provide a profile with a country." }, 400);
  const profile: Profile = { name: String(p.name ?? "").slice(0, 120), country: p.country, region: String(p.region ?? "").slice(0, 60),
    size: ["micro", "small", "medium", "large"].includes(p.size) ? p.size : "unknown", sectors: (Array.isArray(p.sectors) ? p.sectors : []).filter((s: unknown) => typeof s === "string").slice(0, 3),
    signals: (Array.isArray(p.signals) ? p.signals : []).filter((s: unknown) => typeof s === "string").map((s: string) => s.slice(0, 80)).slice(0, 8),
    description: String(p.description ?? p.activities ?? "").slice(0, 400), activities: String(p.activities ?? p.description ?? "").slice(0, 400) };
  const matches = match(profile, SCHEMES).matches;            // recomputed on the server: the client's match list is never trusted
  if (!matches.length) return json({ prose: {}, notes: ["No matches to describe."], usage: { in: 0, out: 0 } });
  try { const r = await llmProse(profile, matches, BY_ID, d.llm!); d.limiter.addTokens(r.usage.in + r.usage.out); return json(r); }
  catch (e: any) { if (e instanceof LlmError) return json({ error: e.message }, e.status); return json({ error: "Could not generate text." }, 502); }
}

/** The company overview and an angle for each key grant, written by AI. The matches are recomputed here from the profile alone, so the client cannot put its own facts in front of the model. */
export async function handleOverview(req: Request, d: Deps) {
  const g = await guard(req, d); if (g instanceof Response) return g;
  const p = g.body?.profile; if (!p || !["NL", "DE", "EU", "OTHER"].includes(p.country)) return json({ error: "Provide a profile with a country." }, 400);
  const profile: Profile = { name: String(p.name ?? "").slice(0, 120), country: p.country, region: String(p.region ?? "").slice(0, 60), size: ["micro", "small", "medium", "large"].includes(p.size) ? p.size : "unknown",
    sectors: (Array.isArray(p.sectors) ? p.sectors : []).filter((s: unknown) => typeof s === "string").slice(0, 3), signals: (Array.isArray(p.signals) ? p.signals : []).filter((s: unknown) => typeof s === "string").map((s: string) => s.slice(0, 80)).slice(0, 8),
    description: String(p.description ?? p.activities ?? "").slice(0, 400), activities: String(p.activities ?? p.description ?? "").slice(0, 400) };
  const matches = match(profile, SCHEMES).matches; if (!matches.length) return json({ overview: {}, grants: {}, notes: ["No matches to describe."], usage: { in: 0, out: 0 } });
  try { const r = await llmOverview(profile, matches, BY_ID, d.llm!); d.limiter.addTokens(r.usage.in + r.usage.out); return json({ ...r, build: BUILD, model: modelLabel(MODELS.brief) }); }
  catch (e: any) { if (e instanceof LlmError) return json({ error: e.message }, e.status); return json({ error: "Could not write the overview." }, 502); }
}

export async function handleAsk(req: Request, d: Deps) {
  const g = await guard(req, d); if (g instanceof Response) return g;
  const id = String(g.body?.programme_id ?? ""); const q = String(g.body?.question ?? "").trim().slice(0, 300);
  if (!inScope(id)) return json({ error: "That programme is not covered yet." }, 400);
  if (q.length < 3) return json({ error: "Ask a question about the programme." }, 400);
  try { const r = await askAbout(id, q, d.llm!); d.limiter.addTokens(r.usage.in + r.usage.out); return json(r); }
  catch (e: any) { if (e instanceof LlmError) return json({ error: e.message }, e.status); return json({ error: "Could not answer that." }, 502); }
}

export async function handleNotes(req: Request, d: Deps) {
  const g = await guard(req, d); if (g instanceof Response) return g;
  const transcript = String(g.body?.transcript ?? "").slice(0, 30000); const jottings = String(g.body?.jottings ?? "").slice(0, 3000);
  if (transcript.trim().length < 20) return json({ error: "The transcript is too short to enhance." }, 400);
  try { const r = await enhanceNotes(transcript, d.llm!, jottings); d.limiter.addTokens(r.usage.in + r.usage.out); return json(r); }
  catch (e: any) { if (e instanceof LlmError) return json({ error: e.message }, e.status); return json({ error: "Could not enhance the notes." }, 502); }
}

/** A company profile read from an uploaded PDF, Word or text file. */
export async function handleDocument(req: Request, d: Deps) {
  if (!d.llm) return json({ error: "Live mode is not configured on this server." }, 503);
  if (d.accessCode && !same(req.headers.get("x-access-code") ?? "", d.accessCode)) return json({ error: "Access code required or incorrect." }, 401);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_DOC_BYTES + 300_000) return json({ error: "That file is too large (4 MB at most)." }, 413);
  const lim = d.limiter.check(ipOf(req)); if (!lim.ok) return json({ error: lim.reason }, 429);
  let form: FormData; try { form = await req.formData(); } catch { return json({ error: "Upload the file as a form." }, 400); }
  const f = form.get("file"); if (!(f instanceof File)) return json({ error: "Choose a file to read." }, 400); if (f.size > MAX_DOC_BYTES) return json({ error: "That file is too large (4 MB at most)." }, 413);
  const name = f.name.replace(/[^\w .()-]/g, "").slice(0, 80) || "document";
  try {
    const { text, kind } = await extractDocumentText(f.name, new Uint8Array(await f.arrayBuffer())); const { profile, fields, usage, unreadable, why } = await buildProfile({ url: "", pages: [name], text }, d.llm);
    d.limiter.addTokens(usage.in + usage.out); if (unreadable) return json({ error: unusable(why), code: "unreadable" }, 502); return json({ profile, fields, pages: [name], kind, chars: text.length, usage });
  } catch (e: any) { if (e instanceof DocumentError) return json({ error: e.message }, e.status); if (e instanceof LlmError) return json({ error: e.message }, e.status); return json({ error: "Could not read that file." }, 422); }
}

/** Reads a few real Dutch company sites with the real model, and reports each step. Only companies from a fixed list, so it cannot fetch an address someone picks. */
export async function handleDiagnostics(req: Request, d: Deps) {
  const g = await guard(req, d); if (g instanceof Response) return g;
  const mode: Mode = ["fetch", "oneshot", "agent"].includes(g.body?.mode) ? g.body.mode : "oneshot"; const asked: string[] = Array.isArray(g.body?.ids) ? g.body.ids.filter((x: unknown): x is string => typeof x === "string") : [];
  const ids = (asked.length ? asked : DUTCH.slice(0, 4).map((c) => c.id)).filter((i) => DUTCH.some((c) => c.id === i)).slice(0, maxFor(mode));
  if (!ids.length) return json({ error: "Choose at least one company from the list." }, 400);
  const rows = await checkCompanies(ids, { fetchSite: d.fetchSite ?? ((u) => fetchCompany(u)), llm: d.llm!, get: d.get, getPdf: d.getPdf }, mode === "agent" ? 4 : 3, mode === "agent" ? 44_000 : 28_000, mode);
  d.limiter.addTokens(rows.reduce((n, r) => n + (r.tokens?.in ?? 0) + (r.tokens?.out ?? 0), 0)); return json({ rows, mode, build: BUILD, model: modelLabel(MODELS.profile) });
}

/** Streams a run as one JSON object per line: each step as it happens, then the result, or an error with its stage and code. */
function ndjson(req: Request, d: Deps, work: (o: { send: (x: unknown) => void; signal: AbortSignal }) => Promise<AgentResult>) {
  const enc = new TextEncoder(); const ac = new AbortController(); req.signal?.addEventListener("abort", () => ac.abort());
  const stream = new ReadableStream({
    async start(controller) {
      const send = (o: unknown) => { try { controller.enqueue(enc.encode(JSON.stringify(o) + "\n")); } catch { /* the reader has gone */ } };
      try { const result = await work({ send, signal: ac.signal }); d.limiter.addTokens(result.usage.in + result.usage.out); send({ type: "result", result }); }
      catch (e: any) {
        if (e instanceof ResolveError) send({ type: "error", error: e.message, stage: "resolve", code: "resolve" }); else if (e instanceof UnsafeUrl) send({ type: "error", error: `That address cannot be read: ${e.message}`, stage: "fetch", code: "unsafe" });
        else if (e instanceof LlmError) send({ type: "error", error: e.message, code: "llm" }); else send({ type: "error", error: "The research failed unexpectedly. Try again.", code: "error" });
      } finally { controller.close(); }
    },
    cancel() { ac.abort(); },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-accel-buffering": "no" } });
}
/** Researches one company with the agent and streams each step as it happens (one JSON object per line), ending with the result. */
export async function handleResearch(req: Request, d: Deps) {
  const g = await guard(req, d); if (g instanceof Response) return g;
  const input = String(g.body?.input ?? "").trim().slice(0, 200); if (!input) return json({ error: "Enter a company website or name." }, 400);
  return ndjson(req, d, async ({ send, signal }) => {
    const t0 = Date.now(); const resolved = await resolveCompany(input, d.llm);
    if (resolved.via === "search") send({ type: "event", event: { at: Date.now() - t0, step: "resolve", kind: "info", msg: `Found the website: ${new URL(resolved.url).host}` } });
    return researchCompany(resolved.url, { get: d.get ?? ((u) => httpGet(u)), getPdf: d.getPdf ?? defaultPdf, llm: d.llm! }, { input, signal, onEvent: (e) => send({ type: "event", event: e }) });
  });
}
/** Researches an uploaded document (a company brief, an annual report, a pitch deck) with the same agent, and streams the steps the same way. */
export async function handleResearchDocument(req: Request, d: Deps) {
  if (!d.llm) return json({ error: "Live mode is not configured on this server." }, 503);
  if (d.accessCode && !same(req.headers.get("x-access-code") ?? "", d.accessCode)) return json({ error: "Access code required or incorrect." }, 401);
  if (Number(req.headers.get("content-length") ?? 0) > MAX_DOC_BYTES + 300_000) return json({ error: "That file is too large (4 MB at most)." }, 413);
  const lim = d.limiter.check(ipOf(req)); if (!lim.ok) return json({ error: lim.reason }, 429);
  let form: FormData; try { form = await req.formData(); } catch { return json({ error: "Upload the file as a form." }, 400); }
  const f = form.get("file"); if (!(f instanceof File)) return json({ error: "Choose a file to read." }, 400); if (f.size > MAX_DOC_BYTES) return json({ error: "That file is too large (4 MB at most)." }, 413);
  const bytes = new Uint8Array(await f.arrayBuffer());
  return ndjson(req, d, ({ send, signal }) => researchDocument(f.name, bytes, { get: d.get ?? ((u) => httpGet(u)), llm: d.llm! }, { signal, onEvent: (e) => send({ type: "event", event: e }) }));
}

/** Works out how a question the rules could not place should be answered. The model only chooses; the answer is built from the data. */
export async function handleIntent(req: Request, d: Deps) {
  const g = await guard(req, d); if (g instanceof Response) return g;
  const question = String(g.body?.question ?? "").trim().slice(0, 600); if (question.length < 3) return json({ error: "Ask a question." }, 400);
  try { const r = await routeQuestion(question, g.body?.hasCompany === true, d.llm!); d.limiter.addTokens(r.usage.in + r.usage.out); return json({ intent: r.route.intent, canonical: r.canonical, usage: r.usage }); }
  catch (e: any) { if (e instanceof LlmError) return json({ error: e.message }, e.status); return json({ error: "Could not work out that question." }, 502); }
}
