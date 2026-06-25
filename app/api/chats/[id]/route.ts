import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { withApi, NotFoundError } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { z } from "zod";

const updateSchema = z.object({ title: z.string().max(300).optional(), model: z.string().max(200).optional() });

export const GET = withApi(async (_req: Request, { params }: { params: { id: string } }) => {
  const u = await requireUser();
  const chat = await db.chat.findFirst({
    where: { id: params.id, userId: u.id },
    include: { messages: { orderBy: { createdAt: "asc" } } },
  });
  if (!chat) throw new NotFoundError();
  return NextResponse.json({ chat });
});

export const PATCH = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const body = updateSchema.parse(await req.json());
  const r = await db.chat.updateMany({ where: { id: params.id, userId: u.id }, data: body });
  if (!r.count) throw new NotFoundError();
  return NextResponse.json({ ok: true });
});

export const DELETE = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const r = await db.chat.deleteMany({ where: { id: params.id, userId: u.id } });
  if (!r.count) throw new NotFoundError();
  return NextResponse.json({ ok: true });
});
