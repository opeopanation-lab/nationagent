import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withApi } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { disconnect } from "@/lib/oauth";

export const DELETE = withApi(async (req: Request, { params }: { params: { slug: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  await disconnect(u.id, params.slug);
  return NextResponse.json({ ok: true });
});
