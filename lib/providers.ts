// Model providers. Detects provider from API key prefix, lists models,
// and runs chat completions — both regular and streaming-with-tools.
import { env } from "./env";
import type { Tool } from "./tools";

export type ProviderId = "openrouter" | "openai" | "anthropic" | "groq" | "ollama";

export interface ProviderInfo {
  id: ProviderId;
  label: string;
  keyPrefixes: string[];
  docsUrl: string;
  defaultBaseUrl: string;
}

export const PROVIDERS: Record<ProviderId, ProviderInfo> = {
  openrouter: { id: "openrouter", label: "OpenRouter", keyPrefixes: ["sk-or-"], docsUrl: "https://openrouter.ai/keys", defaultBaseUrl: "https://openrouter.ai/api/v1" },
  openai:     { id: "openai",     label: "OpenAI",     keyPrefixes: ["sk-proj-", "sk-"], docsUrl: "https://platform.openai.com/api-keys", defaultBaseUrl: "https://api.openai.com/v1" },
  anthropic:  { id: "anthropic",  label: "Anthropic",  keyPrefixes: ["sk-ant-"], docsUrl: "https://console.anthropic.com/settings/keys", defaultBaseUrl: "https://api.anthropic.com/v1" },
  groq:       { id: "groq",       label: "Groq",       keyPrefixes: ["gsk_"],    docsUrl: "https://console.groq.com/keys", defaultBaseUrl: "https://api.groq.com/openai/v1" },
  ollama:     { id: "ollama",     label: "Ollama (local)", keyPrefixes: ["ollama"], docsUrl: "https://ollama.com", defaultBaseUrl: (env.OLLAMA_URL || "http://localhost:11434") + "/v1" },
};

export function detectProviderFromKey(key: string): ProviderId | null {
  const k = key.trim();
  if (!k) return null;
  if (k === "ollama" || k.startsWith("ollama:")) return "ollama";
  if (PROVIDERS.openrouter.keyPrefixes.some(p => k.startsWith(p))) return "openrouter";
  if (PROVIDERS.anthropic.keyPrefixes.some(p => k.startsWith(p))) return "anthropic";
  if (PROVIDERS.groq.keyPrefixes.some(p => k.startsWith(p))) return "groq";
  if (PROVIDERS.openai.keyPrefixes.some(p => k.startsWith(p))) return "openai";
  return null;
}

export function maskKey(key: string) {
  const k = key.trim();
  if (k.length <= 8) return "•".repeat(k.length);
  return k.slice(0, 4) + "•".repeat(Math.max(4, k.length - 8)) + k.slice(-4);
}

export const FALLBACK_MODELS: Record<ProviderId, string[]> = {
  openrouter: [
    "anthropic/claude-3.5-sonnet", "anthropic/claude-3.5-haiku",
    "openai/gpt-4o", "openai/gpt-4o-mini",
    "google/gemini-pro-1.5",
    "meta-llama/llama-3.1-70b-instruct",
    "mistralai/mistral-large",
    "qwen/qwen-2.5-72b-instruct",
    "deepseek/deepseek-chat",
  ],
  openai: ["gpt-4o", "gpt-4o-mini", "gpt-4-turbo", "o1-mini", "o1-preview"],
  anthropic: ["claude-3-5-sonnet-latest", "claude-3-5-haiku-latest", "claude-3-opus-latest"],
  groq: ["llama-3.3-70b-versatile", "llama-3.1-8b-instant", "mixtral-8x7b-32768", "gemma2-9b-it"],
  ollama: ["llama3.2", "qwen2.5", "mistral", "phi3"],
};

async function fetchWithTimeout(url: string, init: RequestInit, ms = 15_000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try { return await fetch(url, { ...init, signal: ctl.signal }); }
  finally { clearTimeout(t); }
}

