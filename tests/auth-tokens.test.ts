import { describe, it, expect } from "vitest";
import { db } from "@/lib/db";
import { issueToken, consumeToken, purgeStaleTokens } from "@/lib/auth-tokens";

async function makeUser(prefix: string) {
  return await db.user.create({
    data: { email: `${prefix}-${Date.now()}-${Math.random()}@x.com`, name: "T", passwordHash: "x" },
  });
}

describe("auth-tokens", () => {
  it("issues a base64url token + persists only its hash", async () => {
    const u = await makeUser("issue");
    const raw = await issueToken(u.id, "verify_email");
    expect(raw).toMatch(/^[A-Za-z0-9_-]{30,}$/);
    const rows = await db.authToken.findMany({ where: { userId: u.id } });
    expect(rows.length).toBe(1);
    expect(rows[0].tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(rows[0].tokenHash).not.toBe(raw);
  });

  it("consumes a token once + only for the right purpose", async () => {
    const u = await makeUser("consume");
    const raw = await issueToken(u.id, "verify_email");
    expect(await consumeToken(raw, "verify_email")).toBe(u.id);
    // single-use: second call returns null
    expect(await consumeToken(raw, "verify_email")).toBeNull();
    // wrong purpose: rejected
    const raw2 = await issueToken(u.id, "verify_email");
    expect(await consumeToken(raw2, "reset_password")).toBeNull();
  });

  it("rejects expired tokens", async () => {
    const u = await makeUser("expired");
    const raw = await issueToken(u.id, "reset_password");
    // Manually backdate
    await db.authToken.updateMany({ where: { userId: u.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await consumeToken(raw, "reset_password")).toBeNull();
  });

  it("invalidates prior unused tokens when issuing a fresh one", async () => {
    const u = await makeUser("rotate");
    const old = await issueToken(u.id, "verify_email");
    const fresh = await issueToken(u.id, "verify_email");
    expect(await consumeToken(old, "verify_email")).toBeNull();
    expect(await consumeToken(fresh, "verify_email")).toBe(u.id);
  });

  it("rejects junk input safely", async () => {
    expect(await consumeToken("" as any, "verify_email")).toBeNull();
    expect(await consumeToken("not-a-real-token", "verify_email")).toBeNull();
    expect(await consumeToken(null as any, "verify_email")).toBeNull();
  });

  it("purges expired + used tokens", async () => {
    const u = await makeUser("purge");
    const a = await issueToken(u.id, "verify_email");
    await consumeToken(a, "verify_email");
    const b = await issueToken(u.id, "reset_password");
    await db.authToken.updateMany({ where: { userId: u.id, purpose: "reset_password" }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const c = await issueToken(u.id, "verify_email"); // fresh
    const n = await purgeStaleTokens();
    expect(n).toBeGreaterThanOrEqual(2);
    // The fresh one survives
    expect(await consumeToken(c, "verify_email")).toBe(u.id);
    void b;
  });
});
