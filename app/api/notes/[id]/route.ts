import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { withApi, NotFoundError } from "@/lib/errors";
import { noteUpdateSchema } from "@/lib/validation";
import { verifyCsrf } from "@/lib/csrf";
import { enqueueEmbed } from "@/lib/queue";

export const PATCH = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const data = noteUpdateSchema.parse(await req.json());
  const r = await db.note.updateMany({ where: { id: params.id, userId: u.id }, data });
  if (!r.count) throw new NotFoundError();
  // Re-embed when text content changes
  if ("title" in data || "body" in data) {
    enqueueEmbed(u.id, params.id).catch(() => {});
  }
  return NextResponse.json({ ok: true });
});

export const DELETE = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  // Embeddings cascade via FK
  const r = await db.note.deleteMany({ where: { id: params.id, userId: u.id } });
  if (!r.count) throw new NotFoundError();
  return NextResponse.json({ ok: true });
});
