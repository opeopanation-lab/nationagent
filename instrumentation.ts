// Next.js instrumentation hook. Runs once at server startup.
// - Initializes Sentry for the matching runtime
// - Boots the cron scheduler (enqueues jobs)
// - Boots the BullMQ worker (consumes jobs)
//
// IMPORTANT: this also runs during `next build` for static analysis. We MUST
// skip background work in that case or the build hangs forever.
export async function register() {
  const isBuild =
    process.env.NEXT_PHASE === "phase-production-build" ||
    process.env.NEXT_PHASE === "phase-export";

  if (process.env.NEXT_RUNTIME === "nodejs") {
    await import("./sentry.server.config");
    if (isBuild) return;
    const { startScheduler } = await import("./lib/scheduler");
    startScheduler();
    if (process.env.RUN_WORKER_IN_WEB !== "false") {
      const { startWorker } = await import("./lib/queue");
      startWorker();
    }
  } else if (process.env.NEXT_RUNTIME === "edge") {
    await import("./sentry.edge.config");
  }
}

export async function onRequestError(
  err: unknown,
  request: { path: string; method: string; headers: Record<string, string | string[] | undefined> },
  context: { routerKind: string; routePath: string; routeType: string }
) {
  try {
    const Sentry = await import("@sentry/nextjs");
    Sentry.captureRequestError(err, request, context);
  } catch {}
}
