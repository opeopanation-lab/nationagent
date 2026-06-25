import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withApi } from "@/lib/errors";
import { listDeliveries } from "@/lib/webhooks";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  const u = await requireUser();
  const url = new URL(req.url);
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") || 50)));
  const deliveries = await listDeliveries(u.id, { endpointId: params.id, limit });
  return NextResponse.json({ deliveries });
});
