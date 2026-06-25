import { describe, it, expect } from "vitest";
import { rateLimit } from "@/lib/rate-limit";

describe("rate-limit", () => {
  it("counts requests under the limit", () => {
    const key = `t-${Math.random()}`;
    const r1 = rateLimit({ key, max: 3, windowMs: 5_000 });
    const r2 = rateLimit({ key, max: 3, windowMs: 5_000 });
    expect(r1.remaining).toBe(2);
    expect(r2.remaining).toBe(1);
  });

  it("throws when limit exceeded", () => {
    const key = `t-${Math.random()}`;
    rateLimit({ key, max: 2, windowMs: 5_000 });
    rateLimit({ key, max: 2, windowMs: 5_000 });
    expect(() => rateLimit({ key, max: 2, windowMs: 5_000 })).toThrow(/Rate limit/);
  });

  it("resets after window", async () => {
    const key = `t-${Math.random()}`;
    rateLimit({ key, max: 1, windowMs: 50 });
    expect(() => rateLimit({ key, max: 1, windowMs: 50 })).toThrow();
    await new Promise((r) => setTimeout(r, 80));
    expect(() => rateLimit({ key, max: 1, windowMs: 50 })).not.toThrow();
  });

  it("isolates keys", () => {
    rateLimit({ key: "ka", max: 1, windowMs: 1000 });
    expect(() => rateLimit({ key: "kb", max: 1, windowMs: 1000 })).not.toThrow();
  });

  it("retryAfter is included in error", () => {
    const key = `t-${Math.random()}`;
    rateLimit({ key, max: 1, windowMs: 5_000 });
    try {
      rateLimit({ key, max: 1, windowMs: 5_000 });
      expect.fail("should have thrown");
    } catch (e: any) {
      expect(e.retryAfter).toBeGreaterThan(0);
      expect(e.status).toBe(429);
    }
  });
});
