// The company research agent. A bounded loop, not a free-roaming one: read the home page and the likeliest pages side by side, have a small model record
// facts with exact quotes (one call per page, in parallel), merge them into the ledger by plain rules, and only if something required is still unknown
// let the model choose up to two more pages, twice at most. It stops early when the ledger is complete, and at hard limits on calls, tokens, pages and time.
import { parseJson } from "../jsonish";
import { type Llm, LlmError } from "../llm";
import { DocumentError, extractDocumentText } from "../document";
import { classify, type Getter, rankLinks, type LinkInfo, SiteError } from "../site";
import { UnsafeUrl, validateUrl } from "../ssrf";
import { costUsd } from "./cost";
import { CODE_HINT, FETCH_HINT, STAGE_HINT } from "./failure";
import { checkFact, gapsOf, mergeFacts, toProfile, unknownOf } from "./ledger";
import { type Page, type PdfGetter, salient, SiteReader } from "./reader";
import { EXTRACT_SYSTEM, PLAN_SYSTEM, PLAN_TOOL, RECORD_TOOL } from "./tools";
import { type AgentResult, type Budget, DEFAULT_BUDGET, type Fact, type Stage, type TraceEvent } from "./types";

export interface AgentDeps { get: Getter; getPdf?: PdfGetter; llm: Llm; now?: () => number; }
export interface RunOpts { budget?: Partial<Budget>; onEvent?: (e: TraceEvent) => void; signal?: AbortSignal; input?: string; }
const short = (u: string) => { try { const x = new URL(u); return x.pathname === "/" ? x.host : x.pathname.slice(0, 60); } catch { return u.slice(0, 60); } };
/** Waits for the promises, but no longer than the time given. What has not finished by then is left behind (undefined) instead of holding the run up. */
export async function allWithin<T>(ps: Promise<T>[], ms: number): Promise<(T | undefined)[]> {
  const out: (T | undefined)[] = new Array(ps.length).fill(undefined); let timer: ReturnType<typeof setTimeout> | undefined; const late = new Promise<void>((r) => { timer = setTimeout(r, Math.max(0, ms)); });
  await Promise.race([Promise.all(ps.map((p, i) => p.then((v) => { out[i] = v; }, () => { out[i] = undefined; }))), late]); clearTimeout(timer); return [...out];
}
/** Like a race against the clock, but a real error from the promise comes through as itself, not as a timeout. */
const within = <T,>(p: Promise<T>, ms: number): Promise<T> => new Promise<T>((res, rej) => { const t = setTimeout(() => rej(new SiteError("timeout", "timeout: the home page took too long")), Math.max(0, ms)); p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); }); });
type Source = "website" | "document";
/** Everything a run needs that is the same for a website and a document: the clock, the budget, the trace, the usage, the ledger's facts, one model call per page with its checks, and how a run ends. */
function core(input: string, startUrl: string, source: Source, deps: AgentDeps, opts: RunOpts) {
  const now = deps.now ?? Date.now, t0 = now(), budget: Budget = { ...DEFAULT_BUDGET, ...opts.budget }, deadline = t0 + budget.maxMs, left = () => deadline - now();
  const trace: TraceEvent[] = []; let done = false; const usage = { in: 0, out: 0, calls: 0 }; const facts: Fact[] = []; const read: Page[] = [];
  const st = { pendingIn: 0, pendingCalls: 0, budgetHit: false, timedOut: false, unusable: 0, replies: 0, llmFailure: undefined as string | undefined };
  const ev = (step: string, kind: TraceEvent["kind"], msg: string, x: Partial<TraceEvent> = {}) => { if (done) return; const e: TraceEvent = { at: now() - t0, step, kind, msg, ...x }; trace.push(e); opts.onEvent?.(e); };
  const cancelled = () => !!opts.signal?.aborted;
  const finish = (ok: boolean, stage: Stage, extra: { code?: string; hint?: string } = {}): AgentResult => {
    const ledger = mergeFacts(facts, read.map((p) => p.url)); const { profile, fields } = toProfile(ledger, startUrl); done = true;
    return { ok, stage, ...extra, source, input: opts.input ?? input, url: startUrl, profile, fields, ledger, unknown: unknownOf(ledger), pages: read.map((p) => p.url), usage: { ...usage }, costUsd: costUsd(usage), ms: now() - t0, truncated: st.budgetHit || st.timedOut, trace: [...trace] };
  };
  /** One model call for one page (or one part of a document): the facts it reports are each checked against the text before they are kept. */
  const extract = async (p: Page): Promise<void> => {
    const est = Math.ceil((p.text.length + 1300) / 3.5);
    if (usage.calls + st.pendingCalls >= budget.maxCalls || usage.in + st.pendingIn + est > budget.maxInputTokens) { st.budgetHit = true; ev("extract", "stop", `Skipped ${short(p.url)}: the budget for model calls is used up`, { url: p.url, code: "budget" }); return; }
    st.pendingCalls++; st.pendingIn += est; const ts = now();
    try {
      const res = await deps.llm.complete({ system: EXTRACT_SYSTEM, user: `URL: ${p.url}\n<page>\n${p.text}\n</page>`, task: "profile", maxTokens: 1200, tool: RECORD_TOOL });
      usage.calls++; usage.in += res?.inputTokens ?? 0; usage.out += res?.outputTokens ?? 0; st.replies++; const tokens = { in: res?.inputTokens ?? 0, out: res?.outputTokens ?? 0 };
      const raw = parseJson(res?.text ?? ""); const list = Array.isArray(raw?.facts) ? (raw!.facts as Record<string, unknown>[]) : null;
      if (!list) { st.unusable++; ev("extract", "error", `Claude's answer for ${short(p.url)} could not be used (${res?.stopReason === "max_tokens" ? "it was cut off" : "it was not in the expected format"})`, { url: p.url, code: "unreadable", tokens, ms: now() - ts }); return; }
      let kept = 0; const why: string[] = []; for (const f of list.slice(0, 20)) { const c = checkFact(f, p.text, p.url); if (c.ok) { facts.push(c.fact); kept++; } else why.push(c.reason); }
      const dropped = why.length; ev("extract", "extract", `${short(p.url)}: ${kept} ${kept === 1 ? "fact" : "facts"} kept${dropped ? `, ${dropped} dropped (${[...new Set(why)].slice(0, 2).join("; ")})` : ""}`, { url: p.url, tokens, ms: now() - ts });
    } catch (e) { usage.calls++; st.unusable++; if (e instanceof LlmError) st.llmFailure = e.message; ev("extract", "error", `The Claude call for ${short(p.url)} failed: ${e instanceof Error ? e.message : "error"}`, { url: p.url, code: e instanceof LlmError ? "llm" : "error", ms: now() - ts }); }
    finally { st.pendingCalls--; st.pendingIn -= est; }
  };
  /** How a run ends once the reading is done: cancelled, nothing found (and why), or a result that may have been cut short. */
  const conclude = (): AgentResult => {
    if (cancelled()) return finish(false, "cancelled", { hint: STAGE_HINT.cancelled });
    if (!facts.length && st.budgetHit && !usage.calls) { ev("stop", "error", "The budget for model calls was used up before anything was read", { code: "budget" }); return finish(false, "budget", { code: "budget", hint: STAGE_HINT.budget }); }
    if (!facts.length && st.timedOut) { ev("stop", "error", "The time limit was reached before anything useful was found", { code: "timeout" }); return finish(false, "timeout", { code: "timeout", hint: STAGE_HINT.timeout }); }
    if (!facts.length) { const code = st.llmFailure ? "llm" : st.unusable ? "unreadable" : "empty"; ev("stop", "error", st.llmFailure ? `The model could not be used: ${st.llmFailure}` : st.unusable ? "No page gave a usable answer" : "No page stated anything that could be quoted exactly", { code }); return finish(false, "extract", { code, hint: CODE_HINT[code] }); }
    ev("stop", "info", `Done: ${facts.length} facts from ${read.length} ${read.length === 1 ? (source === "document" ? "part" : "page") : (source === "document" ? "parts" : "pages")}, ${usage.calls} model ${usage.calls === 1 ? "call" : "calls"}`);
    const stage: Stage = st.timedOut ? "timeout" : st.budgetHit ? "budget" : "ok"; return finish(true, stage, stage === "ok" ? {} : { hint: STAGE_HINT[stage] });
  };
  return { now, budget, left, ev, usage, facts, read, st, cancelled, finish, extract, conclude };
}
/** A long text cut into parts of about 5,500 characters that can be read side by side. Past four parts, the last slot holds the sentences about people, places and size from the rest. */
export function chunkText(text: string, size = 5500, max = 4): string[] {
  const flat = text.replace(/\r/g, "").trim(); if (flat.length <= size + 500) return [flat];
  const out: string[] = []; let cur = ""; for (const p of flat.split(/\n{2,}|(?<=[.!?])\s+(?=[A-Z0-9])/)) { if (cur && (cur + " " + p).length > size) { out.push(cur.trim()); cur = p; } else cur += (cur ? " " : "") + p; } if (cur.trim()) out.push(cur.trim());
  return out.length <= max ? out : [...out.slice(0, max - 1), salient(out.slice(max - 1).join(" "), size)];
}
export async function researchCompany(input: string, deps: AgentDeps, opts: RunOpts = {}): Promise<AgentResult> {
  const startUrl = validateUrl(/^[a-z][a-z0-9+.-]*:\/\//i.test(input) ? input : "https://" + input).toString(); // an unsafe address throws here, before anything is fetched
  const c = core(input, startUrl, "website", deps, opts); const { ev, usage, facts, read, st, left, budget, extract } = c; const reader = new SiteReader(deps.get, deps.getPdf); const tried = new Set<string>(); let step = 0;
  const readOne = async (url: string, pdf: boolean): Promise<Page | undefined> => {
    tried.add(url); const ts = c.now();
    try { const p = pdf ? await reader.pdf(url) : await reader.html(url); tried.add(p.url); read.push(p); ev(`read ${read.length}`, "fetch", `Read ${short(p.url)} (${p.text.length.toLocaleString("en-GB")} characters${p.kind === "pdf" ? ", document" : ""})`, { url: p.url, ms: c.now() - ts }); return p; }
    catch (e) { if (e instanceof UnsafeUrl) { ev("read", "error", `Skipped ${short(url)}: ${e.message}`, { url, code: "unsafe" }); return undefined; } const se = classify(e); ev("read", "error", `Could not read ${short(url)}: ${se.message}`, { url, code: se.code, ms: c.now() - ts }); return undefined; }
  };
  ev("start", "info", `Researching ${short(startUrl)}`);
  // 1. the home page
  let home: Page | undefined; const ts = c.now(); void step;
  try { home = await within(reader.html(startUrl), Math.min(left(), 15_000)); read.push(home); tried.add(home.url); tried.add(startUrl); ev("read 1", "fetch", `Read ${short(home.url)} (${home.text.length.toLocaleString("en-GB")} characters)`, { url: home.url, ms: c.now() - ts }); }
  catch (e) { if (e instanceof UnsafeUrl) throw e; const se = classify(e); ev("read 1", "error", `Could not read the home page: ${se.message}`, { url: startUrl, code: se.code, ms: c.now() - ts });
    const robots = se.code === "robots"; return c.finish(false, robots ? "robots" : "fetch", { code: se.code, hint: robots ? STAGE_HINT.robots : FETCH_HINT[se.code] ?? FETCH_HINT.other }); }
  if (c.cancelled()) return c.finish(false, "cancelled", { hint: STAGE_HINT.cancelled });
  // 2. the likeliest pages, read side by side
  const first = rankLinks(home.links, Math.max(0, Math.min(4, budget.maxPages - read.length)), tried); ev("plan", "plan", first.length ? `Found ${home.links.length} links. Reading ${first.length} more: ${first.map((l) => short(l.url)).join(", ")}` : `Found ${home.links.length} links, none worth reading`);
  await allWithin(first.map((l) => readOne(l.url, l.pdf)), Math.min(left(), 20_000));
  if (read.reduce((n, p) => n + p.text.length, 0) < 200) { ev("stop", "error", "The pages hold almost no readable text", { code: "thin_text" }); return c.finish(false, "thin_text", { code: "thin_text", hint: STAGE_HINT.thin_text }); }
  // 3. one call per page, in parallel
  await allWithin(read.map((p) => extract(p)), Math.min(left(), 25_000)); if (left() <= 0) st.timedOut = true;
  let ledger = mergeFacts(facts, read.map((p) => p.url)); ev("merge", "merge", ledger.length ? `Found: ${ledger.map((e) => e.field).join(", ")}${gapsOf(ledger).length ? `. Still unknown: ${gapsOf(ledger).join(", ")}` : ""}` : "Nothing quotable found yet");
  // 4. gaps: let the model choose more pages, twice at most
  for (let round = 1; round <= 2 && !c.cancelled(); round++) {
    const gaps = gapsOf(ledger); if (!gaps.length) { ev("stop", "info", "Everything required is known: stopping early"); break; }
    if (left() < 8000) { st.timedOut = true; ev("stop", "stop", "Not enough time left to read more", { code: "timeout" }); break; } if (read.length >= budget.maxPages) { st.budgetHit = true; ev("stop", "stop", "The page limit is reached", { code: "budget" }); break; }
    const seen = new Map<string, LinkInfo>(); for (const p of read) for (const l of p.links) if (!seen.has(l.url) && !tried.has(l.url)) seen.set(l.url, l);
    const cands = rankLinks([...seen.values()], 25, tried); if (!cands.length) { ev("stop", "info", "No unread pages left to try"); break; }
    let picks: string[] | undefined;
    if (usage.calls + st.pendingCalls < budget.maxCalls && usage.in + 2500 <= budget.maxInputTokens) {
      const tp = c.now(); const known = ledger.map((e) => `${e.field}: ${e.value.slice(0, 60)}`).join("; ") || "nothing yet";
      try { const res = await deps.llm.complete({ system: PLAN_SYSTEM, user: `Known: ${known}\nStill unknown: ${gaps.join(", ")}\nUnread pages (address | link text):\n${cands.map((x) => `${x.url} | ${x.text}`).join("\n")}`, task: "profile", maxTokens: 300, tool: PLAN_TOOL });
        usage.calls++; usage.in += res?.inputTokens ?? 0; usage.out += res?.outputTokens ?? 0; const raw = parseJson(res?.text ?? ""); const read_ = Array.isArray(raw?.read) ? (raw!.read as unknown[]).filter((x): x is string => typeof x === "string") : null;
        if (read_) { picks = read_.filter((u) => cands.some((x) => x.url === u)).slice(0, 2); ev("plan", "plan", picks.length ? `Round ${round}: Claude chose ${picks.map(short).join(", ")}${typeof raw?.reason === "string" ? ` (${String(raw.reason).slice(0, 100)})` : ""}` : `Round ${round}: Claude chose nothing more to read${typeof raw?.reason === "string" ? ` (${String(raw.reason).slice(0, 100)})` : ""}`, { tokens: { in: res?.inputTokens ?? 0, out: res?.outputTokens ?? 0 }, ms: c.now() - tp }); }
        else ev("plan", "error", "Claude's choice of pages could not be used; using the standard order", { code: "unreadable", ms: c.now() - tp }); }
      catch (e) { usage.calls++; if (e instanceof LlmError) st.llmFailure = e.message; ev("plan", "error", `The planning call failed: ${e instanceof Error ? e.message : "error"}; using the standard order`, { code: e instanceof LlmError ? "llm" : "error", ms: c.now() - tp }); }
    } else { st.budgetHit = true; ev("plan", "stop", "The budget for model calls is used up", { code: "budget" }); break; }
    if (picks === undefined) picks = cands.slice(0, 2).map((x) => x.url); if (!picks.length) break;
    picks = picks.slice(0, Math.max(0, budget.maxPages - read.length)); const fresh: Page[] = [];
    (await allWithin(picks.map((u) => readOne(u, /\.pdf($|\?)/i.test(u))), Math.min(left(), 20_000))).forEach((p) => { if (p) fresh.push(p); });
    await allWithin(fresh.map((p) => extract(p)), Math.min(left(), 20_000)); if (left() <= 0) st.timedOut = true;
    ledger = mergeFacts(facts, read.map((p) => p.url)); ev("merge", "merge", `After round ${round}: ${gapsOf(ledger).length ? `still unknown: ${gapsOf(ledger).join(", ")}` : "everything required is known"}`);
  }
  return c.conclude();
}
/** Researches an uploaded document (a company brief, an annual report, a pitch deck) the same way: the same checks on every fact, the same ledger and the same trace. A long document is read in parts, side by side. */
export async function researchDocument(name: string, bytes: Uint8Array, deps: AgentDeps, opts: RunOpts = {}): Promise<AgentResult> {
  const clean = name.replace(/[^\w .()-]/g, "").replace(/\.{2,}/g, ".").replace(/^[. ]+/, "").slice(0, 80) || "document"; const label = `document:${clean}`; const c = core(clean, label, "document", deps, opts); const { ev, left } = c;
  ev("start", "info", `Reading ${clean}`); const ts = c.now(); let text: string, kind: string;
  try { ({ text, kind } = await extractDocumentText(clean, bytes)); }
  catch (e) { const msg = e instanceof Error ? e.message : "The file could not be read."; ev("read 1", "error", `Could not read the file: ${msg}`, { code: "file", ms: c.now() - ts }); const noText = e instanceof DocumentError && /scan|no text|no readable|empty/i.test(msg); return c.finish(false, noText ? "thin_text" : "fetch", { code: noText ? "thin_text" : "file", hint: msg }); }
  ev("read 1", "fetch", `Read ${clean} (${kind}, ${text.length.toLocaleString("en-GB")} characters)`, { ms: c.now() - ts });
  if (text.replace(/\s+/g, "").length < 100) { ev("stop", "error", "The document holds almost no readable text", { code: "thin_text" }); return c.finish(false, "thin_text", { code: "thin_text", hint: STAGE_HINT.thin_text }); }
  const parts = chunkText(text); ev("plan", "plan", parts.length > 1 ? `Splitting it into ${parts.length} parts, read side by side` : "Reading it in one part");
  const pages: Page[] = parts.map((t, i) => ({ url: `${label}#${i + 1}`, text: t, links: [], kind: kind === "pdf" ? "pdf" : "html", ms: 0 })); c.read.push(...pages);
  await allWithin(pages.map((p) => c.extract(p)), Math.min(left(), 30_000)); if (left() <= 0) c.st.timedOut = true;
  const ledger = mergeFacts(c.facts, c.read.map((p) => p.url)); ev("merge", "merge", ledger.length ? `Found: ${ledger.map((e) => e.field).join(", ")}${gapsOf(ledger).length ? `. Not stated in the document: ${gapsOf(ledger).join(", ")}` : ""}` : "Nothing quotable found");
  return c.conclude();
}
