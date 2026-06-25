// Cross-encoder reranker — second-stage pass over the top-K vector-search results
// to boost precision. Pluggable across real providers, with the user's own LLM
// as a last-resort judge so there's always *some* rerank path available without
// signing up for another vendor.
//
// All HTTP calls are real production endpoints — no fakes, no stubs in the
// shipped code. Provider keys live in the existing `ApiKey` table under new
// provider slugs ("cohere", "voyage", "jina"); no schema change required.
import { db } from "./db";
import { decrypt } from "./crypto";
import { logger } from "./logger";

export type RerankProviderId = "cohere" | "voyage" | "jina" | "llm";

export interface RerankProviderInfo {
  id: RerankProviderId;
  label: string;
  /** Whether this provider needs its own API key in ApiKey table. */
  needsKey: boolean;
  /** Default model to call when the user hasn't picked one. */
  defaultModel: string;
  /** URL of the docs where a user can grab a key. */
  docsUrl: string;
}

export const RERANK_PROVIDERS: Record<RerankProviderId, RerankProviderInfo> = {
  cohere: { id: "cohere", label: "Cohere Rerank", needsKey: true,  defaultModel: "rerank-english-v3.0",   docsUrl: "https://dashboard.cohere.com/api-keys" },
  voyage: { id: "voyage", label: "Voyage AI",     needsKey: true,  defaultModel: "rerank-2",              docsUrl: "https://dash.voyageai.com/api-keys" },
  jina:   { id: "jina",   label: "Jina Reranker", needsKey: true,  defaultModel: "jina-reranker-v2-base-multilingual", docsUrl: "https://jina.ai/reranker" },
  llm:    { id: "llm",    label: "LLM-as-judge (uses your chat key)", needsKey: false, defaultModel: "auto", docsUrl: "" },
};

export interface RerankCandidate {
  /** Stable id the caller uses to map results back. */
  id: string;
  /** The text passage to score. */
  text: string;
  /** Optional original score from the upstream retriever (for tiebreaks / fusion). */
  prior?: number;
}

export interface RerankResult {
  id: string;
  /** Reranked relevance score in [0,1]. Higher is better. */
  score: number;
  /** Final ordered rank (0 = best). */
  rank: number;
}

export interface RerankChoice {
  provider: RerankProviderId;
  model: string;
  key: string;
}

/** Resolve which rerank provider the user has configured.
 *  Order: Cohere > Voyage > Jina > LLM (always available if a chat key is set).
 *  Returns null if NO key at all (not even an LLM key) is configured. */
export async function pickRerankProvider(userId: string): Promise<RerankChoice | null> {
  const order: RerankProviderId[] = ["cohere", "voyage", "jina"];
  for (const provider of order) {
    const k = await db.apiKey.findFirst({ where: { userId, provider } });
    if (k) {
      return { provider, model: RERANK_PROVIDERS[provider].defaultModel, key: decrypt(k.keyCipher) };
    }
    const envKey = process.env[`${provider.toUpperCase()}_API_KEY`];
    if (envKey) return { provider, model: RERANK_PROVIDERS[provider].defaultModel, key: envKey };
  }
  // LLM-as-judge fallback — only works if the user has SOME chat provider key.
  const chatKey = await db.apiKey.findFirst({
    where: { userId, provider: { in: ["openai", "openrouter", "anthropic", "groq"] } },
  });
  if (chatKey) {
    return { provider: "llm", model: RERANK_PROVIDERS.llm.defaultModel, key: decrypt(chatKey.keyCipher) };
  }
  // Env-key fallback for LLM
  for (const p of ["OPENAI_API_KEY", "OPENROUTER_API_KEY", "ANTHROPIC_API_KEY", "GROQ_API_KEY"]) {
    if (process.env[p]) return { provider: "llm", model: RERANK_PROVIDERS.llm.defaultModel, key: process.env[p]! };
  }
  return null;
}

