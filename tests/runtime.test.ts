import { describe, it, expect, vi, beforeEach } from "vitest";
import { db } from "@/lib/db";
import { encrypt } from "@/lib/crypto";

async function makeUser() {
  return await db.user.create({
    data: { email: `rt-${Date.now()}-${Math.random()}@x.com`, name: "T", passwordHash: "x" },
  });
}

async function install(userId: string, slug: string, cfg: any = {}) {
  return await db.connectorInstall.create({
    data: { userId, slug, kind: "connector", enabled: true, configCipher: encrypt(JSON.stringify(cfg)) },
  });
}

describe("runtime - invoke", () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it("returns error when app is not installed", async () => {
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    const r = await invoke(u.id, "weather", "forecast", { city: "Lagos" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/not installed/);
  });

  it("returns error when app is disabled", async () => {
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await db.connectorInstall.create({
      data: { userId: u.id, slug: "weather", kind: "connector", enabled: false, configCipher: "" },
    });
    const r = await invoke(u.id, "weather", "forecast", { city: "Lagos" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/disabled/);
  });

  it("logs an invocation row on success", async () => {
    // Mock fetch to avoid external calls
    const fetchSpy = vi.spyOn(global, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes("geocoding-api")) {
        return new Response(JSON.stringify({ results: [{ name: "Lagos", country: "NG", latitude: 6.5, longitude: 3.4 }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ current: { temperature_2m: 27 }, daily: {} }), { status: 200 });
    });
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "weather");
    const r = await invoke(u.id, "weather", "forecast", { city: "Lagos" });
    expect(r.ok).toBe(true);
    expect(r.output.location).toMatch(/Lagos/);
    const rows = await db.invocation.findMany({ where: { userId: u.id } });
    expect(rows.length).toBe(1);
    expect(rows[0].ok).toBe(true);
    expect(fetchSpy).toHaveBeenCalled();
  });

  it("logs failed invocation with error", async () => {
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "weather");
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ results: [] }), { status: 200 })
    );
    const r = await invoke(u.id, "weather", "forecast", { city: "Atlantis" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/not found/i);
    const rows = await db.invocation.findMany({ where: { userId: u.id, ok: false } });
    expect(rows.length).toBe(1);
  });
});

describe("runtime - SSRF protection (http tool)", () => {
  it.each([
    "http://localhost/",
    "http://127.0.0.1/",
    "http://10.0.0.1/",
    "http://192.168.1.1/",
    "http://172.16.0.1/",
    "http://169.254.169.254/", // cloud metadata
    "http://foo.internal/",
    "http://bar.local/",
    "ftp://example.com/",
    "not-a-url",
  ])("blocks %s", async (url) => {
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "http");
    const r = await invoke(u.id, "http", "fetch", { url, method: "GET" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/not allowed|invalid|blocked/i);
  });

  it("allows a normal public URL (mocked)", async () => {
    vi.spyOn(global, "fetch").mockResolvedValue(new Response("ok", { status: 200 }));
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "http");
    const r = await invoke(u.id, "http", "fetch", { url: "https://example.com/", method: "GET" });
    expect(r.ok).toBe(true);
    expect(r.output.status).toBe(200);
  });
});

describe("runtime - filesystem sandbox", () => {
  it("blocks path traversal", async () => {
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "filesystem", { root: "/tmp" });
    const r = await invoke(u.id, "filesystem", "read", { path: "../etc/passwd" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/escapes sandbox/i);
  });

  it("rejects when root is missing", async () => {
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "filesystem", {});
    const r = await invoke(u.id, "filesystem", "list", { path: "." });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/root/i);
  });
});
