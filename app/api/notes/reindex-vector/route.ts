// Backfills the pgvector `embedding` column from the legacy JSON `vector` column
// for every NoteEmbedding row of the current user. Only meaningful on Postgres;
// no-ops on SQLite. Safe to call repeatedly — it only touches rows whose
// `embedding` is NULL.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withApi } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { isPgVectorAvailable, backfillEmbeddingsForUser, pgVectorStats } from "@/lib/pgvector";

export const dynamic = "force-dynamic";

export const POST = withApi(async (req: Request) => {
  verifyCsrf(req);
  const u = await requireUser();
  if (!(await isPgVectorAvailable())) {
    return NextResponse.json({
      ok: false,
      reason: "pgvector_unavailable",
      message: "This server is not running on Postgres with the `vector` extension. Switch DATABASE_URL to postgresql://… and run `npm run db:migrate`.",
    }, { status: 400 });
  }
  const before = await pgVectorStats(u.id);
  const { updated } = await backfillEmbeddingsForUser(u.id);
  const after = await pgVectorStats(u.id);
  return NextResponse.json({
    ok: true,
    updated,
    before,
    after,
  });
});
