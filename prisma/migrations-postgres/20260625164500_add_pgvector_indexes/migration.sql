-- pgvector ANN indexes — partial per-dimension so different embedding providers
-- (1536-dim for OpenAI/OpenRouter, 768-dim for Ollama nomic) each get their own.
--
-- We use HNSW (better recall than ivfflat, no training step) when pgvector ≥ 0.5,
-- with cosine-distance opclass (`vector_cosine_ops`) since our search uses `<=>`.
-- For older pgvector that lacks HNSW, the index DDL silently fails — search
-- still works via sequential scan; only performance degrades. Wrap in DO blocks
-- with EXCEPTION clauses so the migration is bulletproof across pgvector versions.
--
-- We also create a non-vector covering filter (userId, model, dim) above, in init.

DO $$
BEGIN
  -- 1536-dim (OpenAI text-embedding-3-small, OpenRouter mirror)
  BEGIN
    EXECUTE 'CREATE INDEX IF NOT EXISTS "NoteEmbedding_embedding_1536_hnsw"
             ON "NoteEmbedding" USING hnsw ((embedding::vector(1536)) vector_cosine_ops)
             WHERE "dim" = 1536';
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'HNSW 1536-dim index skipped: %', SQLERRM;
  END;

  -- 768-dim (Ollama nomic-embed-text)
  BEGIN
    EXECUTE 'CREATE INDEX IF NOT EXISTS "NoteEmbedding_embedding_768_hnsw"
             ON "NoteEmbedding" USING hnsw ((embedding::vector(768)) vector_cosine_ops)
             WHERE "dim" = 768';
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'HNSW 768-dim index skipped: %', SQLERRM;
  END;

  -- 3072-dim (OpenAI text-embedding-3-large, future-proofing)
  BEGIN
    EXECUTE 'CREATE INDEX IF NOT EXISTS "NoteEmbedding_embedding_3072_hnsw"
             ON "NoteEmbedding" USING hnsw ((embedding::vector(3072)) vector_cosine_ops)
             WHERE "dim" = 3072';
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'HNSW 3072-dim index skipped: %', SQLERRM;
  END;
END $$;
