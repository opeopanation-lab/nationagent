// pgvector helpers — only active when DATABASE_URL points at Postgres.
// We keep the JSON `vector` column populated everywhere for portability;
// on Postgres we ALSO write to the `embedding` (real vector type) column and
// query through the HNSW partial indexes for O(log n) approximate-NN search.
import { db } from "./db";
import { logger } from "./logger";

let cached: boolean | null = null;

/** True if the active datasource is Postgres AND the `vector` extension is installed. */
export async function isPgVectorAvailable(): Promise<boolean> {
  if (cached !== null) return cached;
  const url = process.env.DATABASE_URL || "";
  if (!/^postgres(ql)?:\/\//i.test(url)) {
    cached = false;
    return false;
  }
  try {
    const rows = await db.$queryRawUnsafe<Array<{ extname: string }>>(
      `SELECT extname FROM pg_extension WHERE extname = 'vector'`
    );
    cached = rows.length > 0;
    return cached;
  } catch (e) {
    logger.warn({ err: (e as Error).message }, "pgvector probe failed");
    cached = false;
    return false;
  }
}

/** Reset the memo (used in tests). */
export function resetPgVectorCache() {
  cached = null;
}

/** Format a JS number[] as the pgvector text literal `[0.1,0.2,...]`. */
export function toPgVectorLiteral(v: number[]): string {
  // pgvector accepts the text form `[1,2,3]` cast to vector.
  // Limit float precision to keep TOAST tuples small without losing fidelity.
  return "[" + v.map((x) => {
    if (!Number.isFinite(x)) return "0";
    return x.toFixed(6);
  }).join(",") + "]";
}

/** UPDATE NoteEmbedding rows to populate the `embedding` column from the JSON `vector`. */
export async function backfillEmbeddingsForUser(userId: string): Promise<{ updated: number }> {
  if (!(await isPgVectorAvailable())) return { updated: 0 };
  // Use Postgres' own JSON-array → vector cast for efficiency.
  const r = await db.$executeRawUnsafe<number>(
    `UPDATE "NoteEmbedding"
       SET "embedding" = (regexp_replace("vector", '\\s', '', 'g'))::vector
     WHERE "userId" = $1
       AND "embedding" IS NULL`,
    userId
  );
  return { updated: r };
}

/** Approximate-NN search via HNSW + cosine distance. Returns rows ordered by similarity DESC. */
export async function searchByVector(
  userId: string,
  model: string,
  dim: number,
  queryVec: number[],
  limit: number,
): Promise<Array<{ noteId: string; noteTitle: string; chunk: string; score: number }>> {
  const literal = toPgVectorLiteral(queryVec);
  // We oversample (limit * 5, capped at 100) to give the reranker / dedupe step room
  // to pick the best chunk per note without losing recall to the HNSW approximation.
  const k = Math.min(100, Math.max(limit * 5, limit));
  // Important: the `embedding::vector(N)` cast lets the partial HNSW index kick in.
  // Without the matching cast the planner falls back to seq-scan.
  const sql = `
    SELECT ne."noteId"               AS "noteId",
           n."title"                 AS "noteTitle",
           ne."text"                 AS "chunk",
           1 - (ne."embedding"::vector(${dim}) <=> '${literal}'::vector(${dim})) AS "score"
      FROM "NoteEmbedding" ne
      JOIN "Note" n ON n."id" = ne."noteId"
     WHERE ne."userId" = $1
       AND ne."model"  = $2
       AND ne."dim"    = $3
       AND ne."embedding" IS NOT NULL
     ORDER BY ne."embedding"::vector(${dim}) <=> '${literal}'::vector(${dim})
     LIMIT ${k}
  `;
  const rows = await db.$queryRawUnsafe<Array<{ noteId: string; noteTitle: string; chunk: string; score: number }>>(
    sql, userId, model, dim
  );
  // Dedupe by note (best chunk wins) and trim to the requested limit.
  const seen = new Set<string>();
  const out: typeof rows = [];
  for (const r of rows) {
    if (seen.has(r.noteId)) continue;
    seen.add(r.noteId);
    out.push({ ...r, score: Number(r.score) });
    if (out.length >= limit) break;
  }
  return out;
}

/** INSERT-with-embedding helper for indexNote when Postgres is active. */
export async function insertEmbeddingRow(opts: {
  userId: string; noteId: string; chunkIdx: number; text: string;
  vector: number[]; model: string; dim: number;
}): Promise<void> {
  const literal = toPgVectorLiteral(opts.vector);
  const id = "ne_" + Math.random().toString(36).slice(2) + Date.now().toString(36);
  await db.$executeRawUnsafe(
    `INSERT INTO "NoteEmbedding"
       ("id", "userId", "noteId", "chunkIdx", "text", "vector", "embedding", "model", "dim", "createdAt")
     VALUES ($1, $2, $3, $4, $5, $6, '${literal}'::vector, $7, $8, NOW())`,
    id, opts.userId, opts.noteId, opts.chunkIdx, opts.text.slice(0, 8000),
    JSON.stringify(opts.vector), opts.model, opts.dim
  );
}

/** DELETE all embedding rows for a note (used in the atomic swap). */
export async function deleteEmbeddingsForNote(noteId: string): Promise<void> {
  await db.$executeRawUnsafe(`DELETE FROM "NoteEmbedding" WHERE "noteId" = $1`, noteId);
}

/** Quick stats for the UI: how many rows have the embedding column populated vs not. */
export async function pgVectorStats(userId: string): Promise<{ withVector: number; withoutVector: number }> {
  if (!(await isPgVectorAvailable())) return { withVector: 0, withoutVector: 0 };
  const rows = await db.$queryRawUnsafe<Array<{ withvector: bigint; withoutvector: bigint }>>(
    `SELECT
       COUNT(*) FILTER (WHERE "embedding" IS NOT NULL) AS withvector,
       COUNT(*) FILTER (WHERE "embedding" IS NULL)     AS withoutvector
     FROM "NoteEmbedding" WHERE "userId" = $1`,
    userId
  );
  const row = rows[0] || { withvector: 0n, withoutvector: 0n };
  return { withVector: Number(row.withvector), withoutVector: Number(row.withoutvector) };
}
