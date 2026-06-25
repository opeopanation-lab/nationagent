// Prometheus-format metrics endpoint.
// Access is controlled by METRICS_TOKEN: if unset, the endpoint is public on the
// loopback / private network (intended use is scraping inside a cluster behind
// firewall / network policy). If set, the scraper must pass it as Bearer token.
import { NextResponse } from "next/server";
import { metrics, renderMetrics } from "@/lib/metrics";
import { getQueueStats } from "@/lib/queue";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const required = process.env.METRICS_TOKEN;
  if (required) {
    const auth = req.headers.get("authorization") || "";
    if (auth !== `Bearer ${required}`) {
      return new NextResponse("unauthorized", { status: 401 });
    }
  }

  // Populate runtime gauges right before serializing
  const mem = process.memoryUsage();
  metrics.processUptime.set(Math.floor(process.uptime()));
  metrics.processMemoryRss.set(mem.rss);
  metrics.processMemoryHeapUsed.set(mem.heapUsed);

  try {
    const q = await getQueueStats();
    if (q) {
      metrics.queueWaiting.set(q.waiting);
      metrics.queueActive.set(q.active);
      metrics.queueCompleted.set(q.completed);
      metrics.queueFailed.set(q.failed);
      metrics.queueDelayed.set(q.delayed);
    }
  } catch { /* queue not configured */ }

  return new NextResponse(renderMetrics(), {
    status: 200,
    headers: {
      "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
