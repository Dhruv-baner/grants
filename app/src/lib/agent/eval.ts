// How a set of runs is summed up. Used by the live check page and by the command-line eval, so they always agree. Client-safe: types only.
import type { Row } from "../diagnostics";
export interface Summary { n: number; reached: number; ok: number; country: number; withFields: number; region: number; stated: number; cost: number; secs: number; calls: number; stops: [string, number][]; }
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
export function summarize(rows: Row[]): Summary {
  const ok = rows.filter((r) => r.ok), withFields = ok.filter((r) => r.country), stops = new Map<string, number>();
  for (const r of rows) { const k = r.outcome ?? (r.ok ? "ok" : r.code ?? "failed"); stops.set(k, (stops.get(k) ?? 0) + 1); }
  return { n: rows.length, reached: rows.filter((r) => r.stage !== "fetch").length, ok: ok.length, country: ok.filter((r) => r.countryRight).length, withFields: withFields.length, region: ok.filter((r) => r.regionRight).length, stated: avg(withFields.map((r) => r.stated ?? 0)),
    cost: avg(rows.filter((r) => r.costUsd !== undefined).map((r) => r.costUsd ?? 0)), secs: avg(rows.map((r) => ((r.fetchMs ?? 0) + (r.readMs ?? 0)) / 1000)), calls: avg(rows.filter((r) => r.calls !== undefined).map((r) => r.calls ?? 0)), stops: [...stops.entries()].sort((a, b) => b[1] - a[1]) };
}
