// Tests for the queue abstraction. Because BullMQ requires Redis, we exercise
// the in-process fallback path (REDIS_URL unset → direct execution).
import { describe, it, expect, vi } from "vitest";
import { db } from "@/lib/db";
import { enqueueAutomation, isQueueEnabled, getQueueStats } from "@/lib/queue";

async function makeUser() {
  return await db.user.create({
    data: { email: `q-${Date.now()}-${Math.random()}@x.com`, name: "Q", passwordHash: "x" },
  });
}

describe("queue - fallback path (no Redis)", () => {
  it("isQueueEnabled returns false without REDIS_URL", () => {
    // setup.ts does not set REDIS_URL
    expect(isQueueEnabled()).toBe(false);
  });

  it("getQueueStats returns null without REDIS_URL", async () => {
    expect(await getQueueStats()).toBeNull();
  });

  it("enqueueAutomation runs directly and creates a JobRun row", async () => {
    const u = await makeUser();
    const a = await db.automation.create({
      data: {
        userId: u.id, name: "Direct test",
        trigger: "* * * * *", action: "shell",
        payload: JSON.stringify({ command: "echo direct", target: "local" }),
        enabled: true,
      },
    });
    const { jobRunId, mode } = await enqueueAutomation(a, { source: "manual" });
    expect(mode).toBe("direct");
    expect(jobRunId).toBeTruthy();

    const run = await db.jobRun.findUnique({ where: { id: jobRunId } });
    expect(run?.status).toBe("completed");
    expect(run?.source).toBe("local");
    expect(run?.queue).toBe("manual");
    expect(run?.summary).toMatch(/exit 0/);
  });

  it("captures errors into the JobRun (status=dlq) instead of throwing on direct path", async () => {
    const u = await makeUser();
    const a = await db.automation.create({
      data: {
        userId: u.id, name: "fail test",
        trigger: "* * * * *", action: "shell",
        payload: JSON.stringify({ command: "rm -rf /", target: "local" }),
        enabled: true,
        maxAttempts: 1,
      },
    });
    await enqueueAutomation(a, { source: "manual" });
    const runs = await db.jobRun.findMany({ where: { automationId: a.id } });
    expect(runs[0].status).toBe("dlq");
    expect(runs[0].error).toMatch(/not in the allow-list/);
  });

  it("invoke action records summary with timing", async () => {
    vi.spyOn(global, "fetch").mockImplementation(async (url: any) => {
      const s = String(url);
      if (s.includes("geocoding-api")) return new Response(JSON.stringify({ results: [{ name: "Lagos", country: "NG", latitude: 6.5, longitude: 3.4 }] }), { status: 200 });
      return new Response(JSON.stringify({ current: { temperature_2m: 28 }, daily: {} }), { status: 200 });
    });
    const u = await makeUser();
    // Install weather first
    const { encrypt } = await import("@/lib/crypto");
    await db.connectorInstall.create({
      data: { userId: u.id, slug: "weather", kind: "connector", enabled: true, configCipher: encrypt("{}") },
    });
    const a = await db.automation.create({
      data: {
        userId: u.id, name: "wx",
        trigger: "* * * * *", action: "invoke",
        payload: JSON.stringify({ slug: "weather", action: "forecast", input: { city: "Lagos" } }),
        enabled: true,
      },
    });
    await enqueueAutomation(a, { source: "cron" });
    const run = (await db.jobRun.findMany({ where: { automationId: a.id }, orderBy: { createdAt: "desc" } }))[0];
    expect(run.status).toBe("completed");
    expect(run.summary).toMatch(/weather\/forecast/);
    expect(run.queue).toBe("cron");
  });

  it("multiple runs of the same automation create separate JobRun rows", async () => {
    const u = await makeUser();
    const a = await db.automation.create({
      data: {
        userId: u.id, name: "rerun",
        trigger: "* * * * *", action: "shell",
        payload: JSON.stringify({ command: "echo run", target: "local" }),
        enabled: true,
      },
    });
    await enqueueAutomation(a);
    await enqueueAutomation(a);
    await enqueueAutomation(a);
    const runs = await db.jobRun.findMany({ where: { automationId: a.id } });
    expect(runs.length).toBe(3);
    expect(runs.every(r => r.status === "completed")).toBe(true);
  });
});
