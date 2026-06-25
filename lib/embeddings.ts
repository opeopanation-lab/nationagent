// Embeddings: picks the best available provider for the user, chunks text,
// and computes vectors. Pluggable across OpenAI, OpenRouter, Ollama.
import { db } from "./db";
import { decrypt } from "./crypto";
import { env } from "./env";
import { logger } from "./logger";
import { isPgVectorAvailable, insertEmbeddingRow, deleteEmbeddingsForNote, searchByVector } from "./pgvector";

export type EmbeddingProvider = "openai" | "openrouter" | "ollama";

export interface EmbeddingChoice {
  provider: EmbeddingProvider;
  model: string;
  baseUrl: string;
  key: string;
  dim: number;
}

const PRESETS: Record<EmbeddingProvider, { model: string; baseUrl: string; dim: number }> = {
  openai:     { model: "text-embedding-3-small",         baseUrl: process.env.OPENAI_BASE_URL    || "https://api.openai.com/v1",    dim: 1536 },
  openrouter: { model: "openai/text-embedding-3-small",  baseUrl: process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1", dim: 1536 },
  ollama:     { model: "nomic-embed-text",               baseUrl: (env.OLLAMA_URL || "http://localhost:11434") + "/v1", dim: 768 },
};

/** Resolve which embedding provider the user has configured. */
export async function pickEmbeddingProvider(userId: string): Promise<EmbeddingChoice | null> {
  // Prefer OpenAI > OpenRouter > Ollama (in that order of quality/cost trade-off).
  const order: EmbeddingProvider[] = ["openai", "openrouter", "ollama"];
  for (const provider of order) {
    const k = await db.apiKey.findFirst({ where: { userId, provider } });
    if (k) {
      const key = decrypt(k.keyCipher);
      return { provider, key, ...PRESETS[provider] };
    }
    const envKey = process.env[`${provider.toUpperCase()}_API_KEY`];
    if (envKey) return { provider, key: envKey, ...PRESETS[provider] };
  }
  // Ollama doesn't need a key — if explicitly configured via OLLAMA_URL, allow it
  if (env.OLLAMA_URL) {
    return { provider: "ollama", key: "ollama", ...PRESETS.ollama };
  }
  return null;
}

/** Split text into ~500-token chunks with 50-token overlap. */
export function chunkText(text: string, target = 1800, overlap = 200): string[] {
  const clean = (text || "").trim();
  if (!clean) return [];
  if (clean.length <= target) return [clean];

  const chunks: string[] = [];
  // Try to break on paragraph, then sentence, then character.
  const paragraphs = clean.split(/\n\s*\n/);
  let buf = "";
  for (const p of paragraphs) {
    if ((buf + "\n\n" + p).length <= target) {
      buf = buf ? buf + "\n\n" + p : p;
    } else {
      if (buf) chunks.push(buf);
      if (p.length > target) {
        // Sentence-split long paragraphs
        const sentences = p.split(/(?<=[.!?])\s+/);
        let sbuf = "";
        for (const s of sentences) {
          if ((sbuf + " " + s).length <= target) sbuf = sbuf ? sbuf + " " + s : s;
          else {
            if (sbuf) chunks.push(sbuf);
            if (s.length > target) {
              // Hard-split mega-sentence by characters
              for (let i = 0; i < s.length; i += target - overlap) chunks.push(s.slice(i, i + target));
              sbuf = "";
            } else sbuf = s;
          }
        }
        if (sbuf) chunks.push(sbuf);
        buf = "";
      } else {
        buf = p;
      }
    }
  }
  if (buf) chunks.push(buf);

  // Add overlap window between chunks
  return chunks.map((c, i) => {
    if (i === 0) return c;
    const prev = chunks[i - 1];
    const tail = prev.slice(-overlap);
    return tail + "\n\n" + c;
  });
}

async function fetchEmbeddings(opts: EmbeddingChoice, inputs: string[], timeoutMs = 30_000): Promise<number[][]> {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (opts.provider !== "ollama") headers.authorization = `Bearer ${opts.key}`;
    const r = await fetch(`${opts.baseUrl}/embeddings`, {
      method: "POST",
      headers,
      body: JSON.stringify({ model: opts.model, input: inputs }),
      signal: ctl.signal,
    });
    if (!r.ok) throw new Error(`${opts.provider} embeddings ${r.status}: ${await r.text()}`);
    const j: any = await r.json();
    return (j.data || []).map((d: any) => d.embedding as number[]);
  } finally {
    clearTimeout(t);
  }
}