export async function fetchModels(provider: ProviderId, key: string): Promise<string[]> {
  try {
    if (provider === "openrouter") {
      const r = await fetchWithTimeout("https://openrouter.ai/api/v1/models", { headers: { Authorization: `Bearer ${key}` } });
      if (!r.ok) throw new Error(`${r.status}`);
      const j = await r.json();
      return (j.data || []).map((m: any) => m.id).sort();
    }
    if (provider === "openai") {
      const r = await fetchWithTimeout("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${key}` } });
      if (!r.ok) throw new Error(`${r.status}`);
      const j = await r.json();
      return (j.data || []).map((m: any) => m.id).filter((id: string) => /gpt|o1|o3|chat/i.test(id)).sort();
    }
    if (provider === "groq") {
      const r = await fetchWithTimeout("https://api.groq.com/openai/v1/models", { headers: { Authorization: `Bearer ${key}` } });
      if (!r.ok) throw new Error(`${r.status}`);
      const j = await r.json();
      return (j.data || []).map((m: any) => m.id).sort();
    }
    if (provider === "anthropic") return FALLBACK_MODELS.anthropic;
    if (provider === "ollama") {
      const base = env.OLLAMA_URL || "http://localhost:11434";
      const r = await fetchWithTimeout(`${base}/api/tags`, {});
      if (!r.ok) throw new Error(`${r.status}`);
      const j = await r.json();
      return (j.models || []).map((m: any) => m.name).sort();
    }
  } catch {
    // fall through
  }
  return FALLBACK_MODELS[provider];
}

// ─── Non-streaming completion (used by automations / skills) ───
export async function chatComplete(opts: {
  provider: ProviderId;
  key: string;
  model: string;
  messages: { role: string; content: string }[];
}): Promise<string> {
  const { provider, key, model, messages } = opts;
  const base = PROVIDERS[provider].defaultBaseUrl;
  const TIMEOUT = 60_000;

  if (provider === "anthropic") {
    const sys = messages.find(m => m.role === "system")?.content;
    const rest = messages.filter(m => m.role !== "system").map(m => ({
      role: m.role === "assistant" ? "assistant" : "user",
      content: m.content,
    }));
    const r = await fetchWithTimeout(`${base}/messages`, {
      method: "POST",
      headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify({ model, max_tokens: 2048, system: sys, messages: rest }),
    }, TIMEOUT);
    if (!r.ok) throw new Error(`Anthropic ${r.status}: ${await r.text()}`);
    const j = await r.json();
    return j.content?.[0]?.text ?? "";
  }

  const r = await fetchWithTimeout(`${base}/chat/completions`, {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "content-type": "application/json" },
    body: JSON.stringify({ model, messages, temperature: 0.7 }),
  }, TIMEOUT);
  if (!r.ok) throw new Error(`${provider} ${r.status}: ${await r.text()}`);
  const j = await r.json();
  return j.choices?.[0]?.message?.content ?? "";
}

// ─── Streaming events emitted to the UI ───
export type StreamEvent =
  | { type: "token"; text: string }
  | { type: "tool_call"; id: string; name: string; args: Record<string, any> }
  | { type: "tool_result"; id: string; ok: boolean; output: any; error?: string; ms: number }
  | { type: "done"; finalText: string }
  | { type: "error"; message: string };

interface StreamOpts {
  provider: ProviderId;
  key: string;
  model: string;
  messages: { role: string; content: string }[];
  tools: Tool[];
  /** Called when the model wants to use a tool. Resolved tool output is fed back into the loop. */
  onToolCall: (id: string, name: string, args: Record<string, any>) => Promise<{ ok: boolean; output: any; error?: string; ms: number }>;
  maxToolIterations?: number;
}

/**
 * Unified streaming + tool-calling generator. Yields StreamEvents.
 * Internally it handles up to N rounds of model→tool→model interactions.
 */
export async function* streamChat(opts: StreamOpts): AsyncGenerator<StreamEvent> {
  const maxIter = opts.maxToolIterations ?? 6;
  try {
    if (opts.provider === "anthropic") {
      yield* anthropicStreamLoop(opts, maxIter);
    } else {
      yield* openaiStreamLoop(opts, maxIter);
    }
  } catch (e: any) {
    yield { type: "error", message: e?.message || String(e) };
  }
}

