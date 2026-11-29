// Reads pages for the agent: robots.txt once per site, links listed with their anchor text, PDFs reduced to the sentences that matter.
import { extractDocumentText } from "../document";
import { type Getter, type LinkInfo, classify, extractText, listLinks, robotsAllows, SiteError } from "../site";
import { UnsafeUrl } from "../ssrf";

export type PdfGetter = (url: string) => Promise<{ bytes: Uint8Array; finalUrl: string }>;
export interface Page { url: string; text: string; links: LinkInfo[]; kind: "html" | "pdf"; ms: number; }
const KEY = /employ|fte\b|staff|workforce|headcount|medewerkers|werknemers|mitarbeiter|headquarter|head office|based in|located in|established|founded|gevestigd|hoofdkantoor|opgericht|turnover|omzet|revenue|segment|activities|business/i;
/** A long report cut down to its first lines and the sentences that mention people, places, size or business, so it fits a small model call. */
export function salient(text: string, max = 6000): string {
  const flat = text.replace(/\s+/g, " ").trim(); const head = flat.slice(0, 1500); const rest = flat.slice(1500).split(/(?<=[.!?])\s+/).filter((s) => KEY.test(s) && s.length < 400);
  const out: string[] = [head]; let n = head.length; for (const s of rest) { if (n + s.length > max) break; out.push(s); n += s.length + 1; } return out.join(" ");
}
export class SiteReader {
  private robots = new Map<string, Promise<string | null>>();
  constructor(private get: Getter, private getPdf?: PdfGetter) {}
  private robotsOf(t: URL) { const k = `${t.protocol}//${t.host}`; let p = this.robots.get(k); if (!p) { p = this.get(`${k}/robots.txt`).then((r) => r.text as string | null, (e) => { if (e instanceof UnsafeUrl) throw e; return null; }); this.robots.set(k, p); } return p; }
  async allowed(url: string) { const t = new URL(url); const txt = await this.robotsOf(t); return txt === null ? true : robotsAllows(txt, t.pathname + t.search); }
  async html(url: string): Promise<Page> {
    const t0 = Date.now(); if (!(await this.allowed(url))) throw new SiteError("robots", "robots.txt disallows fetching this page");
    let r; try { r = await this.get(url); } catch (e) { throw e instanceof UnsafeUrl ? e : classify(e); }
    return { url: r.finalUrl, text: extractText(r.text), links: listLinks(r.text, r.finalUrl), kind: "html", ms: Date.now() - t0 };
  }
  async pdf(url: string): Promise<Page> {
    const t0 = Date.now(); if (!this.getPdf) throw new SiteError("not_html", "reading PDFs is not available here"); if (!(await this.allowed(url))) throw new SiteError("robots", "robots.txt disallows fetching this document");
    let r; try { r = await this.getPdf(url); } catch (e) { throw e instanceof UnsafeUrl ? e : classify(e); }
    let text; try { text = (await extractDocumentText("report.pdf", r.bytes)).text; } catch (e) { throw new SiteError("not_html", e instanceof Error ? e.message : "the document could not be read"); }
    return { url: r.finalUrl, text: salient(text), links: [], kind: "pdf", ms: Date.now() - t0 };
  }
}
