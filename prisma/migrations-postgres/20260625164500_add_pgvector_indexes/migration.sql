-- pgvector ANN indexes — partial per-dimension so different embedding providers
-- (1536-dim for OpenAI/OpenRouter, 768-dim for Ollama nomic) each get their own.
--
-- We use HNSW (better recall than ivfflat, no training step) with cosine-distance
-- opclass (`vector_cosine_ops`) since our search uses `<=>`. The non-vector
-- covering filter (userId, model, dim) is created above in init.
--
-- IMPORTANT: do NOT wrap these in DO/EXCEPTION blocks on managed Postgres
-- platforms like Neon — their connection pooler can drop the connection during
-- those compound statements, leaving the migration in a half-applied state.
-- Plain `CREATE INDEX IF NOT EXISTS` is the safest portable form: it's a no-op
-- on re-run, it works on every pgvector version that supports HNSW (≥ 0.5),
-- and on older pgvector that lacks HNSW Prisma will fail loudly so the operator
-- knows to upgrade the extension instead of silently degrading to seq-scan.

-- 1536-dim (OpenAI text-embedding-3-small, OpenRouter mirror)
CREATE INDEX IF NOT EXISTS "NoteEmbedding_embedding_1536_hnsw"
  ON "NoteEmbedding" USING hnsw ((embedding::vector(1536)) vector_cosine_ops)
  WHERE "dim" = 1536;

-- 768-dim (Ollama nomic-embed-text)
CREATE INDEX IF NOT EXISTS "NoteEmbedding_embedding_768_hnsw"
  ON "NoteEmbedding" USING hnsw ((embedding::vector(768)) vector_cosine_ops)
  WHERE "dim" = 768;
