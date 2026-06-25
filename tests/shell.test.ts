import { describe, it, expect } from "vitest";
import { runLocal } from "@/lib/shell";

describe("shell - sandbox", () => {
  it("runs an allowed command", async () => {
    const r = await runLocal("echo hello-test");
    expect(r.exitCode).toBe(0);
    expect(r.stdout.trim()).toBe("hello-test");
    expect(r.source).toBe("local");
  });

  it("blocks a disallowed command", async () => {
    const r = await runLocal("rm -rf /");
    expect(r.exitCode).toBe(126);
    expect(r.stderr).toMatch(/not in the allow-list/);
  });

  it("captures stderr from a failing allowed command", async () => {
    const r = await runLocal("ls /nope-this-does-not-exist-xyz");
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr.length).toBeGreaterThan(0);
  });

  it("records duration", async () => {
    const r = await runLocal("echo x");
    expect(r.durationMs).toBeGreaterThanOrEqual(0);
    expect(r.durationMs).toBeLessThan(5000);
  });

  it("blocks empty command", async () => {
    const r = await runLocal("");
    expect(r.exitCode).toBe(1);
  });

  it("times out a long-running command", async () => {
    // 'cat' alone with no stdin will hang; we cap timeout
    const r = await runLocal("cat", { timeoutMs: 200 });
    expect(r.exitCode).not.toBe(0);
    expect(r.stderr).toMatch(/exceeded|killed/i);
  }, 5000);
});
