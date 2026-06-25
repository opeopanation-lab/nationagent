import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { withApi } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { enqueueEmbed } from "@/lib/queue";
import { embeddingStats, pickEmbeddingProvider } from "@/lib/embeddings";
import { isPgVectorAvailable, pgVectorStats } from "@/lib/pgvector";

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const u = await requireUser();
  const [stats, provider, total, pgAvailable] = await Promise.all([
    embeddingStats(u.id),
    pickEmbeddingProvider(u.id),
    db.note.count({ where: { userId: u.id } }),
    isPgVectorAvailable(),
  ]);
  const pgStats = pgAvailable ? await pgVectorStats(u.id) : { withVector: 0, withoutVector: 0 };
  return NextResponse.json({
    totalNotes: total,
    indexedNotes: stats.notesIndexed,
    totalChunks: stats.totalChunks,
    provider: provider ? `${provider.provider}/${provider.model}` : null,
    ready: !!provider,
    pgvector: {
      available: pgAvailable,
      backend: pgAvailable ? "hnsw-cosine" : "json-cosine-in-process",
      withVector: pgStats.withVector,
      withoutVector: pgStats.withoutVector,
    },
  });
});

export const POST = withApi(async (req: Request) => {
  verifyCsrf(req);
  const u = await requireUser();
  const provider = await pickEmbeddingProvider(u.id);
  if (!provider) {
    return NextResponse.json({
      ok: false,
      error: "No embedding provider configured. Add an API key in Settings → Models & Keys (OpenAI/OpenRouter/Ollama).",
    }, { status: 400 });
  }
  const notes = await db.note.findMany({ where: { userId: u.id }, select: { id: true } });
  for (const n of notes) {
    await enqueueEmbed(u.id, n.id);
  }
  return NextResponse.json({ ok: true, enqueued: notes.length });
});
