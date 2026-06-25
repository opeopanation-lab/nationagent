// Cron scheduler. Reads automations from the DB and enqueues jobs.
// Enqueueing goes through lib/queue.ts which either:
//   1. Hands the job to BullMQ (when REDIS_URL is set), OR
//   2. Runs the job directly in-process (single-node fallback)
import cron, { ScheduledTask } from "node-cron";
import { db } from "./db";
import { logger } from "./logger";
import { env } from "./env";
import { enqueueAutomation } from "./queue";
import { createBackup, pruneBackups, shouldBeWeekly, isSqlite } from "./backup";
import { purgeStaleTokens } from "./auth-tokens";
import { isWebhookTrigger } from "./webhooks";
import { captureException } from "./observability";

interface Job { task: ScheduledTask; signature: string; }
const jobs = new Map<string, Job>();

function sigOf(a: { trigger: string; action: string; payload: string; enabled: boolean; maxAttempts: number }) {
  return `${a.enabled ? 1 : 0}|${a.trigger}|${a.action}|${a.payload}|${a.maxAttempts}`;
}

/** Public wrapper used by the "Run now" button. */
export async function runAutomation(a: { id: string; userId: string; name: string; action: string; payload: string; maxAttempts?: number }) {
  const res = await enqueueAutomation(a, { source: "manual" });
  return res.mode === "queued"
    ? `Queued (jobRunId: ${res.jobRunId})`
    : `Ran directly (jobRunId: ${res.jobRunId})`;
}

async function syncJobs() {
  const automations = await db.automation.findMany();
  const seen = new Set<string>();
  for (const a of automations) {
    seen.add(a.id);
    const sig = sigOf(a);
    const existing = jobs.get(a.id);
    if (existing && existing.signature === sig) continue;
    if (existing) {
      existing.task.stop();
      jobs.delete(a.id);
    }
    if (!a.enabled) continue;
    // Webhook-triggered automations are event-driven; cron tick ignores them.
    if (isWebhookTrigger(a.trigger)) continue;
    if (!cron.validate(a.trigger)) {
      logger.warn({ automationId: a.id, trigger: a.trigger }, "Invalid cron; skipping");
      continue;
    }
    const task = cron.schedule(a.trigger, async () => {
      try {
        await enqueueAutomation(a, { source: "cron" });
      } catch (e) {
        logger.error({ err: e, automationId: a.id }, "Failed to enqueue cron job");
      }
    });
    task.start();
    jobs.set(a.id, { task, signature: sig });
    logger.info({ automationId: a.id, trigger: a.trigger }, "Scheduled");
  }
  for (const id of jobs.keys()) {
    if (!seen.has(id)) {
      jobs.get(id)?.task.stop();
      jobs.delete(id);
      logger.info({ automationId: id }, "Unscheduled");
    }
  }
}

let started = false;
let syncInterval: NodeJS.Timeout | null = null;
let backupTask: ScheduledTask | null = null;
let tokenPurgeTask: ScheduledTask | null = null;

async function runScheduledBackup() {
  if (!isSqlite()) return; // only SQLite uses our backup engine
  try {
    const kind = shouldBeWeekly() ? "weekly" : "daily";
    const b = await createBackup(kind);
    logger.info({ id: b.id, kind, bytes: b.bytes }, "Scheduled backup completed");
    const pruned = await pruneBackups();
    if (pruned.length) logger.info({ pruned }, "Backup retention applied");
  } catch (e: any) {
    logger.error({ err: e?.message }, "Scheduled backup failed");
    captureException(e, { kind: "scheduled_backup" });
  }
}

export function startScheduler() {
  if (started) return;
  if (!env.ENABLE_SCHEDULER) {
    logger.info("Scheduler disabled by env");
    return;
  }
  started = true;
  logger.info("Starting scheduler");
  setTimeout(() => { syncJobs().catch((e) => logger.error({ err: e }, "Initial sync failed")); }, 2000);
  syncInterval = setInterval(() => {
    syncJobs().catch((e) => logger.error({ err: e }, "Sync failed"));
  }, 30_000);
  syncInterval.unref?.();

  if (env.BACKUP_AUTO && isSqlite()) {
    if (cron.validate(env.BACKUP_CRON)) {
      backupTask = cron.schedule(env.BACKUP_CRON, () => { runScheduledBackup().catch(() => {}); });
      backupTask.start();
      logger.info({ cron: env.BACKUP_CRON, keepDaily: env.BACKUP_DAILY_KEEP, keepWeekly: env.BACKUP_WEEKLY_KEEP }, "Backup cron scheduled");
    } else {
      logger.warn({ cron: env.BACKUP_CRON }, "Invalid BACKUP_CRON; skipping auto-backup");
    }
  }

  // Hourly purge of stale auth tokens (expired or already used)
  tokenPurgeTask = cron.schedule("23 * * * *", async () => {
    try {
      const n = await purgeStaleTokens();
      if (n > 0) logger.info({ purged: n }, "Stale auth tokens purged");
    } catch (e) {
      logger.warn({ err: (e as Error).message }, "Token purge failed");
    }
  });
  tokenPurgeTask.start();
}

export function stopScheduler() {
  for (const { task } of jobs.values()) task.stop();
  jobs.clear();
  if (syncInterval) {
    clearInterval(syncInterval);
    syncInterval = null;
  }
  if (backupTask) {
    backupTask.stop();
    backupTask = null;
  }
  if (tokenPurgeTask) {
    tokenPurgeTask.stop();
    tokenPurgeTask = null;
  }
  started = false;
}
