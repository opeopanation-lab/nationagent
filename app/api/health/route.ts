import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { isEnabled as sentryEnabled } from "@/lib/observability";
import { isQueueEnabled, getQueueStats } from "@/lib/queue";

export const dynamic = "force-dynamic";

export async function GET() {
  const startedAt = process.uptime();
  const checks: Record<string, { ok: boolean; ms?: number; error?: string; details?: any }> = {};

  // DB ping
  const t0 = Date.now();
  try {
    await db.$queryRaw`SELECT 1`;
    checks.database = { ok: true, ms: Date.now() - t0 };
  } catch (e: any) {
    checks.database = { ok: false, ms: Date.now() - t0, error: e?.message };
  }

  // Redis ping (only if configured)
  if (isQueueEnabled()) {
    const tq = Date.now();
    try {
      const stats = await getQueueStats();
      checks.queue = { ok: true, ms: Date.now() - tq, details: stats };
    } catch (e: any) {
      checks.queue = { ok: false, ms: Date.now() - tq, error: e?.message };
    }
  }

  const ok = Object.values(checks).every((c) => c.ok);
  return NextResponse.json(
    {
      status: ok ? "healthy" : "degraded",
      version: process.env.npm_package_version || "1.0.0",
      uptimeSec: Math.floor(startedAt),
      timestamp: new Date().toISOString(),
      checks,
      features: {
        sentry: sentryEnabled(),
        scheduler: process.env.ENABLE_SCHEDULER !== "false",
        queue: isQueueEnabled(),
        workerInWeb: process.env.RUN_WORKER_IN_WEB !== "false",
      },
    },
    { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } }
  );
}
