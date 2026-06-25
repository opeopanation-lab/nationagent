import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { withApi, NotFoundError } from "@/lib/errors";
import { taskUpdateSchema } from "@/lib/validation";
import { verifyCsrf } from "@/lib/csrf";

export const PATCH = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const body = taskUpdateSchema.parse(await req.json());
  const data: any = {};
  for (const k of ["title", "description", "status", "priority", "tags"] as const) {
    if (k in body && body[k] !== undefined) data[k] = body[k];
  }
  if ("dueAt" in body) data.dueAt = body.dueAt ? new Date(body.dueAt) : null;
  const r = await db.task.updateMany({ where: { id: params.id, userId: u.id }, data });
  if (!r.count) throw new NotFoundError();
  return NextResponse.json({ ok: true });
});

export const DELETE = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const r = await db.task.deleteMany({ where: { id: params.id, userId: u.id } });
  if (!r.count) throw new NotFoundError();
  return NextResponse.json({ ok: true });
});
