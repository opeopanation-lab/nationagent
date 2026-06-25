import { describe, it, expect } from "vitest";
import { getClientIp, rateLimitFromRequest } from "@/lib/rate-limit";

function req(headers: Record<string, string> = {}) {
  return new Request("http://test/", { headers });
}

describe("getClientIp", () => {
  it("returns unknown when TRUST_PROXY is off", () => {
    process.env.TRUST_PROXY = "false";
    // Note: env is loaded at module init; we exercise the runtime path
    expect(getClientIp(req({ "x-forwarded-for": "1.2.3.4" }))).toBe("unknown");
  });

  it("rateLimitFromRequest namespaces by scope+ip", () => {
    const r = req();
    const a = rateLimitFromRequest(r, "scope-a", { max: 5 });
    const b = rateLimitFromRequest(r, "scope-b", { max: 5 });
    expect(a.remaining).toBe(4);
    expect(b.remaining).toBe(4);
  });
});