// ───── OpenAI-compatible streaming (openrouter / openai / groq / ollama) ─────
async function* openaiStreamLoop(opts: StreamOpts, maxIter: number): AsyncGenerator<StreamEvent> {
  const base = PROVIDERS[opts.provider].defaultBaseUrl;
  // Working message log including all turns and tool results
  let messages: any[] = opts.messages.map(m => ({ role: m.role, content: m.content }));
  let finalText = "";

  for (let iter = 0; iter < maxIter; iter++) {
    const body: any = {
      model: opts.model,
      messages,
      stream: true,
      temperature: 0.7,
    };
    if (opts.tools.length > 0) {
      body.tools = opts.tools.map(t => ({
        type: "function",
        function: { name: t.name, description: t.description, parameters: t.parameters },
      }));
      body.tool_choice = "auto";
    }

    const r = await fetch(`${base}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${opts.key}`, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok || !r.body) throw new Error(`${opts.provider} ${r.status}: ${await r.text().catch(() => "")}`);

    let assistantText = "";
    // Aggregate tool calls by index since deltas arrive piece by piece
    const pendingCalls: Record<number, { id: string; name: string; args: string }> = {};

    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const raw of lines) {
        const line = raw.trim();
        if (!line.startsWith("data:")) continue;
        const data = line.slice(5).trim();
        if (data === "[DONE]") continue;
        let chunk: any;
        try { chunk = JSON.parse(data); } catch { continue; }
        const delta = chunk.choices?.[0]?.delta;
        if (!delta) continue;
        if (typeof delta.content === "string" && delta.content.length > 0) {
          assistantText += delta.content;
          yield { type: "token", text: delta.content };
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const tc of delta.tool_calls) {
            const idx = tc.index ?? 0;
            const slot = (pendingCalls[idx] ||= { id: "", name: "", args: "" });
            if (tc.id) slot.id = tc.id;
            if (tc.function?.name) slot.name += tc.function.name;
            if (tc.function?.arguments) slot.args += tc.function.arguments;
          }
        }
      }
    }

    const toolCalls = Object.values(pendingCalls).filter(c => c.name);

    if (toolCalls.length === 0) {
      // Plain assistant turn → we're done
      finalText = assistantText;
      yield { type: "done", finalText };
      return;
    }

    // Record assistant turn with tool calls
    messages.push({
      role: "assistant",
      content: assistantText || null,
      tool_calls: toolCalls.map(c => ({
        id: c.id || `call_${Math.random().toString(36).slice(2)}`,
        type: "function",
        function: { name: c.name, arguments: c.args || "{}" },
      })),
    });

    // Run each tool and feed back
    for (const call of toolCalls) {
      let args: Record<string, any> = {};
      try { args = JSON.parse(call.args || "{}"); } catch {}
      yield { type: "tool_call", id: call.id, name: call.name, args };
      const result = await opts.onToolCall(call.id, call.name, args);
      yield { type: "tool_result", id: call.id, ok: result.ok, output: result.output, error: result.error, ms: result.ms };
      messages.push({
        role: "tool",
        tool_call_id: call.id || `call_${Math.random().toString(36).slice(2)}`,
        content: JSON.stringify(result.ok ? result.output : { error: result.error }).slice(0, 8000),
      });
    }
    // loop: model can now answer with the tool results
  }
  // Hit the iteration cap — emit whatever we have
  yield { type: "done", finalText: finalText || "[max tool iterations reached]" };
}

