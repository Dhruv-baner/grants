"use client";
import { useEffect, useMemo, useState } from "react";
import ResearchPanel, { type ResearchState } from "@/components/ResearchPanel";
import { copyText } from "@/lib/browser";
import { checkSample, SAMPLE_BRIEF } from "@/lib/sampleBrief";
import { readNdjson } from "@/lib/streamNdjson";
import type { Row } from "@/lib/diagnostics";
import { summarize } from "@/lib/agent/eval";
import { DUTCH, type Mode, maxFor } from "@/lib/dutch";

const MODES: { id: Mode; label: string; hint: string }[] = [
  { id: "agent", label: "Research agent (new)", hint: "Reads the key pages, records facts with exact quotes, and may choose more pages. Up to 4 companies a run, about a cent each." },
  { id: "oneshot", label: "One-shot reader (old)", hint: "One Claude call over up to 5 pages. Up to 6 companies a run." },
  { id: "fetch", label: "Fetch only (free)", hint: "Only checks that each site can be reached and read. No Claude and no cost. Up to 6 companies a run." },
];
const cell = (x?: { value: string; confidence: string }) => (x ? <><span>{x.value || "not found"}</span><small className="dg-conf">{x.confidence}</small></> : <span className="dg-na">-</span>);
const secs = (ms?: number) => `${((ms ?? 0) / 1000).toFixed(1)} s`;
/** A live check of the website reader and the research agent on real Dutch companies, with your own key. Not linked from the menu. */
export default function Diagnostics() {
  const [status, setStatus] = useState<{ live: boolean; needsCode: boolean } | null>(null); const [code, setCode] = useState(""); const [mode, setMode] = useState<Mode>("agent");
  const [picked, setPicked] = useState<string[]>(DUTCH.slice(0, 4).map((c) => c.id)); const [busy, setBusy] = useState(""); const [err, setErr] = useState("");
  const [rows, setRows] = useState<Row[] | null>(null); const [doc, setDoc] = useState<{ state: ResearchState; sample: boolean } | null>(null); const [docBusy, setDocBusy] = useState(false); const [meta, setMeta] = useState<{ build: string; model: string; mode: Mode } | null>(null); const [copied, setCopied] = useState(false);
  useEffect(() => { fetch("/api/status").then((r) => r.json()).then(setStatus).catch(() => setStatus({ live: false, needsCode: false })); }, []);
  const limit = maxFor(mode); const pick = (m: Mode) => { setMode(m); setPicked((p) => p.slice(0, maxFor(m))); };
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length < limit ? [...p, id] : p));
  async function call(ids: string[]) {
    const r = await fetch("/api/diagnostics", { method: "POST", headers: { "content-type": "application/json", ...(code ? { "x-access-code": code } : {}) }, body: JSON.stringify({ ids, mode }) }); const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error ?? "The check failed."); return j as { rows: Row[]; build: string; model: string; mode: Mode };
  }
  async function run(all: boolean) {
    setErr(""); setRows(null); const ids = all ? DUTCH.map((c) => c.id) : picked, batches: string[][] = []; for (let i = 0; i < ids.length; i += limit) batches.push(ids.slice(i, i + limit)); let acc: Row[] = [];
    try { for (let b = 0; b < batches.length; b++) { setBusy(batches.length > 1 ? `Batch ${b + 1} of ${batches.length}` : "Reading the websites"); const j = await call(batches[b]); acc = [...acc, ...j.rows]; setRows(acc); setMeta({ build: j.build, model: j.model, mode: j.mode }); } }
    catch (e) { setErr(e instanceof Error ? e.message : "The check failed."); } finally { setBusy(""); }
  }
  async function runDoc(file: File, sample: boolean) {
    setDocBusy(true); setErr(""); setDoc({ sample, state: { running: true, kind: "document", input: file.name, events: [] } });
    const upd = (f: (s: ResearchState) => ResearchState) => setDoc((d) => (d ? { ...d, state: f(d.state) } : d));
    try {
      const fd = new FormData(); fd.set("file", file); const r = await fetch("/api/research/document", { method: "POST", headers: code ? { "x-access-code": code } : {}, body: fd });
      if (!r.ok || !r.body) { const j = await r.json().catch(() => ({})); throw new Error(j.error ?? "The check failed."); }
      await readNdjson(r, (m) => { if (m.type === "event") upd((s) => ({ ...s, events: [...s.events, m.event] })); else if (m.type === "result") upd((s) => ({ ...s, running: false, result: m.result })); else if (m.type === "error") upd((s) => ({ ...s, running: false, error: { message: m.error, stage: m.stage, code: m.code } })); });
    } catch (e) { const msg = e instanceof Error ? e.message : "The check failed."; upd((s) => ({ ...s, running: false, error: { message: msg } })); setErr(msg); } finally { setDocBusy(false); }
  }
  const sum = useMemo(() => (rows?.length ? summarize(rows) : null), [rows]);
  const shown = rows?.[0]?.mode ?? mode;
  return (
    <div className="wrap dg">
      <header className="dg-head"><p className="dg-kick mono">Live check</p><h1>Try the research agent</h1>
        <p className="dg-lede">This runs the research agent on real Dutch company websites, and on a company brief, with your Claude key. It shows what happens at each step, so you can see what works and what does not. It uses your credits (about a cent per company, nothing for fetch only) and is not linked from the menu.</p></header>
      {status && !status.live && <p className="dg-warn" role="alert">Live mode is off on this site. Add your Claude key (ANTHROPIC_API_KEY) in the host settings to run the check.</p>}
      <fieldset className="dg-mode" disabled={!!busy}><legend>What to run</legend>{MODES.map((m) => <label key={m.id} className="dg-radio"><input type="radio" name="mode" checked={mode === m.id} onChange={() => pick(m.id)} /><span><b>{m.label}</b><small>{m.hint}</small></span></label>)}</fieldset>
      <fieldset className="dg-pick" disabled={!!busy}><legend>Companies to check (up to {limit})</legend>
        <div className="dg-grid">{DUTCH.map((c) => <label key={c.id} className="dg-opt"><input type="checkbox" checked={picked.includes(c.id)} disabled={!picked.includes(c.id) && picked.length >= limit} onChange={() => toggle(c.id)} /><span><b>{c.name}</b><small>{c.url.replace("https://", "")}</small></span></label>)}</div></fieldset>
      {status?.live && status.needsCode && <div className="field dg-code"><label htmlFor="dg-ac">Access code</label><input id="dg-ac" type="password" value={code} onChange={(e) => setCode(e.target.value)} autoComplete="off" /></div>}
      <div className="dg-acts"><button type="button" className="nbtn pri" disabled={!!busy || !status?.live || !picked.length} onClick={() => void run(false)}>{busy ? busy : `Check ${picked.length} ${picked.length === 1 ? "company" : "companies"}`}</button>
        <button type="button" className="nbtn" disabled={!!busy || !status?.live} onClick={() => void run(true)}>Run all {DUTCH.length} in batches of {limit}</button>{busy && <span className="nt-muted" role="status">Each batch takes up to a minute.</span>}</div>
      {err && <p className="dg-warn" role="alert">{err}</p>}
      <fieldset className="dg-doc" disabled={!!busy || docBusy}><legend>Document check</legend>
        <p className="dg-sm">Runs the agent on a company brief and checks what it found. The sample brief is a made-up Dutch manufacturer with known facts, so the result can be marked right or wrong.</p>
        <div className="dg-acts"><button type="button" className="nbtn pri" disabled={!status?.live} onClick={() => void runDoc(new File([SAMPLE_BRIEF], "veldkamp-company-brief.txt", { type: "text/plain" }), true)}>{docBusy ? "Reading the document…" : "Run on the sample brief"}</button>
          <div className="field dg-file"><label htmlFor="dg-file">Or choose your own file</label><input id="dg-file" type="file" accept=".pdf,.docx,.txt,.md" disabled={!status?.live} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void runDoc(f, false); }} /></div></div></fieldset>
      {doc && <div className="dg-docres"><ResearchPanel state={doc.state} />
        {doc.sample && doc.state.result && <section aria-labelledby="dg-chk" className="dg-chk"><h3 id="dg-chk">Checks on the sample brief</h3><ul className="dg-checks">{checkSample(doc.state.result).map((c) => <li key={c.label} className={c.ok ? "ok" : "bad"}><b>{c.ok ? "Pass" : "Fail"}</b><span>{c.label}</span><small>{c.detail}</small></li>)}</ul></section>}</div>}
      {rows && sum && (
        <section aria-labelledby="dg-r" className="dg-res"><h2 id="dg-r">Result</h2>
          <ul className="dg-sum"><li><b>{sum.reached} of {sum.n}</b> websites read</li>{shown !== "fetch" && <><li><b>{sum.ok} of {sum.reached}</b> usable</li><li><b>{sum.country} of {sum.withFields}</b> country right</li><li><b>{sum.region} of {sum.withFields}</b> region right</li><li><b>{sum.stated.toFixed(1)} of 5</b> fields quoted</li><li><b>${sum.cost.toFixed(4)}</b> average cost</li></>}{shown === "agent" && <li><b>{sum.calls.toFixed(1)}</b> model calls each</li>}<li><b>{sum.secs.toFixed(0)} s</b> average time</li></ul>
          <p className="dg-stops"><b>Where runs stopped:</b> {sum.stops.map(([k, v]) => `${k} ${v}`).join(" · ")}</p>
          <div className="dg-wrap" tabIndex={0} role="region" aria-label="Results for each company"><table className="dg-table"><caption className="sr">One row per company: what was fetched, how the run ended, and what was found. Open the steps under a company to see every step.</caption>
            <thead><tr><th scope="col">Company</th><th scope="col">Website</th><th scope="col">Outcome</th><th scope="col">Country</th><th scope="col">Region</th><th scope="col">Size</th><th scope="col">Quoted</th><th scope="col">Calls</th><th scope="col">Cost</th><th scope="col">Time</th></tr></thead>
            <tbody>{rows.flatMap((r) => [
              <tr key={r.id}><th scope="row">{r.name}</th>
                <td>{r.stage === "fetch" && !r.pages ? <span className="dg-bad">{r.code}</span> : <span>{r.pages} {r.pages === 1 ? "page" : "pages"}{r.chars ? `, ${r.chars.toLocaleString("en-GB")} characters` : ""}</span>}</td>
                <td>{r.ok ? <span className="dg-good">{r.outcome === "ok" || !r.outcome ? (shown === "fetch" ? "readable" : "ok") : `ok, ${r.outcome}`}</span> : <span className="dg-bad">{r.error}{r.code ? ` (${r.code})` : ""}</span>}</td>
                <td>{r.ok && r.country ? <>{cell(r.country)}{r.countryRight ? <small className="dg-good"> right</small> : <small className="dg-bad"> check</small>}</> : <span className="dg-na">-</span>}</td>
                <td>{r.ok && r.region ? <>{cell(r.region)}{r.regionRight ? <small className="dg-good"> right</small> : <small className="dg-bad"> check</small>}</> : <span className="dg-na">-</span>}</td>
                <td>{r.ok && r.size ? cell(r.size) : <span className="dg-na">-</span>}</td><td>{r.ok && r.country ? `${r.stated} of 5` : "-"}</td><td>{r.calls ?? (r.tokens ? 1 : "-")}</td><td>{r.costUsd !== undefined ? `$${r.costUsd.toFixed(4)}` : "-"}</td><td>{secs((r.fetchMs ?? 0) + (r.readMs ?? 0))}</td></tr>,
              ...(r.trace?.length ? [<tr key={r.id + "-steps"} className="dg-steps"><td colSpan={10}><details><summary>Steps for {r.name} ({r.trace.length})</summary>{r.hint && <p className="dg-hint">{r.hint}</p>}<ol>{r.trace.map((e, i) => <li key={i} className={e.kind}><span className="mono">{secs(e.at)}</span><span>{e.msg}</span><span className="mono">{e.code ?? ""}{e.tokens ? ` ${(e.tokens.in + e.tokens.out).toLocaleString("en-GB")} tokens` : ""}</span></li>)}</ol></details></td></tr>] : [])])}</tbody></table></div>
          <div className="dg-acts"><button type="button" className="nbtn" onClick={async () => { if (await copyText(JSON.stringify({ build: meta?.build, model: meta?.model, mode: meta?.mode, rows }, null, 2))) { setCopied(true); window.setTimeout(() => setCopied(false), 1800); } }}>{copied ? "Copied" : "Copy the results"}</button><span className="nt-muted">Build {meta?.build}, model {meta?.model}. Costs are estimates at Haiku 5.5 list prices.</span></div>
        </section>
      )}
    </div>
  );
}
