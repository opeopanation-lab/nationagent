// The actual work executed by either the BullMQ worker or the direct fallback.
// Updates the JobRun row throughout its lifecycle.
import { db } from "./db";
import { runShell } from "./shell";
import { invoke } from "./runtime";
import { chatComplete, ProviderId } from "./providers";
import { decrypt } from "./crypto";
import { logger } from "./logger";
import { captureException } from "./observability";
import { metrics } from "./metrics";
import type { AutomationJobData } from "./queue";

export async function processAutomationJob(data: AutomationJobData, attempt: number): Promise<string> {
  const started = Date.now();
  const log = logger.child({ jobRunId: data.jobRunId, automationId: data.automationId, attempt });

  // Mark running
  await db.jobRun.update({
    where: { id: data.jobRunId },
    data: { status: "running", attempt, startedAt: new Date() },
  }).catch(() => {});

  let payload: any = {};
  try { payload = JSON.parse(data.payload || "{}"); } catch {}

  let summary = "";
  try {
    if (data.action === "shell") {
      const target = payload.target === "termux" ? "termux" : "local";
      const res = await runShell(target, payload.command || "echo ok", data.userId);
      await db.shellRun.create({
        data: {
          userId: data.userId, command: payload.command || "",
          stdout: res.stdout, stderr: res.stderr, exitCode: res.exitCode,
          durationMs: res.durationMs, source: target,
        },
      });
      if (res.exitCode !== 0) throw new Error(res.stderr || `exit ${res.exitCode}`);
      summary = `shell ${target}: exit 0 (${res.durationMs}ms)`;
    } else if (data.action === "invoke") {
      const res = await invoke(data.userId, payload.slug, payload.action, payload.input || {});
      if (!res.ok) throw new Error(res.error || "invoke failed");
      summary = `invoked ${payload.slug}/${payload.action}: ok (${res.ms}ms)`;
    } else if (data.action === "chat") {
      const order: ProviderId[] = ["openrouter", "openai", "anthropic", "groq"];
      let used: { provider: ProviderId; key: string; model: string } | null = null;
      for (const provider of order) {
        const k = await db.apiKey.findFirst({ where: { userId: data.userId, provider } });
        if (k) {
          const key = decrypt(k.keyCipher);
          const defaults: Record<ProviderId, string> = {
            openrouter: "anthropic/claude-3.5-sonnet",
            openai: "gpt-4o-mini",
            anthropic: "claude-3-5-sonnet-latest",
            groq: "llama-3.3-70b-versatile",
            ollama: "llama3.2",
          };
          used = { provider, key, model: defaults[provider] };
          break;
        }
      }
      if (!used) throw new Error("No model provider configured for chat automation");
      const reply = await chatComplete({
        provider: used.provider, key: used.key, model: used.model,
        messages: [
          { role: "system", content: "You are NationAgent, summarizing scheduled briefings." },
          { role: "user", content: String(payload.prompt || "Hello") },
        ],
      });
      await db.note.create({
        data: { userId: data.userId, title: `${data.name} — ${new Date().toLocaleString()}`, body: reply },
      });
      summary = `chat ${used.provider}: ${reply.length} chars saved as note`;
    } else if (data.action === "webhook") {
      const r = await fetch(payload.url, {
        method: payload.method || "POST",
        headers: { "Content-Type": "application/json", ...(payload.headers || {}) },
        body: payload.body
          ? (typeof payload.body === "string" ? payload.body : JSON.stringify(payload.body))
          : undefined,
      });
      if (!r.ok) throw new Error(`webhook returned ${r.status}`);
      summary = `webhook ${payload.url}: ${r.status}`;
    } else {
      throw new Error(`Unknown action: ${data.action}`);
    }

    const ms = Date.now() - started;
    await db.jobRun.update({
      where: { id: data.jobRunId },
      data: { status: "completed", summary, ms, finishedAt: new Date() },
    }).catch(() => {});
    if (data.automationId) {
      await db.automation.update({
        where: { id: data.automationId },
        data: { lastRunAt: new Date() },
      }).catch(() => {});
    }
    metrics.jobRuns.inc({ action: data.action, ok: "true" });
    log.info({ ms, summary }, "Job ok");
    return summary;
  } catch (e: any) {
    const ms = Date.now() - started;
    const errMsg = e?.message || String(e);
    const jobRun = await db.jobRun.findUnique({ where: { id: data.jobRunId } });
    const isFinalAttempt = jobRun ? attempt >= jobRun.maxAttempts : true;
    await db.jobRun.update({
      where: { id: data.jobRunId },
      data: {
        status: isFinalAttempt ? "dlq" : "failed",
        error: errMsg.slice(0, 2000),
        ms,
        finishedAt: new Date(),
      },
    }).catch(() => {});
    if (data.automationId) {
      await db.automation.update({
        where: { id: data.automationId },
        data: { lastRunAt: new Date() },
      }).catch(() => {});
    }
    metrics.jobRuns.inc({ action: data.action, ok: "false" });
    log.warn({ err: errMsg, attempt, ms, final: isFinalAttempt }, "Job failed");
    captureException(e, {
      userId: data.userId,
      automationId: data.automationId,
      action: data.action,
      jobRunId: data.jobRunId,
      attempt,
      kind: "job_run",
    });
    throw e; // BullMQ uses the throw to trigger retry/backoff
  }
}
