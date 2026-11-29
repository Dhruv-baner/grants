"use client";
import { useState } from "react";
import { copyText } from "@/lib/browser";
import { STAGE_LABEL } from "@/lib/agent/failure";
import type { AgentResult, FactField, TraceEvent } from "@/lib/agent/types";

export interface ResearchState { running: boolean; kind?: "website" | "document"; input: string; events: TraceEvent[]; result?: AgentResult; error?: { message: string; stage?: string; code?: string }; }
const LABEL: Record<FactField, string> = { name: "Name", country: "Country", region: "Region", size: "Size", sectors: "Sectors", activities: "What it does", signals: "Signals" };
const KIND: Record<TraceEvent["kind"], string> = { info: "Info", fetch: "Read", extract: "Facts", plan: "Plan", merge: "Merged", stop: "Stop", error: "Problem" };
const where = (u: string) => { if (u.startsWith("document:")) return u.slice(9).replace("#", ", part "); try { const x = new URL(u); return x.host.replace(/^www\./, "") + (x.pathname === "/" ? "" : x.pathname.slice(0, 40)); } catch { return u; } };
const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
/** Shows a research as it happens, then what it found and where each fact came from, what is still unknown, and, when something went wrong, where and why. */
export default function ResearchPanel({ state }: { state: ResearchState }) {
  const r = state.result, [copied, setCopied] = useState(false); const failed = !!state.error || (r && !r.ok);
  const status = state.running ? "Researching" : state.error ? "Could not start" : r ? (r.ok ? (r.stage === "ok" ? "Finished" : STAGE_LABEL[r.stage]) : STAGE_LABEL[r.stage]) : "";
  const events = state.running ? state.events.slice(-14) : state.events;
  return (
    <section className={"rs" + (failed ? " bad" : "")} aria-labelledby="rs-h">
      <div className="rs-top"><h2 id="rs-h">{state.kind === "document" || r?.source === "document" ? "How this document was read" : "How this company was researched"}</h2><span className={"rs-chip mono" + (state.running ? " run" : failed ? " bad" : "")}>{status}</span></div>
      <p className="rs-sub">{state.input}{r ? ` · ${r.pages.length} ${r.source === "document" ? (r.pages.length === 1 ? "part" : "parts") : r.pages.length === 1 ? "page" : "pages"}, ${r.usage.calls} model ${r.usage.calls === 1 ? "call" : "calls"}, ${secs(r.ms)}, about ${(r.costUsd * 100).toFixed(2)} cents` : ""}</p>
      {state.error && <p className="rs-fail" role="alert"><b>{state.error.stage ? STAGE_LABEL[state.error.stage as keyof typeof STAGE_LABEL] ?? state.error.stage : "Could not start"}.</b> {state.error.message}</p>}
      {r && !r.ok && <p className="rs-fail" role="alert"><b>{STAGE_LABEL[r.stage]}{r.code && r.code !== r.stage ? ` (${r.code})` : ""}.</b> {r.hint}</p>}
      {r && r.ok && r.stage !== "ok" && <p className="rs-note">{r.hint}</p>}
      <details className="rs-steps" open={state.running || !!failed}><summary>Steps ({state.events.length})</summary>
        <ol aria-live="polite">{events.map((e, i) => <li key={i} className={e.kind}><span className="rs-k mono">{KIND[e.kind]}</span><span className="rs-m">{e.msg}</span><span className="rs-t mono">{e.code ? `${e.code} · ` : ""}{e.tokens ? `${(e.tokens.in + e.tokens.out).toLocaleString("en-GB")} tokens · ` : ""}{e.ms !== undefined ? secs(e.ms) : secs(e.at)}</span></li>)}{state.running && <li className="wait"><span className="rs-k mono">Now</span><span className="rs-m">Working…</span></li>}</ol></details>
      {r && r.ledger.length > 0 && <div className="rs-found"><h3>What was found, and where</h3>
        <ul>{r.ledger.filter((e) => e.field !== "signals" || e.value).map((e) => <li key={e.field}><div className="rs-f1"><b>{LABEL[e.field]}</b><span>{e.value}</span><small className={"rs-c " + e.confidence}>{e.confidence}</small></div>
          {e.sources.slice(0, e.field === "sectors" || e.field === "signals" ? 1 : 2).map((s) => <p className="rs-q" key={s.url + s.quote}><q>{s.quote}</q> {/^https?:/.test(s.url) ? <a href={s.url} target="_blank" rel="noopener noreferrer">{where(s.url)}</a> : <span className="rs-src">{where(s.url)}</span>}</p>)}
          {e.conflicts.length > 0 && <p className="rs-conf">Another page says {e.conflicts.map((c) => `${c.value} (${where(c.url)})`).join(", ")}. Check which is right.</p>}</li>)}</ul></div>}
      {r && r.unknown.length > 0 && <div className="rs-unknown"><h3>Still unknown, and how to settle it</h3><ul>{r.unknown.map((u) => <li key={u.field}><b>{LABEL[u.field]}.</b> {u.settle}</li>)}</ul></div>}
      {!state.running && (r || state.error) && <div className="rs-acts"><button type="button" className="nbtn" onClick={async () => { if (await copyText(JSON.stringify(r ? { input: r.input, url: r.url, ok: r.ok, stage: r.stage, code: r.code, usage: r.usage, ms: r.ms, truncated: r.truncated, unknown: r.unknown, trace: r.trace } : { input: state.input, error: state.error, trace: state.events }, null, 2))) { setCopied(true); window.setTimeout(() => setCopied(false), 1800); } }}>{copied ? "Copied" : "Copy diagnostics"}</button><span className="nt-muted">Every step, with its time, tokens and reason, so a failure can be traced.</span></div>}
    </section>
  );
}