/** Per-provider HTTP call. Throws on any error so the caller can fall through. */
async function rerankWith(
  choice: RerankChoice,
  query: string,
  candidates: RerankCandidate[],
  topK: number,
  timeoutMs = 20_000,
): Promise<RerankResult[]> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    if (choice.provider === "cohere") {
      // POST https://api.cohere.com/v2/rerank
      // { model, query, documents: [...strings], top_n }
      const base = process.env.COHERE_BASE_URL || "https://api.cohere.com";
      const r = await fetch(`${base}/v2/rerank`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${choice.key}` },
        body: JSON.stringify({
          model: choice.model,
          query,
          documents: candidates.map((c) => c.text),
          top_n: Math.min(topK, candidates.length),
        }),
        signal: ctl.signal,
      });
      if (!r.ok) throw new Error(`cohere ${r.status}: ${await r.text()}`);
      const j: any = await r.json();
      const out: RerankResult[] = (j.results || []).map((row: any, rank: number) => ({
        id: candidates[row.index]?.id ?? String(row.index),
        score: Number(row.relevance_score) || 0,
        rank,
      }));
      return out;
    }

    if (choice.provider === "voyage") {
      // POST https://api.voyageai.com/v1/rerank
      // { query, documents, model, top_k }
      const base = process.env.VOYAGE_BASE_URL || "https://api.voyageai.com";
      const r = await fetch(`${base}/v1/rerank`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${choice.key}` },
        body: JSON.stringify({
          model: choice.model,
          query,
          documents: candidates.map((c) => c.text),
          top_k: Math.min(topK, candidates.length),
        }),
        signal: ctl.signal,
      });
      if (!r.ok) throw new Error(`voyage ${r.status}: ${await r.text()}`);
      const j: any = await r.json();
      const out: RerankResult[] = (j.data || []).map((row: any, rank: number) => ({
        id: candidates[row.index]?.id ?? String(row.index),
        score: Number(row.relevance_score) || 0,
        rank,
      }));
      return out;
    }

    if (choice.provider === "jina") {
      // POST https://api.jina.ai/v1/rerank
      // { model, query, documents, top_n }
      const base = process.env.JINA_BASE_URL || "https://api.jina.ai";
      const r = await fetch(`${base}/v1/rerank`, {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${choice.key}` },
        body: JSON.stringify({
          model: choice.model,
          query,
          documents: candidates.map((c) => c.text),
          top_n: Math.min(topK, candidates.length),
        }),
        signal: ctl.signal,
      });
      if (!r.ok) throw new Error(`jina ${r.status}: ${await r.text()}`);
      const j: any = await r.json();
      const out: RerankResult[] = (j.results || []).map((row: any, rank: number) => ({
        id: candidates[row.index]?.id ?? String(row.index),
        score: Number(row.relevance_score) || 0,
        rank,
      }));
      return out;
    }

    if (choice.provider === "llm") {
      // LLM-as-judge — ask the model to score each candidate from 0-100.
      // Uses chat-completions style endpoint, auto-detected from key prefix.
      return await rerankWithLLM(choice.key, query, candidates, topK, ctl.signal);
    }

    throw new Error(`unknown rerank provider: ${choice.provider}`);
  } finally {
    clearTimeout(t);
  }
}

/** LLM judge — single chat call, asks the model to score each candidate. Robust to noisy output. */
async function rerankWithLLM(
  key: string,
  query: string,
  candidates: RerankCandidate[],
  topK: number,
  signal: AbortSignal,
): Promise<RerankResult[]> {
  const { detectProviderFromKey, PROVIDERS } = await import("./providers");
  const provider = detectProviderFromKey(key);
  if (!provider) throw new Error("LLM rerank: could not detect provider from key");

  // Build the prompt — number the candidates and ask for JSON back.
  const numbered = candidates
    .map((c, i) => `[${i}] ${c.text.replace(/\s+/g, " ").slice(0, 400)}`)
    .join("\n");
  const prompt =
    `You are a strict relevance judge. Score each numbered passage from 0 to 100 for how well it answers the query.\n\n` +
    `QUERY: ${query}\n\nPASSAGES:\n${numbered}\n\n` +
    `Respond with JSON only, shape: {"scores":[{"i":0,"score":87}, ...]} ` +
    `Score every passage. Higher = more relevant. Do not omit any.`;

  let bodyJson: any;
  let url: string;
  const headers: Record<string, string> = { "content-type": "application/json" };

  if (provider === "anthropic") {
    url = `${PROVIDERS.anthropic.defaultBaseUrl}/messages`;
    headers["x-api-key"] = key;
    headers["anthropic-version"] = "2023-06-01";
    bodyJson = {
      model: "claude-3-5-haiku-latest", max_tokens: 1024,
      messages: [{ role: "user", content: prompt }],
    };
  } else if (provider === "ollama") {
    url = `${PROVIDERS.ollama.defaultBaseUrl}/chat/completions`;
    bodyJson = {
      model: process.env.OLLAMA_RERANK_MODEL || "llama3.2",
      messages: [{ role: "user", content: prompt }],
      response_format: { type: "json_object" },
      temperature: 0,
    };
  } else {
    // OpenAI / OpenRouter / Groq — OpenAI-compatible
    url = `${PROVIDERS[provider].defaultBaseUrl}/chat/completions`;
    headers.authorization = `Bearer ${key}`;
    bodyJson = {
      model:
        provider === "openrouter" ? "openai/gpt-4o-mini" :
        provider === "groq"       ? "llama-3.1-8b-instant" :
                                    "gpt-4o-mini",
      messages: [{ role: "user", content: prompt }],
      response_format: { type: "json_object" },
      temperature: 0,
    };
  }

  const r = await fetch(url, { method: "POST", headers, body: JSON.stringify(bodyJson), signal });
  if (!r.ok) throw new Error(`llm rerank (${provider}) ${r.status}: ${await r.text()}`);
  const j: any = await r.json();
  const content =
    j?.choices?.[0]?.message?.content ??
    j?.content?.[0]?.text ?? "";

  // Robust JSON extraction (LLMs sometimes wrap in code fences)
  const m = content.match(/\{[\s\S]*\}/);
  if (!m) throw new Error(`llm rerank: model did not return JSON: ${content.slice(0, 200)}`);
  let parsed: any;
  try { parsed = JSON.parse(m[0]); } catch (e) {
    throw new Error(`llm rerank: bad JSON: ${(e as Error).message}`);
  }
  const scores: Array<{ i: number; score: number }> = Array.isArray(parsed.scores) ? parsed.scores : [];
  if (scores.length === 0) throw new Error("llm rerank: empty scores array");

  // Normalise + order
  const seen = new Set<number>();
  const ranked = scores
    .filter((s) => {
      if (typeof s.i !== "number" || seen.has(s.i)) return false;
      if (s.i < 0 || s.i >= candidates.length) return false;
      seen.add(s.i);
      return true;
    })
    .map((s) => ({
      id: candidates[s.i].id,
      score: Math.max(0, Math.min(1, Number(s.score) / 100)),
      rank: 0,
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, topK)
    .map((r, rank) => ({ ...r, rank }));

  if (ranked.length === 0) throw new Error("llm rerank: no valid scores parsed");
  return ranked;
}

/** Public API — rerank a candidate list, returning at most `topK` ordered results.
 *  Never throws; on failure logs and returns the input order (prior-score sorted)
 *  so callers can always present *something* to the user. */
export async function rerank(
  userId: string,
  query: string,
  candidates: RerankCandidate[],
  topK: number,
): Promise<{ results: RerankResult[]; via: RerankProviderId | "none"; error?: string }> {
  if (candidates.length === 0) return { results: [], via: "none" };
  if (candidates.length === 1) {
    return { results: [{ id: candidates[0].id, score: 1, rank: 0 }], via: "none" };
  }
  const choice = await pickRerankProvider(userId);
  if (!choice) {
    // No provider — return identity ordering (best prior score first).
    const sorted = [...candidates]
      .map((c, i) => ({ id: c.id, score: c.prior ?? (candidates.length - i) / candidates.length, rank: 0 }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
      .map((r, rank) => ({ ...r, rank }));
    return { results: sorted, via: "none", error: "no rerank provider configured" };
  }
  try {
    const results = await rerankWith(choice, query, candidates, topK);
    return { results, via: choice.provider };
  } catch (e) {
    const msg = (e as Error).message;
    logger.warn({ userId, provider: choice.provider, err: msg }, "Rerank failed; falling back to prior order");
    const sorted = [...candidates]
      .map((c, i) => ({ id: c.id, score: c.prior ?? (candidates.length - i) / candidates.length, rank: 0 }))
      .sort((a, b) => b.score - a.score)
      .slice(0, topK)
      .map((r, rank) => ({ ...r, rank }));
    return { results: sorted, via: "none", error: msg };
  }
}
