# Job queue

NationAgent uses **BullMQ + Redis** when available, and **in-process direct execution** as a transparent fallback. Both paths use the same `JobRun` table, the same `/api/jobs` endpoint, and the same `/jobs` UI — the only difference is whether retries with backoff are available.

## When to enable Redis

| Scenario | Recommendation |
|---|---|
| Single Docker container, low volume | Optional. Direct path works fine. |
| Want retries with exponential backoff | **Required.** |
| Want a long-running job to not block API requests | **Required.** |
| Multiple web replicas | **Required**, plus set `ENABLE_SCHEDULER=true` on exactly one instance |
| Bursty/scheduled workloads | **Required** for concurrency control |

## Enable it

Add to `.env`:

```env
REDIS_URL="redis://localhost:6379"
JOB_QUEUE_CONCURRENCY="5"          # parallel jobs per worker
JOB_DEFAULT_MAX_ATTEMPTS="3"       # retries with 5s, 25s, 125s backoff (exponential)
```

Restart. Health endpoint will show `features: { queue: true }`.

The included `docker-compose.yml` ships Redis as a sibling service automatically; no extra config needed beyond setting `AUTH_SECRET`.

## What you get

- **Live queue stats** at `/jobs` (waiting / active / completed / failed / delayed)
- **Per-attempt history** in the `JobRun` table — every retry is a separate `attempt` value with status `failed`, the final attempt that goes through all retries gets status `dlq` (dead-letter)
- **Retry from UI** — failed or dead-lettered runs have a retry button that re-enqueues the underlying automation
- **Bounded memory** — completed jobs are kept for 24h or 1000 entries (whichever first), failed jobs for 7 days
- **Per-automation max attempts** — configurable per automation from the UI, capped at 10
- **Concurrency** — `JOB_QUEUE_CONCURRENCY` controls how many jobs each worker processes in parallel

## Horizontal scaling

Run multiple containers of the same image:

```yaml
services:
  nationagent-web-1:
    environment:
      ENABLE_SCHEDULER: "true"     # cron-tick owner (exactly one)
      RUN_WORKER_IN_WEB: "true"    # also process jobs

  nationagent-web-2:
    environment:
      ENABLE_SCHEDULER: "false"    # follower
      RUN_WORKER_IN_WEB: "true"    # process jobs

  nationagent-worker-1:
    environment:
      ENABLE_SCHEDULER: "false"
      RUN_WORKER_IN_WEB: "true"    # worker-only (HTTP unused but harmless)
```

Both web replicas serve HTTP. Both web replicas + the worker container all pull from the same Redis queue. The cron-tick owner is the only one allowed to enqueue scheduled jobs (everyone can enqueue from "Run now" clicks). Switch to PostgreSQL when you do this — SQLite doesn't tolerate multi-process writers.

## Health check

`GET /api/health` returns:

```json
{
  "checks": {
    "queue": {
      "ok": true,
      "ms": 1,
      "details": { "waiting": 0, "active": 2, "completed": 547, "failed": 3, "delayed": 1 }
    }
  },
  "features": { "queue": true, "workerInWeb": true, "scheduler": true }
}
```

Use `/api/health` for Kubernetes liveness/readiness, Docker `HEALTHCHECK`, uptime monitoring — same endpoint for all.

## Internals

- `lib/queue.ts` — connection management, `enqueueAutomation`, `getQueueStats`, `startWorker`
- `lib/worker-runner.ts` — the actual `processAutomationJob` function called by both BullMQ worker and direct fallback
- `lib/scheduler.ts` — `node-cron` reads automations from DB and calls `enqueueAutomation`
- `prisma/schema.prisma` — `JobRun` model tracks every attempt; `Automation.maxAttempts` is configurable per row
- `instrumentation.ts` — boots scheduler + worker on Next startup, skipped during `next build`

## Production checklist

1. Set `REDIS_URL` to a managed Redis (Upstash, ElastiCache, MemoryStore, …)
2. Set `AUTH_SECRET` to a real value (`openssl rand -hex 32`)
3. Set `DATABASE_URL` to PostgreSQL if running multiple replicas
4. Set `ENABLE_SCHEDULER=true` on exactly ONE replica
5. Set `SENTRY_DSN` for job failure alerting (failed jobs auto-capture)
6. Tune `JOB_QUEUE_CONCURRENCY` based on what your jobs do (CPU-bound → low, IO-bound → higher)
