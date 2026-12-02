import Anthropic from "@anthropic-ai/sdk";
export interface LlmResult { text: string; inputTokens: number; outputTokens: number; stopReason?: string; }
/** A tool the model must call to give its answer. The API returns the call's input as structured data, so there is no JSON text to misread. */
export interface LlmTool { name: string; description?: string; schema: Record<string, unknown>; }
export interface Llm { complete(a: { system: string; user: string; task: "profile" | "brief"; maxTokens: number; tool?: LlmTool; search?: { maxUses: number } }): Promise<LlmResult>; }
export class LlmError extends Error { constructor(msg: string, public status = 502) { super(msg); } }
/** A model name for display: the technical identifier without the vendor prefix. */
export const modelLabel = (m: string) => m.replace(/^[a-z]+-/, "");
export const MODELS = { profile: process.env.GS_MODEL_PROFILE || "claude-haiku-5-5", brief: process.env.GS_MODEL_BRIEF || "claude-sonnet-5-5" };

export class AnthropicLlm implements Llm {
  private client: Anthropic;
  constructor(apiKey: string, client?: Pick<Anthropic, "messages">) { this.client = (client as Anthropic | undefined) ?? new Anthropic({ apiKey, maxRetries: 2, timeout: 60_000 }); }
  async complete({ system, user, task, maxTokens, tool, search }: Parameters<Llm["complete"]>[0]): Promise<LlmResult> {
    const base: Record<string, unknown> = { model: MODELS[task], max_tokens: maxTokens, system, messages: [{ role: "user" as const, content: user }] };
    if (search) base.tools = [{ type: "web_search_20250305", name: "web_search", max_uses: search.maxUses }];
    else if (tool) { base.tools = [{ name: tool.name, description: tool.description ?? "Report the result.", input_schema: { type: "object", ...tool.schema } }]; base.tool_choice = { type: "tool", name: tool.name }; }
    try {
      const resp = await this.client.messages.create(base as never) as { content: any[]; usage?: { input_tokens?: number; output_tokens?: number } };
      const called = tool && !search ? resp.content.find((b: any) => b.type === "tool_use") : undefined;
      let text = called ? JSON.stringify(called.input ?? {}) : resp.content.map((b: any) => (b.type === "text" ? b.text : "")).join("");
      if (search) { // the search results, as plain data: the web addresses and titles the search returned
        const results: { url: string; title: string }[] = [];
        for (const b of resp.content as any[]) if (b.type === "web_search_tool_result") { if (Array.isArray(b.content)) { for (const r of b.content) if (r?.url) results.push({ url: String(r.url), title: String(r.title ?? "") }); } else if (b.content?.type === "web_search_tool_result_error") throw new LlmError(`The web search failed (${b.content.error_code ?? "error"}).`); }
        text = JSON.stringify({ results });
      }
      return { text, inputTokens: resp.usage?.input_tokens ?? 0, outputTokens: resp.usage?.output_tokens ?? 0, stopReason: String((resp as { stop_reason?: string }).stop_reason ?? "") };
    } catch (e: any) {
      if (e instanceof LlmError) throw e; // a reason we already put into words
      const s = Number(e?.status) || 502;
      throw new LlmError(s === 401 || s === 403 ? "The AI provider rejected the server's credentials." : s === 429 ? "The AI provider is rate limiting; try again shortly." : s === 400 ? "The AI provider rejected the request (check model settings)." : "The AI provider is unavailable.", s === 429 ? 429 : 502);
    }
  }
}
