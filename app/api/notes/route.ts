import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { withApi } from "@/lib/errors";
import { noteCreateSchema } from "@/lib/validation";
import { verifyCsrf } from "@/lib/csrf";
import { enqueueEmbed } from "@/lib/queue";

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const u = await requireUser();
  const notes = await db.note.findMany({
    where: { userId: u.id },
    orderBy: [{ pinned: "desc" }, { updatedAt: "desc" }],
  });
  return NextResponse.json({ notes });
});

export const POST = withApi(async (req: Request) => {
  verifyCsrf(req);
  const u = await requireUser();
  const data = noteCreateSchema.parse(await req.json());
  const note = await db.note.create({ data: { userId: u.id, ...data } });
  // Index in the background — never blocks the API response
  enqueueEmbed(u.id, note.id).catch(() => {});
  return NextResponse.json({ note });
});
