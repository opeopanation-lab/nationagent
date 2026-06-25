import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { withApi, NotFoundError } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";

export const DELETE = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const r = await db.apiKey.deleteMany({ where: { id: params.id, userId: u.id } });
  if (!r.count) throw new NotFoundError();
  return NextResponse.json({ ok: true });
});
