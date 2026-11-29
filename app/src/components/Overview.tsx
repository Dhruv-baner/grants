"use client";
import { useEffect, useMemo, useState } from "react";
import type { Brief, BriefItem } from "@/lib/explainer";
import { type GrantNote, type Overview as Ov, quickOverview } from "@/lib/overview";
import { summarise, type Check } from "@/lib/screen/eligibility";
import type { Profile } from "@/lib/types";
import { clean, fmtDate } from "@/lib/ui";
import EligibilityChips from "./Eligibility";

const DAY = 86_400_000;
const host = (u: string) => { try { return new URL(u).host.replace(/^www\./, ""); } catch { return u; } };
const first = (s: string, n: number) => { const t = clean(s).replace(/\s+/g, " ").trim(); const one = t.split(/(?<=[.;])\s/)[0] ?? t; const tidy = one.replace(/[;,:\s]+$/, ""); return tidy.length > n ? tidy.slice(0, n - 1).trimEnd() + "…" : tidy; };
/** When a programme can be applied to, in a few words. */
function timing(m: BriefItem, now: number): { label: string; soon: boolean } {
  if (/^\d{4}-\d{2}-\d{2}$/.test(m.next_deadline)) { const d = Math.ceil((Date.parse(m.next_deadline + "T00:00:00Z") - now) / DAY); return d < 0 ? { label: `Closed ${fmtDate(m.next_deadline)}`, soon: false } : { label: `Closes ${fmtDate(m.next_deadline)} · ${d === 0 ? "today" : d === 1 ? "1 day" : `${d} days`}`, soon: d <= 45 }; }
  return { label: ({ open: "Open, no fixed deadline", rolling: "Rolling intake", opening_soon: "Opening soon", between_rounds: "Between rounds", paused: "Paused" } as Record<string, string>)[m.status_clean] ?? "Timing to confirm", soon: false };
}
function Card({ m, i, open, onToggle, checks, note, now, onOpen, onAsk }: { m: BriefItem; i: number; open: boolean; onToggle: () => void; checks: Check[]; note?: GrantNote; now: number; onOpen: (id: string) => void; onAsk: (id: string) => void }) {
  const s = summarise(checks), t = timing(m, now), why = note?.why ?? m.why_it_fits, benefit = first(m.key_terms.funding_rate ?? "", 110) || m.type_group, kind = m.type_group.replace(/\s*\(.*\)/, "");
  const label = s.headline === "clear" ? "All checks clear" : s.headline === "blocked" ? `${s.fail} blocked` : `${s.unknown} to confirm`;
  return (
    <li className={"ov-card " + s.headline + (open ? " open" : "")} data-id={m.scheme_id}>
      <button type="button" className="ov-head" aria-expanded={open} aria-controls={`ov-b-${m.scheme_id}`} onClick={onToggle}>
        <span className="ov-n mono" aria-hidden="true">{String(i + 1).padStart(2, "0")}</span>
        <span className="ov-main">
          <span className="ov-t"><b>{m.name}</b><span className="ov-chips"><span className="ov-chip mono">{kind}</span><span className={"ov-chip mono" + (t.soon ? " soon" : "")}>{t.label}</span></span></span>
          <span className="ov-benefit">{benefit}</span>
          <span className="ov-why">{note?.hook && <em className="ov-hook">{note.hook}</em>}{why}</span>
        </span>
        <span className="ov-side"><span className={"ov-pill " + s.headline}>{label}</span>
          <span className="ov-bar" role="img" aria-label={`${s.pass} clear, ${s.unknown} to confirm, ${s.fail} blocked`}><i className="p" style={{ flexGrow: s.pass }} /><i className="u" style={{ flexGrow: s.unknown }} /><i className="f" style={{ flexGrow: s.fail }} /></span>
          <span className="ov-chev" aria-hidden="true" /></span>
      </button>
      {open && <div className="ov-body" id={`ov-b-${m.scheme_id}`}>
        <div className="ov-grid">
          <div><h4>Why it fits</h4><p>{why}</p>{m.watch_outs.length > 0 && <><h4>Watch out</h4><ul>{m.watch_outs.slice(0, 3).map((w) => <li key={w}>{clean(w)}</li>)}</ul></>}</div>
          <div><h4>The money</h4><p>{first(m.key_terms.funding_rate ?? "", 260) || "Not stated in the data."}</p>{clean(m.key_terms.caps ?? "") && <p className="ov-sub">Caps: {first(m.key_terms.caps, 200)}</p>}<h4>Timing</h4><p>{t.label}{clean(m.key_terms.window ?? "") ? `. ${first(m.key_terms.window, 160)}` : ""}</p></div>
        </div>
        <EligibilityChips checks={checks} />
        {m.questions.length > 0 && <><h4>Ask the company</h4><ul>{m.questions.slice(0, 3).map((q) => <li key={q}>{q}</li>)}</ul></>}
        {m.sources.length > 0 && <p className="ov-src"><span className="mono">Sources</span>{m.sources.slice(0, 3).map((x) => <a key={x.url} href={x.url} target="_blank" rel="noopener noreferrer">{host(x.url)}</a>)}</p>}
        <div className="ov-row"><button type="button" className="ov-act" onClick={() => onOpen(m.scheme_id)}>Full details</button><button type="button" className="ov-act" onClick={() => onAsk(m.scheme_id)}>Ask the grantbot about it</button></div>
      </div>}
    </li>
  );
}
/** A company overview and the key grants as expandable cards. The overview is instant and rule-based, and Claude's version replaces it when it arrives (after a research, or on request). */
export default function Overview({ profile, brief, checks, live, code, autoKey, onOpen, onAsk }: { profile: Profile; brief: Brief; checks: Record<string, Check[]>; live: boolean; code: string; autoKey: number; onOpen: (id: string) => void; onAsk: (id: string) => void }) {
  const top = brief.matches.slice(0, 6); const [now] = useState(() => Date.now()); const [open, setOpen] = useState<string[]>([]); const [busy, setBusy] = useState(false); const [err, setErr] = useState("");
  const [ai, setAi] = useState<{ key: string; overview: Partial<Ov>; grants: Record<string, GrantNote>; notes: string[] } | null>(null);
  const key = useMemo(() => JSON.stringify([profile.country, profile.region, profile.size, profile.sectors, profile.signals, profile.description, top.map((m) => m.scheme_id)]), [profile, top]);
  const quick = useMemo(() => quickOverview(profile, top), [profile, top]); const stale = !!ai && ai.key !== key;
  const o: Ov = { headline: ai?.overview.headline ?? quick.headline, summary: ai?.overview.summary ?? quick.summary, strengths: ai?.overview.strengths ?? quick.strengths, watchouts: ai?.overview.watchouts ?? quick.watchouts, next_step: ai?.overview.next_step ?? quick.next_step };
  const fromAi = !!ai && Object.keys(ai.overview).length > 0;
  async function write() {
    setBusy(true); setErr("");
    try { const r = await fetch("/api/overview", { method: "POST", headers: { "content-type": "application/json", ...(code ? { "x-access-code": code } : {}) }, body: JSON.stringify({ profile }) }); const j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.error || `Request failed (${r.status})`); setAi({ key, overview: j.overview ?? {}, grants: j.grants ?? {}, notes: j.notes ?? [] }); }
    catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (autoKey > 0 && live && top.length) void write(); }, [autoKey]);
  const toggle = (id: string) => setOpen((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])); const allOpen = top.length > 0 && top.every((m) => open.includes(m.scheme_id));
  const chips = [profile.region ? `${profile.region}, ${profile.country}` : profile.country, profile.size && profile.size !== "unknown" ? profile.size : "", ...(profile.sectors ?? [])].filter(Boolean);
  return (
    <section className="ov noprint" aria-labelledby="ov-h">
      <div className="ov-hero">
        <div className="ov-top"><span className="ov-badge mono"><i className="ov-spark" aria-hidden="true" />{fromAi ? "Written by Claude" : "Quick summary"}</span>{stale && <span className="ov-stale mono">Profile changed since this was written</span>}</div>
        <h2 id="ov-h">{o.headline}</h2>
        {busy ? <div className="ov-skel" role="status" aria-label="Claude is writing"><i /><i /><i /></div> : <p className="ov-sum">{o.summary}</p>}
        <p className="ov-tags">{chips.map((c) => <span key={c} className="ov-tag mono">{c}</span>)}</p>
        <div className="ov-cols"><div><h3>Looks promising</h3><ul>{(o.strengths.length ? o.strengths : ["Nothing specific given yet"]).map((x) => <li key={x}>{x}</li>)}</ul></div><div><h3>To confirm</h3><ul>{o.watchouts.map((x) => <li key={x}>{x}</li>)}</ul></div></div>
        <p className="ov-next"><b className="mono">Next step</b>{o.next_step}</p>
        <div className="ov-acts">
          {live ? <button type="button" className="ov-btn" disabled={busy || !top.length} onClick={() => void write()}>{busy ? "Claude is writing…" : !ai ? "Write the overview with Claude" : stale ? "Rewrite for the changed profile" : "Rewrite"}</button> : <span className="ov-hint">Add a Claude key to have Claude write this overview and an angle for each grant.</span>}
          {ai && ai.notes.length > 0 && <details className="ov-notes"><summary>Checks ({ai.notes.length})</summary><ul>{ai.notes.map((n) => <li key={n}>{n}</li>)}</ul></details>}
        </div>
        <div aria-live="polite">{err && <p className="ov-err" role="alert">{err} The quick summary stays.</p>}</div>
      </div>
      <div className="ov-gh"><h2>Key grants</h2><span className="mono">{top.length ? `Top ${top.length} of ${brief.matches.length}. Open one for the detail.` : "No programme passes the rules yet"}</span>{top.length > 1 && <button type="button" className="ov-link" onClick={() => setOpen(allOpen ? [] : top.map((m) => m.scheme_id))}>{allOpen ? "Collapse all" : "Expand all"}</button>}</div>
      {top.length > 0 && <ol className="ov-list">{top.map((m, i) => <Card key={m.scheme_id} m={m} i={i} open={open.includes(m.scheme_id)} onToggle={() => toggle(m.scheme_id)} checks={checks[m.scheme_id] ?? []} note={ai?.grants[m.scheme_id]} now={now} onOpen={onOpen} onAsk={onAsk} />)}</ol>}
    </section>
  );
}
