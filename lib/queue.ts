// Job queue abstraction. Uses BullMQ + Redis when REDIS_URL is set, otherwise
// runs jobs in-process synchronously (single-node deployments still work).
import { Queue, Worker, QueueEvents, type Job, type JobsOptions } from "bullmq";
import IORedis from "ioredis";
import { env } from "./env";
import { logger } from "./logger";
import { db } from "./db";
import { captureException } from "./observability";

export const QUEUE_NAME = "nationagent.automation";
export const EMBED_QUEUE_NAME = "nationagent.embed";

export type AutomationJobData = {
  automationId?: string;
  userId: string;
  name: string;
  action: string;
  payload: string; // JSON string
  jobRunId: string; // we pre-create a JobRun row to track everything
};

export type EmbedJobData = { userId: string; noteId: string };

let redisConn: IORedis | null = null;
let queue: Queue<AutomationJobData> | null = null;
let queueEvents: QueueEvents | null = null;
let worker: Worker<AutomationJobData> | null = null;
let embedQueue: Queue<EmbedJobData> | null = null;
let embedWorker: Worker<EmbedJobData> | null = null;

function buildRedis(): IORedis | null {
  if (!env.REDIS_URL) return null;
  if (redisConn) return redisConn;
  try {
    redisConn = new IORedis(env.REDIS_URL, {
      maxRetriesPerRequest: null,     // BullMQ requires null
      enableReadyCheck: true,
      lazyConnect: false,
    });
    redisConn.on("error", (e) => logger.warn({ err: e.message }, "Redis error"));
    redisConn.on("connect", () => logger.info("Redis connected"));
    return redisConn;
  } catch (e: any) {
    logger.warn({ err: e?.message }, "Failed to connect to Redis; running without queue");
    redisConn = null;
    return null;
  }
}

export function getQueue(): Queue<AutomationJobData> | null {
  if (queue) return queue;
  const conn = buildRedis();
  if (!conn) return null;
  // BullMQ vendors its own ioredis copy; cast to avoid duplicate-type collision.
  queue = new Queue<AutomationJobData>(QUEUE_NAME, { connection: conn as any });
  queueEvents = new QueueEvents(QUEUE_NAME, { connection: conn.duplicate() as any });
  return queue;
}

/** True if BullMQ is wired up; false if we'll fall back to direct execution. */
export function isQueueEnabled(): boolean {
  return !!env.REDIS_URL;
}

export interface EnqueueOptions {
  /** "manual" for ad-hoc runs (Run-now button), "cron" for scheduled triggers. */
  source?: "manual" | "cron";
  /** Idempotency key — BullMQ deduplicates jobs with the same name+id within a short window. */
  jobId?: string;
  /** Override the default max attempts. */
  maxAttempts?: number;
}

/**
 * Enqueue an automation. Pre-creates a JobRun row so the UI can show the queued state.
 * Returns the JobRun id.
 * Falls back to direct execution when Redis isn't configured.
 */
export async function enqueueAutomation(
  a: { id: string; userId: string; name: string; action: string; payload: string; maxAttempts?: number },
  opts: EnqueueOptions = {}
): Promise<{ jobRunId: string; mode: "queued" | "direct" }> {
  const attempts = opts.maxAttempts ?? a.maxAttempts ?? env.JOB_DEFAULT_MAX_ATTEMPTS;
  const jobRun = await db.jobRun.create({
    data: {
      userId: a.userId,
      automationId: a.id,
      queue: opts.source || "manual",
      name: a.name,
      payload: a.payload,
      status: "queued",
      maxAttempts: attempts,
      source: env.REDIS_URL ? "bullmq" : "local",
    },
  });

  const data: AutomationJobData = {
    automationId: a.id,
    userId: a.userId,
    name: a.name,
    action: a.action,
    payload: a.payload,
    jobRunId: jobRun.id,
  };

  const q = getQueue();
  if (q) {
    const jobOpts: JobsOptions = {
      attempts,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { age: 24 * 3600, count: 1000 },
      removeOnFail: { age: 7 * 24 * 3600, count: 1000 },
      jobId: opts.jobId,
    };
    await q.add(a.name, data, jobOpts);
    return { jobRunId: jobRun.id, mode: "queued" };
  }

  // Fallback: run directly in the calling process (existing behavior)
  const { processAutomationJob } = await import("./worker-runner");
  // Fire and forget but await for "manual" so the API caller gets a summary
  try {
    await processAutomationJob(data, /* attempt */ 1);
  } catch (e: any) {
    // already recorded in JobRun by processAutomationJob
    captureException(e, { userId: a.userId, automationId: a.id, kind: "automation_direct" });
  }
  return { jobRunId: jobRun.id, mode: "direct" };
}