// ───── Anthropic streaming (different protocol but same event surface) ─────
async function* anthropicStreamLoop(opts: StreamOpts, maxIter: number): AsyncGenerator<StreamEvent> {
  const base = PROVIDERS.anthropic.defaultBaseUrl;
  const sys = opts.messages.find(m => m.role === "system")?.content;
  // Anthropic uses its own message shape; content can be a list of blocks
  let messages: any[] = opts.messages
    .filter(m => m.role !== "system")
    .map(m => ({ role: m.role === "assistant" ? "assistant" : "user", content: m.content }));
  let finalText = "";

  for (let iter = 0; iter < maxIter; iter++) {
    const body: any = {
      model: opts.model,
      max_tokens: 2048,
      system: sys,
      messages,
      stream: true,
    };
    if (opts.tools.length > 0) {
      body.tools = opts.tools.map(t => ({
        name: t.name,
        description: t.description,
        input_schema: t.parameters,
      }));
    }

    const r = await fetch(`${base}/messages`, {
      method: "POST",
      headers: { "x-api-key": opts.key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    if (!r.ok || !r.body) throw new Error(`Anthropic ${r.status}: ${await r.text().catch(() => "")}`);

    let assistantText = "";
    // Build content blocks (text and tool_use) as they stream
    const blocks: any[] = [];
    let stopReason: string | null = null;

    const reader = r.body.getReader();
    const decoder = new TextDecoder();
    let buf = "";
    let currentEvent = "";
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() || "";
      for (const raw of lines) {
        if (raw.startsWith("event:")) { currentEvent = raw.slice(6).trim(); continue; }
        if (!raw.startsWith("data:")) continue;
        const data = raw.slice(5).trim();
        if (!data) continue;
        let evt: any;
        try { evt = JSON.parse(data); } catch { continue; }
        if (currentEvent === "content_block_start") {
          blocks[evt.index] = JSON.parse(JSON.stringify(evt.content_block));
          if (blocks[evt.index].type === "tool_use") blocks[evt.index].input = "";
        } else if (currentEvent === "content_block_delta") {
          const b = blocks[evt.index];
          if (!b) continue;
          if (evt.delta.type === "text_delta") {
            b.text = (b.text || "") + evt.delta.text;
            assistantText += evt.delta.text;
            yield { type: "token", text: evt.delta.text };
          } else if (evt.delta.type === "input_json_delta") {
            b.input += evt.delta.partial_json || "";
          }
        } else if (currentEvent === "message_delta") {
          if (evt.delta?.stop_reason) stopReason = evt.delta.stop_reason;
        }
      }
    }

    // Materialize any tool_use blocks
    const toolUses = blocks
      .filter(Boolean)
      .filter(b => b.type === "tool_use")
      .map(b => ({ id: b.id, name: b.name, input: (() => { try { return JSON.parse(b.input || "{}"); } catch { return {}; } })() }));

    if (stopReason !== "tool_use" || toolUses.length === 0) {
      finalText = assistantText;
      yield { type: "done", finalText };
      return;
    }

    // Add the assistant turn (with both text + tool_use blocks) to history
    messages.push({
      role: "assistant",
      content: blocks.filter(Boolean).map(b => {
        if (b.type === "text") return { type: "text", text: b.text || "" };
        if (b.type === "tool_use") return { type: "tool_use", id: b.id, name: b.name, input: (() => { try { return JSON.parse(b.input || "{}"); } catch { return {}; } })() };
        return b;
      }),
    });

    // Run each tool and feed back as user message with tool_result blocks
    const toolResultBlocks: any[] = [];
    for (const tu of toolUses) {
      yield { type: "tool_call", id: tu.id, name: tu.name, args: tu.input };
      const res = await opts.onToolCall(tu.id, tu.name, tu.input);
      yield { type: "tool_result", id: tu.id, ok: res.ok, output: res.output, error: res.error, ms: res.ms };
      toolResultBlocks.push({
        type: "tool_result",
        tool_use_id: tu.id,
        content: JSON.stringify(res.ok ? res.output : { error: res.error }).slice(0, 8000),
        is_error: !res.ok,
      });
    }
    messages.push({ role: "user", content: toolResultBlocks });
  }
  yield { type: "done", finalText: finalText || "[max tool iterations reached]" };
}
