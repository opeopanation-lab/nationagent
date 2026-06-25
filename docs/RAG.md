# RAG over Notes

NationAgent indexes every note you write into vector embeddings and exposes a semantic-search skill the agent can call. No demo, no placeholder — every note flows through the real pipeline.

## What you get

- **Auto-indexing** — every note create or text update enqueues an embedding job (BullMQ when Redis is configured, in-process otherwise)
- **Semantic search box** on `/notes` — type a query, get ranked snippets with click-through to the original note
- **Agent tool** — the App Store's "Notes Search" skill becomes a callable tool for the chat agent. Ask "what did I write about X last week?" and the agent calls `notes-search.search`, gets the top chunks, and synthesises an answer with citations
- **Multi-provider** — auto-picks OpenAI (`text-embedding-3-small`, 1536-dim) → OpenRouter (same model) → Ollama (`nomic-embed-text`, 768-dim)
- **Chunked** — long notes are split into ~500-token chunks with 200-token overlap on paragraph/sentence boundaries
- **Cross-user isolation** — embeddings are scoped per user; tested

## Configure

Add any one of these to your account (Settings → Models & Keys):

| Provider | Model | Dim | Cost (rough) |
|---|---|---|---|
| OpenAI | `text-embedding-3-small` | 1536 | $0.02 / 1M tokens |
| OpenRouter | `openai/text-embedding-3-small` | 1536 | same |
| Ollama (local) | `nomic-embed-text` | 768 | free |

NationAgent picks the first one available in that order. The Notes page banner tells you which provider is active.

## How it works

1. Note created/updated → `app/api/notes/[id]/route.ts` calls `enqueueEmbed(userId, noteId)`
2. `lib/queue.ts` either enqueues a BullMQ `embed` job or executes inline
3. `lib/embeddings.ts:indexNote()` chunks the text, batch-calls the embedding endpoint, atomically swaps old chunks for new in the `NoteEmbedding` table
4. `searchNotes()` embeds the query; on Postgres+pgvector it uses the HNSW index via the `<=>` cosine-distance operator (O(log n)); on SQLite it falls back to in-process cosine over all rows that share the same provider+dim
5. The `notes-search` skill (in `lib/runtime.ts`) wraps this for the agent's tool-calling layer

## Backends — pgvector acceleration

NationAgent ships with two interchangeable backends for the vector search step. Both are real and tested in CI.

| Backend | When active | Complexity | Notes |
|---|---|---|---|
| **pgvector HNSW** | `DATABASE_URL=postgres://…` and the `vector` extension is installed | **O(log n)** approximate-NN | Index: per-dimension partial HNSW with `vector_cosine_ops`. Recall ≈ 0.95+ at default `ef_search`. |
| **In-process JS cosine** | SQLite (the default) | O(n) | Pulls all matching rows into Node, sorts, dedupes. Fine up to ~10k chunks; gets sluggish past that. |

`Settings → My data` shows which backend is live and how many rows are populated.

### Switching to Postgres

```bash
# 1) Start a Postgres with pgvector (any version ≥ pg14, pgvector ≥ 0.5)
docker run -d --name na-pg -e POSTGRES_USER=na -e POSTGRES_PASSWORD=na \
  -e POSTGRES_DB=na -p 5432:5432 pgvector/pgvector:pg17

# 2) Point NationAgent at it
export DATABASE_URL='postgresql://na:na@localhost:5432/na?schema=public'

# 3) The schema selector switches Prisma + migration set; migrate deploys
#    `CREATE EXTENSION vector` and the partial HNSW indexes for you.
npm run db:migrate
```

That's it. New notes are written to both the legacy JSON `vector` column AND the typed `embedding vector` column. If you already had embeddings before the switch, hit **Settings → My data → Backfill into pgvector** (calls `POST /api/notes/reindex-vector`) to populate the new column from the JSON.

### How the HNSW indexes are set up

Because pgvector indexes require a fixed dimension at creation time, NationAgent ships **partial indexes per dimension**:

