// Reads the JSON object in a model reply, however the reply is wrapped or cut off. Used for every reply that is expected to be JSON.
/** The first complete top-level object in the text, or null when it never closes (a reply that was cut off). */
function balanced(s: string): string | null {
  let depth = 0, inStr = false, esc = false;
  for (let i = 0; i < s.length; i++) { const c = s[i]; if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === "{") depth++; else if (c === "}" && --depth === 0) return s.slice(0, i + 1); }
  return null;
}
/** A line break or tab inside a quoted string is not valid JSON, and a model sometimes leaves one in a quote. */
function fixStrings(s: string): string {
  let out = "", inStr = false, esc = false;
  for (const c of s) { if (inStr) { if (esc) { esc = false; out += c; } else if (c === "\\") { esc = true; out += c; } else if (c === '"') { inStr = false; out += c; } else out += c === "\n" || c === "\r" || c === "\t" ? " " : c; } else { if (c === '"') inStr = true; out += c; } }
  return out;
}
/** A reply that stopped part-way: cut back to the last complete item and close what is open, so the finished items can still be checked and used. */
function closeJson(s: string): string | null {
  let inStr = false, esc = false; const stack: string[] = [], cuts: { i: number; closers: string }[] = [];
  for (let i = 0; i < s.length; i++) { const c = s[i]; if (inStr) { if (esc) esc = false; else if (c === "\\") esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true; else if (c === "{") stack.push("}"); else if (c === "[") stack.push("]"); else if (c === "}" || c === "]") stack.pop(); else if (c === ",") cuts.push({ i, closers: [...stack].reverse().join("") }); }
  const tries: string[] = []; if (!inStr) tries.push(s.replace(/[\s,]+$/, "") + [...stack].reverse().join(""));
  for (let k = cuts.length - 1; k >= 0 && tries.length < 80; k--) tries.push(s.slice(0, cuts[k].i) + cuts[k].closers);
  for (const t of tries) { try { const v = JSON.parse(t); if (v && typeof v === "object" && !Array.isArray(v)) return t; } catch { /* try the next cut */ } }
  return null;
}
const asObject = (x: string): Record<string, unknown> | null => { try { const v = JSON.parse(x); return v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length > 0 ? (v as Record<string, unknown>) : null; } catch { return null; } };
/** Reads the JSON object in a model reply, whatever surrounds it: fences, a lead-in, trailing notes, trailing commas, a stray line break, or a reply cut off part-way. */
export function parseJson(text: string): Record<string, unknown> | null {
  const t = text.replace(/```(?:json)?/gi, ""); const a = t.indexOf("{"); if (a < 0) return null;
  const rest = t.slice(a), b = t.lastIndexOf("}"), base = balanced(rest) ?? (b > a ? t.slice(a, b + 1) : rest);
  for (const x of [base, fixStrings(base), fixStrings(base).replace(/,\s*([}\]])/g, "$1")]) { const v = asObject(x); if (v) return v; }
  const c = closeJson(fixStrings(rest)); return c ? asObject(c) : null;
}
