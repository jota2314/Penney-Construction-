import type Anthropic from "@anthropic-ai/sdk";

/**
 * The assistant works through Penney's own connector, the same tools Claude uses, signed in as the person who is
 * talking. The connector checks who they are and what they may touch, so there is no second set of rules here.
 */
export type Connector = { url: string; token: string };
type Tool = { name: string; description?: string; inputSchema: Record<string, unknown> };
type Out = { content?: { type: string; text?: string; data?: string; mimeType?: string }[]; isError?: boolean };

export const connectorUrl = () => process.env.PENNEY_MCP_URL ?? "https://penney-mcp.vercel.app/mcp";

async function rpc<T>(c: Connector, method: string, params: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(c.url, {
    method: "POST", cache: "no-store", signal,
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", Authorization: `Bearer ${c.token}` },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const raw = await res.text();
  if (res.status === 401) throw new Error("Your sign-in was not accepted. Refresh the page and try again.");
  const data = raw.startsWith("{") ? raw : raw.split("\n").filter((l) => l.startsWith("data:")).pop()?.slice(5);
  let body: { result?: T; error?: { message?: string } } | null = null;
  try { body = data ? JSON.parse(data) : null; } catch { /* not an answer we know */ }
  if (body?.error) throw new Error(body.error.message ?? "It did not work.");
  if (!res.ok || !body?.result) throw new Error(`The connector did not answer (${res.status}).`);
  return body.result;
}

/** The model's API takes one schema for a list's items. A pair like [x, y] is written as a list of that kind instead. */
export function cleanSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(cleanSchema);
  if (!node || typeof node !== "object") return node;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(node)) {
    if (k === "$schema" || (k === "additionalItems" && Array.isArray((node as { items?: unknown }).items))) continue;
    out[k] = k === "items" && Array.isArray(v) ? cleanSchema(v[0] ?? {}) : cleanSchema(v);
  }
  return out;
}

let kept: { url: string; at: number; tools: Anthropic.Tool[] } | null = null;
export async function listTools(c: Connector): Promise<Anthropic.Tool[]> {
  if (kept?.url === c.url && Date.now() - kept.at < 300_000) return kept.tools;
  const { tools } = await rpc<{ tools: Tool[] }>(c, "tools/list", {}, AbortSignal.timeout(30_000));
  const clean = tools.map((t) => ({ name: t.name, description: t.description ?? t.name, input_schema: cleanSchema(t.inputSchema) as Anthropic.Tool["input_schema"] }));
  // The same order every time, so the long list is read from the model's cache.
  clean.sort((a, b) => (a.name < b.name ? -1 : 1));
  kept = { url: c.url, at: Date.now(), tools: clean };
  return clean;
}

export type Result = { ok: boolean; text: string; content: Anthropic.ToolResultBlockParam["content"]; error?: string };
export const failed = (error: string): Result => ({ ok: false, text: error, content: `Error: ${error}`, error });

const MAX_WORDS = 40_000;
const MAX_PICTURES = 1_200_000;

/** Run one tool as this person. It never throws: what went wrong is the answer. */
export async function callTool(c: Connector, name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<Result> {
  try {
    let out: Out, text: string;
    for (let tries = 0; ; tries++) {
      out = await rpc<Out>(c, "tools/call", { name, arguments: args }, signal);
      text = (out.content ?? []).map((p) => p.text ?? "").join("\n");
      // The connector checks the login before it does anything, so when only that check failed it is safe to ask again.
      if (!out.isError || tries === 2 || !/^(Error:\s*)?Could not check your Penney login\. Nothing was changed\.$/.test(text.trim())) break;
      await new Promise((r) => setTimeout(r, 700 * (tries + 1)));
    }
    let words = MAX_WORDS, pictures = MAX_PICTURES;
    const content = (out.content ?? []).map((p): Anthropic.TextBlockParam | Anthropic.ImageBlockParam => {
      if (p.type === "image" && p.data) {
        if ((pictures -= p.data.length) < 0) return { type: "text", text: "(A picture was too big to show here.)" };
        return { type: "image", source: { type: "base64", media_type: (p.mimeType ?? "image/jpeg") as "image/jpeg", data: p.data } };
      }
      const full = p.text ?? "";
      const part = full.length > words ? `${full.slice(0, words)}\n(Cut here: too long. Ask for less.)` : full;
      words = Math.max(0, words - part.length);
      return { type: "text", text: part || "(nothing)" };
    });
    if (out.isError) return { ...failed(text.replace(/^Error:\s*/, "").slice(0, 600) || "It did not work."), content };
    return { ok: true, text, content: content.length ? content : "Done." };
  } catch (e) {
    return failed(e instanceof Error && e.name !== "TimeoutError" ? e.message : "It took too long. It may still have been done.");
  }
}
