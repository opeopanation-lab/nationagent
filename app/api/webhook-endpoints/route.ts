// Authenticated CRUD for the user's webhook endpoints.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withApi } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { createEndpoint, listEndpoints } from "@/lib/webhooks";
import { z } from "zod";

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const u = await requireUser();
  const endpoints = await listEndpoints(u.id);
  return NextResponse.json({ endpoints });
});

export const POST = withApi(async (req: Request) => {
  verifyCsrf(req);
  const u = await requireUser();
  const { name } = z.object({ name: z.string().min(1).max(120) }).parse(await req.json());
  const ep = await createEndpoint(u.id, name);
  // The secret is returned ONCE on create
  return NextResponse.json({ id: ep.id, secret: ep.secret });
});
