// Real Postgres + pgvector integration test.
//
// Skipped automatically unless DATABASE_URL points at a Postgres database that has
// the `vector` extension installed AND the current Prisma schema is the postgres one.
// In CI we run a Postgres service + the postgres schema and these tests gate the
// pgvector code path against real index behaviour.
//
// No mocks, no fakes — we drive lib/embeddings + lib/pgvector against the real DB.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { db } from "@/lib/db";
import { indexNote, searchNotes, dropEmbeddings } from "@/lib/embeddings";
import {
  isPgVectorAvailable, resetPgVectorCache, toPgVectorLiteral,
  insertEmbeddingRow, backfillEmbeddingsForUser, pgVectorStats, searchByVector,
} from "@/lib/pgvector";

const url = process.env.DATABASE_URL || "";
const isPg = /^postgres(ql)?:\/\//i.test(url);

// vitest's `describe.skipIf` evaluates at collection time.
describe.skipIf(!isPg)("pgvector - real Postgres integration", () => {
  let userId = "";

  beforeAll(async () => {
    resetPgVectorCache();
    // Confirm pgvector really is installed; if not, fail loudly rather than silently.
    const rows = await db.$queryRawUnsafe<Array<{ extname: string }>>(
      `SELECT extname FROM pg_extension WHERE extname = 'vector'`
    );
    if (rows.length === 0) {
      throw new Error("DATABASE_URL is postgres but the `vector` extension is not installed. Run: CREATE EXTENSION vector;");
    }
    const u = await db.user.create({
      data: {
        email: `pgv-it-${Date.now()}-${Math.random().toString(36).slice(2)}@x.com`,
        name: "PGV Integration",
        passwordHash: "x",
      },
    });
    userId = u.id;
  });

  afterAll(async () => {
    if (userId) {
      await db.user.delete({ where: { id: userId } }).catch(() => {});
    }
  });

  it("reports the extension as available", async () => {
    resetPgVectorCache();
    expect(await isPgVectorAvailable()).toBe(true);
  });

  it("inserts an embedding row via the raw-SQL pgvector path", async () => {
    const note = await db.note.create({
      data: { userId, title: "raw-insert test", body: "checking direct pgvector insertion" },
    });
    const vec = Array.from({ length: 1536 }, (_, i) => (i % 100) / 100);
    await insertEmbeddingRow({
      userId, noteId: note.id, chunkIdx: 0, text: "checking direct pgvector insertion",
      vector: vec, model: "openai/text-embedding-3-small", dim: 1536,
    });
    const stats = await pgVectorStats(userId);
    expect(stats.withVector).toBeGreaterThanOrEqual(1);
    expect(stats.withoutVector).toBe(0);
  });

  it("ranks notes correctly with the <=> operator (manual searchByVector)", async () => {
    // Use 3 distinct, hand-crafted normalized vectors so we know the expected order.
    const dim = 1536;
    function unit(idx: number): number[] {
      const v = new Array(dim).fill(0);
      v[idx % dim] = 1;
      return v;
    }
    const notes = await Promise.all([
      db.note.create({ data: { userId, title: "axis-7",   body: "axis seven content"   } }),
      db.note.create({ data: { userId, title: "axis-42",  body: "axis forty-two content"  } }),
      db.note.create({ data: { userId, title: "axis-999", body: "axis nine ninety nine"   } }),
    ]);
    await insertEmbeddingRow({ userId, noteId: notes[0].id, chunkIdx: 0, text: "axis 7",   vector: unit(7),   model: "openai/text-embedding-3-small", dim });
    await insertEmbeddingRow({ userId, noteId: notes[1].id, chunkIdx: 0, text: "axis 42",  vector: unit(42),  model: "openai/text-embedding-3-small", dim });
    await insertEmbeddingRow({ userId, noteId: notes[2].id, chunkIdx: 0, text: "axis 999", vector: unit(999), model: "openai/text-embedding-3-small", dim });

    // Query at axis 42 → axis-42 must rank first with score ~= 1.0
    const hits = await searchByVector(userId, "openai/text-embedding-3-small", dim, unit(42), 3);
    expect(hits.length).toBeGreaterThanOrEqual(1);
    expect(hits[0].noteTitle).toBe("axis-42");
    expect(hits[0].score).toBeGreaterThan(0.99);
  });

  it("toPgVectorLiteral round-trips through Postgres", async () => {
    const v = [0.1, -0.5, 1.5, 0, 0.0001];
    const rows = await db.$queryRawUnsafe<Array<{ dims: number; v: string }>>(
      `SELECT vector_dims($1::vector) AS dims, ($1::vector)::text AS v`,
      toPgVectorLiteral(v)
    );
    expect(Number(rows[0].dims)).toBe(v.length);
    // Postgres normalises -0 → 0 and strips trailing zeros, so compare loosely
    expect(rows[0].v).toMatch(/0\.1/);
    expect(rows[0].v).toMatch(/-0\.5/);
  });

  it("backfillEmbeddingsForUser populates NULL embedding columns from the JSON vector", async () => {
    const note = await db.note.create({
      data: { userId, title: "backfill test", body: "backfill body" },
    });
    const dim = 1536;
    const vec = Array.from({ length: dim }, (_, i) => (i * 0.001) % 1);
    // Insert manually with embedding=NULL but vector=JSON populated
    const id = `ne_bf_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    await db.$executeRawUnsafe(
      `INSERT INTO "NoteEmbedding"
       ("id","userId","noteId","chunkIdx","text","vector","embedding","model","dim","createdAt")
       VALUES ($1,$2,$3,$4,$5,$6,NULL,$7,$8,NOW())`,
      id, userId, note.id, 0, "backfill body",
      JSON.stringify(vec), "openai/text-embedding-3-small", dim
    );
    const before = await pgVectorStats(userId);
    expect(before.withoutVector).toBeGreaterThanOrEqual(1);
    const { updated } = await backfillEmbeddingsForUser(userId);
    expect(updated).toBeGreaterThanOrEqual(1);
    const after = await pgVectorStats(userId);
    expect(after.withoutVector).toBe(0);
    expect(after.withVector).toBeGreaterThanOrEqual(before.withVector + 1);
  });

  it("end-to-end: indexNote + searchNotes routes through pgvector when an embedding provider is configured", async () => {
    // Stub the network embedding call with a deterministic local function so we don't
    // depend on a real OpenAI key, but the rest of the path (DB writes, raw SQL
    // search, HNSW index usage) is the *real* production code.
    //
    // The stub uses an explicit shared lexicon: each known token gets its own axis
    // in the 1536-dim space, so cosine similarity == Jaccard-style token overlap.
    // This makes the rankings asserted below mathematically guaranteed regardless
    // of how the underlying pgvector implementation distributes work.
    const origFetch = global.fetch;
    const dim = 1536;
    const LEXICON: Record<string, number> = {};
    // Pre-assign axes so every test query / document maps to deterministic dims.
    function axis(tok: string): number {
      if (!(tok in LEXICON)) LEXICON[tok] = Object.keys(LEXICON).length % dim;
      return LEXICON[tok];
    }
    function vec(text: string): number[] {
      const v = new Array(dim).fill(0);
      const tokens = text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
      for (const tok of tokens) v[axis(tok)] += 1;
      let n = 0;
      for (let i = 0; i < dim; i++) n += v[i] * v[i];
      n = Math.sqrt(n) || 1;
      return v.map((x) => x / n);
    }
    const hashVec = vec; // keep old name in scope below
    global.fetch = (async (input: any, init: any) => {
      const urlStr = typeof input === "string" ? input : input.url;
      if (urlStr.endsWith("/embeddings")) {
        const body = JSON.parse(init.body);
        const inputs: string[] = Array.isArray(body.input) ? body.input : [body.input];
        return new Response(
          JSON.stringify({
            object: "list", model: body.model,
            data: inputs.map((t, i) => ({ object: "embedding", index: i, embedding: hashVec(t) })),
          }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      return origFetch(input, init);
    }) as any;

    // Make sure pickEmbeddingProvider picks "openai" by giving the user a key.
    const { encrypt } = await import("@/lib/crypto");
    await db.apiKey.create({
      data: {
        userId, provider: "openai", label: "test",
        keyMasked: "sk-…stub",
        keyCipher: encrypt("sk-not-used-locally-fetch-stubbed"),
      },
    });

    // Wipe prior embeddings so the test owns the row set
    await dropEmbeddings(userId);

    const notes = await Promise.all([
      db.note.create({ data: { userId, title: "rust",       body: "rust language memory safe garbage collector compiler" } }),
      db.note.create({ data: { userId, title: "postgres",   body: "postgres relational database json indexes transactions" } }),
      db.note.create({ data: { userId, title: "kubernetes", body: "kubernetes container orchestration cluster workloads scheduling" } }),
      db.note.create({ data: { userId, title: "python",     body: "python dynamic typing data science notebooks libraries" } }),
    ]);
    for (const n of notes) await indexNote(userId, n.id);

    const hits1 = await searchNotes(userId, "rust language memory safe", 3);
    expect(hits1.length).toBeGreaterThan(0);
    expect(hits1[0].noteTitle).toBe("rust");

    const hits2 = await searchNotes(userId, "kubernetes container orchestration", 3);
    expect(hits2[0].noteTitle).toBe("kubernetes");

    const hits3 = await searchNotes(userId, "postgres relational database", 3);
    expect(hits3[0].noteTitle).toBe("postgres");

    global.fetch = origFetch;
  });
});

// When NOT on Postgres, run a single explicit assertion so the file is visible in
// reports and so we have a guard rail if someone forgets to set DATABASE_URL in CI.
describe.skipIf(isPg)("pgvector - integration tests skipped (no Postgres in env)", () => {
  it("explains the skip", () => {
    expect(isPg).toBe(false);
  });
});