/** Live queue stats for the admin UI. Returns null when Redis is not configured. */
export async function getQueueStats() {
  const q = getQueue();
  if (!q) return null;
  const [waiting, active, completed, failed, delayed] = await Promise.all([
    q.getWaitingCount(),
    q.getActiveCount(),
    q.getCompletedCount(),
    q.getFailedCount(),
    q.getDelayedCount(),
  ]);
  return { waiting, active, completed, failed, delayed };
}

/** Recent failed jobs for the admin UI (BullMQ persisted state). */
export async function getFailedJobs(limit = 20) {
  const q = getQueue();
  if (!q) return [];
  const jobs = await q.getFailed(0, limit - 1);
  return jobs.map((j) => ({
    id: j.id,
    name: j.name,
    failedReason: j.failedReason,
    attemptsMade: j.attemptsMade,
    timestamp: j.timestamp,
    data: { jobRunId: (j.data as any)?.jobRunId, automationId: (j.data as any)?.automationId },
  }));
}

/** Manually retry a failed job (admin action). */
export async function retryFailedJob(jobId: string): Promise<boolean> {
  const q = getQueue();
  if (!q) return false;
  const job = await q.getJob(jobId);
  if (!job) return false;
  await job.retry();
  return true;
}

/** Enqueue (or directly run) a note-embedding job. */
export async function enqueueEmbed(userId: string, noteId: string): Promise<{ mode: "queued" | "direct" }> {
  const conn = buildRedis();
  if (conn) {
    if (!embedQueue) embedQueue = new Queue<EmbedJobData>(EMBED_QUEUE_NAME, { connection: conn as any });
    await embedQueue.add("embed", { userId, noteId }, {
      attempts: 3,
      backoff: { type: "exponential", delay: 5_000 },
      removeOnComplete: { age: 24 * 3600, count: 1000 },
      removeOnFail: { age: 7 * 24 * 3600, count: 500 },
      jobId: `embed:${noteId}`, // dedupe rapid edits
    });
    return { mode: "queued" };
  }
  // Fallback: index synchronously. Fire-and-forget to avoid blocking the API caller.
  (async () => {
    try {
      const { indexNote } = await import("./embeddings");
      await indexNote(userId, noteId);
    } catch (e: any) {
      logger.warn({ err: e?.message, noteId }, "Inline note indexing failed");
      captureException(e, { userId, noteId, kind: "embed_inline" });
    }
  })().catch(() => {});
  return { mode: "direct" };
}

/** Start an in-process worker. Idempotent. */
export function startWorker() {
  if (worker) return worker;
  const conn = buildRedis();
  if (!conn) {
    logger.info("Worker not started (REDIS_URL unset → using in-process execution)");
    return null;
  }
  // Lazy import to avoid loading the runtime in route handlers that don't need it
  worker = new Worker<AutomationJobData>(
    QUEUE_NAME,
    async (job: Job<AutomationJobData>) => {
      const { processAutomationJob } = await import("./worker-runner");
      return await processAutomationJob(job.data, job.attemptsMade + 1);
    },
    {
      connection: conn.duplicate() as any,
      concurrency: env.JOB_QUEUE_CONCURRENCY,
      autorun: true,
    }
  );
  worker.on("failed", (job, err) => {
    logger.warn({ jobId: job?.id, attempts: job?.attemptsMade, err: err.message }, "Job failed");
  });
  worker.on("completed", (job) => {
    logger.info({ jobId: job.id, ms: Date.now() - job.timestamp }, "Job completed");
  });
  worker.on("error", (err) => {
    logger.error({ err: err.message }, "Worker error");
    captureException(err, { kind: "worker" });
  });
  logger.info({ concurrency: env.JOB_QUEUE_CONCURRENCY }, "Worker started");

  // Embedding worker (separate queue, lower priority concurrency)
  if (!embedWorker) {
    embedWorker = new Worker<EmbedJobData>(
      EMBED_QUEUE_NAME,
      async (job: Job<EmbedJobData>) => {
        const { indexNote } = await import("./embeddings");
        return await indexNote(job.data.userId, job.data.noteId);
      },
      {
        connection: conn.duplicate() as any,
        concurrency: Math.max(1, Math.floor(env.JOB_QUEUE_CONCURRENCY / 2)),
        autorun: true,
      }
    );
    embedWorker.on("failed", (job, err) => {
      logger.warn({ jobId: job?.id, attempts: job?.attemptsMade, err: err.message }, "Embed job failed");
    });
    embedWorker.on("error", (err) => {
      logger.error({ err: err.message }, "Embed worker error");
      captureException(err, { kind: "embed_worker" });
    });
    logger.info("Embed worker started");
  }

  return worker;
}

export async function stopWorker() {
  if (worker) { await worker.close(); worker = null; }
  if (embedWorker) { await embedWorker.close(); embedWorker = null; }
  if (queueEvents) { await queueEvents.close(); queueEvents = null; }
  if (queue) { await queue.close(); queue = null; }
  if (embedQueue) { await embedQueue.close(); embedQueue = null; }
  if (redisConn) {
    redisConn.disconnect();
    redisConn = null;
  }
}
