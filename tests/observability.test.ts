import { describe, it, expect } from "vitest";

describe("observability - safe no-op when Sentry is unset", () => {
  it("isEnabled returns false without DSN", async () => {
    const prev = process.env.SENTRY_DSN;
    delete process.env.SENTRY_DSN;
    // Fresh import so the module evaluates with current env
    const mod = await import("@/lib/observability?nocache=" + Date.now() as any);
    expect(mod.isEnabled()).toBe(false);
    process.env.SENTRY_DSN = prev;
  });

  it("captureException is a no-op without DSN (does not throw)", async () => {
    const mod = await import("@/lib/observability");
    expect(() => mod.captureException(new Error("nope"), { userId: "u1" })).not.toThrow();
  });

  it("setUser tolerates null", async () => {
    const mod = await import("@/lib/observability");
    expect(() => mod.setUser(null)).not.toThrow();
  });

  it("addBreadcrumb tolerates partial input", async () => {
    const mod = await import("@/lib/observability");
    expect(() => mod.addBreadcrumb({ message: "hi" })).not.toThrow();
  });
});
