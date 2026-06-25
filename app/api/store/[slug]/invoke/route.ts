import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { invoke } from "@/lib/runtime";
import { withApi } from "@/lib/errors";
import { storeInvokeSchema } from "@/lib/validation";
import { rateLimitFromRequest } from "@/lib/rate-limit";
import { verifyCsrf } from "@/lib/csrf";

export const POST = withApi(async (req: Request, { params }: { params: { slug: string } }) => {
  verifyCsrf(req);
  rateLimitFromRequest(req, "invoke", { max: 60, windowMs: 60_000 });
  const u = await requireUser();
  const { action, input } = storeInvokeSchema.parse(await req.json());
  // Slug arrives as "m.something" for marketplace apps; runtime.invoke handles both paths
  const res = await invoke(u.id, decodeURIComponent(params.slug), action, input);
  return NextResponse.json(res);
});
