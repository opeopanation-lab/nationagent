import { describe, it, expect, vi } from "vitest";
import { db } from "@/lib/db";
import { runAutomation } from "@/lib/scheduler";

async function makeUser() {
  return await db.user.create({
    data: { email: `sch-${Date.now()}-${Math.random()}@x.com`, name: "S", passwordHash: "x" },
  });
}

describe("scheduler - runAutomation (in-process fallback)", () => {
  it("executes a shell automation, records JobRun + lastRunAt", async () => {
    const u = await makeUser();
    const a = await db.automation.create({
      data: {
        userId: u.id, name: "Echo test",
        trigger: "* * * * *", action: "shell",
        payload: JSON.stringify({ command: "echo automated", target: "local" }),
        enabled: true,
      },
    });
    const summary = await runAutomation(a);
    expect(summary).toMatch(/Ran directly|Queued/);

    // JobRun row reflects completion
    const runs = await db.jobRun.findMany({ where: { userId: u.id, automationId: a.id } });
    expect(runs.length).toBe(1);
    expect(runs[0].status).toBe("completed");
    expect(runs[0].summary).toMatch(/exit 0/);

    // Shell run row exists
    const shellRuns = await db.shellRun.findMany({ where: { userId: u.id } });
    expect(shellRuns.length).toBe(1);
    expect(shellRuns[0].stdout).toContain("automated");

    const after = await db.automation.findUnique({ where: { id: a.id } });
    expect(after?.lastRunAt).toBeTruthy();
  });

  it("webhook action POSTs and records summary in JobRun", async () => {
    const u = await makeUser();
    const fetchSpy = vi.spyOn(global, "fetch").mockResolvedValue(new Response("ok", { status: 200 }));
    const a = await db.automation.create({
      data: {
        userId: u.id, name: "ping",
        trigger: "* * * * *", action: "webhook",
        payload: JSON.stringify({ url: "https://example.com/hook", method: "POST", body: { x: 1 } }),
        enabled: true,
      },
    });
    await runAutomation(a);
    expect(fetchSpy).toHaveBeenCalledWith("https://example.com/hook", expect.objectContaining({ method: "POST" }));
    const runs = await db.jobRun.findMany({ where: { userId: u.id, automationId: a.id } });
    expect(runs.length).toBe(1);
    expect(runs[0].status).toBe("completed");
    expect(runs[0].summary).toMatch(/200/);
  });

  it("unknown action ends up as dlq in JobRun (errors are captured, not thrown)", async () => {
    const u = await makeUser();
    const a = await db.automation.create({
      data: {
        userId: u.id, name: "bad",
        trigger: "* * * * *", action: "nuke" as any, payload: "{}", enabled: true,
        maxAttempts: 1,
      },
    });
    // Direct execution swallows the throw and records it in the JobRun row
    await runAutomation(a);
    const runs = await db.jobRun.findMany({ where: { userId: u.id, automationId: a.id } });
    expect(runs.length).toBe(1);
    expect(runs[0].status).toBe("dlq");
    expect(runs[0].error).toMatch(/Unknown action/);
  });
});
