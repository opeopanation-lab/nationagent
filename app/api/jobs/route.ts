// Per-user job-run history + (admin-style) queue stats for the calling user.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { withApi } from "@/lib/errors";
import { getQueueStats, isQueueEnabled } from "@/lib/queue";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req: Request) => {
  const u = await requireUser();
  const url = new URL(req.url);
  const statusFilter = url.searchParams.get("status"); // optional: queued|running|completed|failed|dlq
  const limit = Math.min(200, Math.max(1, Number(url.searchParams.get("limit") || 50)));

  const where: any = { userId: u.id };
  if (statusFilter) where.status = statusFilter;

  const [runs, queue] = await Promise.all([
    db.jobRun.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      include: { automation: { select: { name: true, trigger: true } } },
    }),
    getQueueStats(),
  ]);

  return NextResponse.json({
    runs,
    queue,
    queueEnabled: isQueueEnabled(),
  });
});
