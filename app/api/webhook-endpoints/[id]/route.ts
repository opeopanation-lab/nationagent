import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withApi, NotFoundError } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { deleteEndpoint, rotateSecret, setEndpointEnabled } from "@/lib/webhooks";
import { z } from "zod";

export const DELETE = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const ok = await deleteEndpoint(u.id, params.id);
  if (!ok) throw new NotFoundError();
  return NextResponse.json({ ok: true });
});

export const PATCH = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const body = z.object({ enabled: z.boolean().optional() }).parse(await req.json());
  if ("enabled" in body && typeof body.enabled === "boolean") {
    const ok = await setEndpointEnabled(u.id, params.id, body.enabled);
    if (!ok) throw new NotFoundError();
  }
  return NextResponse.json({ ok: true });
});

// POST = rotate secret. Returns the new plain secret ONCE.
export const POST = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const secret = await rotateSecret(u.id, params.id);
  if (!secret) throw new NotFoundError();
  return NextResponse.json({ secret });
});