/** Embed an entire note: delete prior chunks, recompute, persist. */
export async function indexNote(userId: string, noteId: string): Promise<{ chunks: number; model: string } | { skipped: string }> {
  const note = await db.note.findFirst({ where: { id: noteId, userId } });
  if (!note) return { skipped: "note not found" };

  const sourceText = [note.title, note.body].filter(Boolean).join("\n\n");
  if (!sourceText.trim()) {
    await db.noteEmbedding.deleteMany({ where: { noteId } });
    return { skipped: "empty note" };
  }

  const provider = await pickEmbeddingProvider(userId);
  if (!provider) return { skipped: "no embedding provider configured" };

  const chunks = chunkText(sourceText);
  if (chunks.length === 0) return { skipped: "no chunks produced" };

  // Batch in groups of 32 to stay under provider request size limits
  const vectors: number[][] = [];
  for (let i = 0; i < chunks.length; i += 32) {
    const batch = chunks.slice(i, i + 32);
    const result = await fetchEmbeddings(provider, batch);
    vectors.push(...result);
  }

  const modelTag = `${provider.provider}/${provider.model}`;
  const usePgVector = await isPgVectorAvailable();

  if (usePgVector) {
    // Postgres + pgvector path — bypass Prisma's typed client for the `embedding`
    // (vector) column. The JSON `vector` column is still written for portability
    // so a future sqlite export would still carry the data.
    await deleteEmbeddingsForNote(noteId);
    for (let i = 0; i < chunks.length; i++) {
      const vec = vectors[i];
      if (!Array.isArray(vec) || vec.length === 0) continue;
      await insertEmbeddingRow({
        userId, noteId, chunkIdx: i,
        text: chunks[i],
        vector: vec,
        model: modelTag,
        dim: vec.length,
      });
    }
  } else {
    // SQLite (or any non-Postgres) path — keep the original Prisma transaction.
    await db.$transaction(async (tx) => {
      await tx.noteEmbedding.deleteMany({ where: { noteId } });
      for (let i = 0; i < chunks.length; i++) {
        const vec = vectors[i];
        if (!Array.isArray(vec) || vec.length === 0) continue;
        await tx.noteEmbedding.create({
          data: {
            userId, noteId, chunkIdx: i,
            text: chunks[i].slice(0, 8000),
            vector: JSON.stringify(vec),
            model: modelTag,
            dim: vec.length,
          },
        });
      }
    });
  }

  logger.info({ userId, noteId, chunks: chunks.length, model: provider.model, via: usePgVector ? "pgvector" : "json" }, "Note indexed");
  return { chunks: chunks.length, model: modelTag };
}

/** Cosine similarity between two equal-length vectors. */
function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

export interface SearchHit {
  noteId: string;
  noteTitle: string;
  chunk: string;
  score: number;
  /** When the reranker fires, the original cosine score before reranking. */
  cosineScore?: number;
  /** Which rerank provider was used, if any. */
  rerankedBy?: string;
}

export interface SearchOptions {
  /** Run the cross-encoder reranker over an over-fetched candidate list. */
  rerank?: boolean;
  /** Number of candidates to over-fetch for the reranker. Defaults to max(20, limit*4). */
  candidateK?: number;
}

/** Semantic search across a user's notes. */
export async function searchNotes(
  userId: string,
  query: string,
  limit = 5,
  opts: SearchOptions = {},
): Promise<SearchHit[]> {
  const q = (query || "").trim();
  if (!q) return [];

  const provider = await pickEmbeddingProvider(userId);
  if (!provider) throw new Error("No embedding provider configured. Add an API key under Settings → Models & Keys.");

  const [queryVec] = await fetchEmbeddings(provider, [q]);
  if (!queryVec || queryVec.length === 0) return [];

  const modelTag = `${provider.provider}/${provider.model}`;
  // When reranking is on we over-fetch candidates so the second stage actually has
  // something to reorder. Without this we'd just be reranking N=limit which adds
  // latency without changing the top-K.
  const wantRerank = !!opts.rerank;
  const fetchN = wantRerank ? Math.max(Number(opts.candidateK) || 0, limit * 4, 20) : limit;

  // Postgres + pgvector path: ANN search via HNSW + `<=>` operator → O(log n).
  let cosineHits: SearchHit[];
  if (await isPgVectorAvailable()) {
    const rows = await searchByVector(userId, modelTag, queryVec.length, queryVec, fetchN);
    cosineHits = rows.map((r) => ({ ...r, cosineScore: r.score })) as SearchHit[];
  } else {
    // Fallback: pull all chunks for the user/model/dim and cosine-score in JS.
    const rows = await db.noteEmbedding.findMany({
      where: { userId, model: modelTag, dim: queryVec.length },
      include: { note: { select: { title: true } } },
    });
    const scored = rows.map((r) => ({
      noteId: r.noteId,
      noteTitle: r.note.title,
      chunk: r.text,
      score: cosine(queryVec, JSON.parse(r.vector) as number[]),
    }));
    scored.sort((a, b) => b.score - a.score);
    const seen = new Set<string>();
    cosineHits = [];
    for (const s of scored) {
      if (seen.has(s.noteId)) continue;
      seen.add(s.noteId);
      cosineHits.push({ ...s, cosineScore: s.score });
      if (cosineHits.length >= fetchN) break;
    }
  }

  if (!wantRerank || cosineHits.length <= 1) {
    return cosineHits.slice(0, limit);
  }

  // Second stage: cross-encoder rerank
  const { rerank } = await import("./reranker");
  const { results, via } = await rerank(
    userId,
    q,
    cosineHits.map((h, i) => ({ id: `${i}`, text: `${h.noteTitle}\n\n${h.chunk}`, prior: h.cosineScore })),
    limit,
  );
  // Map reranked ids back to the original hits and stamp metadata.
  const byId = new Map(cosineHits.map((h, i) => [`${i}`, h]));
  const reranked: SearchHit[] = [];
  for (const r of results) {
    const h = byId.get(r.id);
    if (h) reranked.push({ ...h, score: r.score, rerankedBy: via === "none" ? undefined : via });
  }
  return reranked;
}

/** Drop all embeddings for a user (used on note batch operations). */
export async function dropEmbeddings(userId: string, noteId?: string) {
  await db.noteEmbedding.deleteMany({ where: noteId ? { userId, noteId } : { userId } });
}

/** Stats for the UI. */
export async function embeddingStats(userId: string) {
  const [totalChunks, notesIndexed] = await Promise.all([
    db.noteEmbedding.count({ where: { userId } }),
    db.noteEmbedding.groupBy({ by: ["noteId"], where: { userId } }).then((rows) => rows.length),
  ]);
  return { totalChunks, notesIndexed };
}
