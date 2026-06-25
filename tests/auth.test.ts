import { describe, it, expect, vi } from "vitest";

// Mock next/headers
const cookieStore = new Map<string, { value: string; options?: any }>();
vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) => cookieStore.get(name),
    set: (name: string, value: string, options?: any) => { cookieStore.set(name, { value, options }); },
    delete: (name: string) => { cookieStore.delete(name); },
  }),
}));

const { signSession, setSessionCookie, getCurrentUser, clearSession } = await import("@/lib/auth");
const { db } = await import("@/lib/db");
const bcrypt = await import("bcryptjs");

describe("auth", () => {
  it("signs a session token for a user id", async () => {
    const token = await signSession("user-123");
    // JWT format: 3 base64url parts
    expect(token.split(".").length).toBe(3);
  });

  it("getCurrentUser returns null with no cookie", async () => {
    cookieStore.clear();
    expect(await getCurrentUser()).toBeNull();
  });

  it("getCurrentUser returns null on garbage token", async () => {
    cookieStore.clear();
    cookieStore.set("na_session", { value: "not-a-jwt" });
    expect(await getCurrentUser()).toBeNull();
  });

  it("getCurrentUser resolves a real user end-to-end", async () => {
    cookieStore.clear();
    const u = await db.user.create({
      data: {
        email: `t-${Date.now()}@x.com`,
        name: "Tester",
        passwordHash: await bcrypt.hash("StrongPass1", 4),
      },
    });
    const token = await signSession(u.id);
    await setSessionCookie(token);
    const me = await getCurrentUser();
    expect(me?.id).toBe(u.id);
    expect(me?.email).toBe(u.email);
  });

  it("clearSession removes the cookie", async () => {
    cookieStore.set("na_session", { value: "x" });
    await clearSession();
    expect(cookieStore.has("na_session")).toBe(false);
  });

  it("session cookie has httpOnly + sameSite=lax", async () => {
    cookieStore.clear();
    const token = await signSession("user-xyz");
    await setSessionCookie(token);
    const entry = cookieStore.get("na_session");
    expect(entry?.options?.httpOnly).toBe(true);
    expect(entry?.options?.sameSite).toBe("lax");
    expect(entry?.options?.path).toBe("/");
  });
});
