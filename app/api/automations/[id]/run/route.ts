import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { withApi, NotFoundError } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { enqueueAutomation } from "@/lib/queue";

export const POST = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const a = await db.automation.findFirst({ where: { id: params.id, userId: u.id } });
  if (!a) throw new NotFoundError();
  const result = await enqueueAutomation(a, { source: "manual" });
  return NextResponse.json({ ok: true, ...result });
});