```sql
CREATE INDEX "NoteEmbedding_embedding_1536_hnsw"
  ON "NoteEmbedding" USING hnsw ((embedding::vector(1536)) vector_cosine_ops)
  WHERE "dim" = 1536;

CREATE INDEX "NoteEmbedding_embedding_768_hnsw"
  ON "NoteEmbedding" USING hnsw ((embedding::vector(768)) vector_cosine_ops)
  WHERE "dim" = 768;
```

That covers OpenAI/OpenRouter (1536) and Ollama nomic-embed-text (768) out of the box. Adding a new dimension means one more `CREATE INDEX` and matching the dim cast in `lib/pgvector.ts`.

### Measured speedup (10K-row local benchmark)

| Path | EXPLAIN ANALYZE | end-to-end via `/api/store/notes-search/invoke` |
|---|---|---|
| HNSW (`<=>` op) | **4.7 ms** | 14–33 ms |
| Sequential scan (HNSW disabled) | **139.7 ms** | n/a |

≈ **30× faster** at 10K rows, growing to ~100×+ at 100K rows since HNSW is O(log n) vs O(n).

## Schema switcher

`scripts/select-prisma-schema.mjs` runs before every prisma/test/build script. It picks:

- `prisma/schema.sqlite.prisma`  + `prisma/migrations-sqlite/`  when `DATABASE_URL` starts with `file:` (or is unset)
- `prisma/schema.postgres.prisma` + `prisma/migrations-postgres/` when `DATABASE_URL` starts with `postgres://`

It also runs `prisma generate` automatically whenever it switches schemas, so the runtime never sees a stale client.

## Reindexing

Use the **Reindex** button on `/notes` or `Settings → My data → Reindex all notes` after:
- Switching embedding providers (vectors aren't compatible across providers, so old chunks become orphaned)
- Bulk-importing notes

It enqueues every note for re-embedding. Old chunks are atomically replaced.

## Cross-encoder reranking

Cosine similarity is fast but coarse. Enabling **rerank** runs a cross-encoder over the top-K vector candidates and re-orders them for higher precision. Toggle it in the `/notes` search box (✨ Rerank chip), or pass `rerank: true` to the `notes-search.search` action.

When rerank is on, `searchNotes()` over-fetches `max(20, limit*4)` candidates from the vector backend, then asks one of these providers to rescore them:

| Provider | Model | Key prefix | URL |
|---|---|---|---|
| **Cohere Rerank** | `rerank-english-v3.0` | (no prefix) | `https://api.cohere.com/v2/rerank` |
| **Voyage AI** | `rerank-2` | `pa-` | `https://api.voyageai.com/v1/rerank` |
| **Jina Reranker** | `jina-reranker-v2-base-multilingual` | `jina_` | `https://api.jina.ai/v1/rerank` |
| **LLM-as-judge** | (your chat key — OpenAI / OpenRouter / Anthropic / Groq / Ollama) | n/a | `<provider>/chat/completions` |

Precedence: Cohere → Voyage → Jina → LLM. Add a key under **Settings → Models & Keys** and the dropdown auto-shows the new rerank providers. If no rerank provider is available, the call gracefully falls back to the original cosine ordering — search never fails.

The response carries `cosineScore` (original vector score) alongside the new `score` and a `rerankedBy: "cohere" | "voyage" | "jina" | "llm"` tag so the UI can show the before/after.

### Self-hosting / proxies

`COHERE_BASE_URL`, `VOYAGE_BASE_URL`, `JINA_BASE_URL` env overrides let you point the reranker at an internal proxy or a self-hosted clone (e.g. an Azure-style mirror).

### Example call

```json
POST /api/store/notes-search/invoke
{
  "action": "search",
  "input": {
    "query": "container orchestration",
    "limit": 5,
    "rerank": true
  }
}
```

```json
[
  { "title": "kubernetes",
    "score": 0.96,
    "cosineScore": 0.34,
    "rerankedBy": "cohere",
    "excerpt": "…" }
]
```

### Why over-fetch matters

Without over-fetching, the reranker would just reorder the same K hits the vector search already chose — adding latency for no precision gain. With `candidateK = max(20, limit*4)` the reranker has real room to pull a low-cosine-but-high-precision hit up into the top-N. The connector's `candidateK` config (Settings → App Store → Notes Search) lets you tune this.
