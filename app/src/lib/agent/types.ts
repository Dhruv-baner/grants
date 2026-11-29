import type { Fields } from "../profiler";
import type { Profile } from "../types";

export type FactField = "name" | "country" | "region" | "size" | "sectors" | "activities" | "signals";
export const FACT_FIELDS: FactField[] = ["name", "country", "region", "size", "sectors", "activities", "signals"];
/** One thing a page says about the company, with the words that say it. */
export interface Fact { field: FactField; value: string; quote: string; url: string; confidence: "stated" | "inferred"; }
export interface LedgerEntry { field: FactField; value: string; confidence: "stated" | "inferred" | "unknown"; sources: { url: string; quote: string }[]; conflicts: { value: string; url: string }[]; }
/** Where a run stopped. "ok" is a normal finish; the others say what went wrong or ran out. */
export type Stage = "ok" | "resolve" | "robots" | "fetch" | "thin_text" | "extract" | "budget" | "timeout" | "cancelled";
export interface Budget { maxCalls: number; maxInputTokens: number; maxMs: number; maxPages: number; }
export const DEFAULT_BUDGET: Budget = { maxCalls: 12, maxInputTokens: 40_000, maxMs: 45_000, maxPages: 7 };
export interface TraceEvent { at: number; step: string; kind: "info" | "fetch" | "extract" | "plan" | "merge" | "stop" | "error"; msg: string; ms?: number; tokens?: { in: number; out: number }; url?: string; code?: string; }
export interface Unknown { field: FactField; settle: string; }
export interface AgentResult {
  ok: boolean; stage: Stage; code?: string; hint?: string; source?: "website" | "document"; input: string; url: string; profile: Profile & { description: string; confidence: string; website?: string }; fields: Fields; ledger: LedgerEntry[]; unknown: Unknown[];
  pages: string[]; usage: { in: number; out: number; calls: number }; costUsd: number; ms: number; truncated: boolean; trace: TraceEvent[];
}
