import { describe, it, expect, vi } from "vitest";
import { db } from "@/lib/db";
import {
  ManifestSchema, validateManifestSafety,
  installMarketApp, uninstallMarketApp, getMarketApp,
  setMarketAppSecrets, getMarketAppSecrets,
  executeManifestAction, marketSlug, isMarketSlug,
} from "@/lib/marketplace";

async function makeUser(prefix: string) {
  return await db.user.create({
    data: { email: `${prefix}-${Date.now()}-${Math.random()}@x.com`, name: "M", passwordHash: "x" },
  });
}

const goodManifest = {
  manifestVersion: 1 as const,
  slug: "weatherx",
  name: "WeatherX",
  tagline: "Test weather",
  description: "test",
  category: "Utility",
  icon: "☁️",
  color: "#fbbf24",
  auth: { type: "apiKey" as const, in: "query" as const, name: "appid" },
  config: [
    { key: "apiKey", label: "API key", type: "password" as const, required: true, secret: true },
  ],
  actions: [
    {
      id: "current",
      label: "Current weather",
      inputs: [{ key: "city", label: "City", type: "text" as const, required: true }],
      request: { method: "GET" as const, url: "https://api.example.com/weather?q={{city}}" },
    },
  ],
};

describe("marketplace - schema validation", () => {
  it("accepts a well-formed manifest", () => {
    const r = ManifestSchema.safeParse(goodManifest);
    expect(r.success).toBe(true);
  });

  it("rejects bad slug formats", () => {
    expect(ManifestSchema.safeParse({ ...goodManifest, slug: "Bad-Slug" }).success).toBe(false);
    expect(ManifestSchema.safeParse({ ...goodManifest, slug: "x" }).success).toBe(false);
    expect(ManifestSchema.safeParse({ ...goodManifest, slug: "x_y" }).success).toBe(false);
  });

  it("rejects unsupported manifestVersion", () => {
    expect(ManifestSchema.safeParse({ ...goodManifest, manifestVersion: 2 as any }).success).toBe(false);
  });

  it("rejects manifests with zero actions", () => {
    expect(ManifestSchema.safeParse({ ...goodManifest, actions: [] }).success).toBe(false);
  });

  it("rejects an action targeting localhost (SSRF)", () => {
    const evil = ManifestSchema.parse({
      ...goodManifest,
      actions: [{ ...goodManifest.actions[0], request: { method: "GET" as const, url: "http://localhost:6379/info" } }],
    });
    expect(() => validateManifestSafety(evil)).toThrow(/private|internal|blocked/i);
  });

  it.each([
    "http://127.0.0.1/x",
    "http://169.254.169.254/latest/meta-data",
    "http://10.0.0.5/api",
    "http://192.168.1.10/x",
    "http://foo.internal/y",
  ])("rejects %s", (url) => {
    const evil = ManifestSchema.parse({
      ...goodManifest,
      actions: [{ ...goodManifest.actions[0], request: { method: "GET" as const, url } }],
    });
    expect(() => validateManifestSafety(evil)).toThrow();
  });
});

describe("marketplace - slug helpers", () => {
  it("prefixes and detects market slugs", () => {
    expect(marketSlug("weatherx")).toBe("m.weatherx");
    expect(isMarketSlug("m.weatherx")).toBe(true);
    expect(isMarketSlug("weather")).toBe(false);
  });
});

describe("marketplace - install / uninstall via mocked HTTP", () => {
  it("installFromUrl fetches, validates, persists, and exposes via getMarketApp", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify(goodManifest), { status: 200, headers: { "content-type": "application/json" } })
    );
    const u = await makeUser("mi");
    const r = await installMarketApp(u.id, "https://example.com/weatherx.json");
    expect(r.slug).toBe("weatherx");
    const app = await getMarketApp(u.id, "weatherx");
    expect(app?.manifest.name).toBe("WeatherX");
    // Also created the underlying ConnectorInstall row with the m. prefix
    const inst = await db.connectorInstall.findUnique({ where: { userId_slug: { userId: u.id, slug: "m.weatherx" } } });
    expect(inst).not.toBeNull();
  });

  it("rejects an over-size manifest payload", async () => {
    const padded = JSON.stringify({ ...goodManifest, description: "x".repeat(60_000) });
    vi.spyOn(global, "fetch").mockResolvedValueOnce(new Response(padded, { status: 200 }));
    const u = await makeUser("toobig");
    await expect(installMarketApp(u.id, "https://example.com/big.json")).rejects.toThrow(/byte limit/);
  });

  it("rejects an invalid JSON body", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(new Response("not json", { status: 200 }));
    const u = await makeUser("badjson");
    await expect(installMarketApp(u.id, "https://example.com/bad.json")).rejects.toThrow(/not valid JSON/);
  });

  it("rejects an internal manifest URL", async () => {
    const u = await makeUser("ssrfm");
    await expect(installMarketApp(u.id, "http://127.0.0.1/x.json")).rejects.toThrow(/private/);
  });

  it("uninstall removes the manifest + connector install", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(new Response(JSON.stringify(goodManifest), { status: 200 }));
    const u = await makeUser("un");
    await installMarketApp(u.id, "https://example.com/weatherx.json");
    await uninstallMarketApp(u.id, "weatherx");
    expect(await getMarketApp(u.id, "weatherx")).toBeNull();
    expect(await db.connectorInstall.findUnique({ where: { userId_slug: { userId: u.id, slug: "m.weatherx" } } })).toBeNull();
  });

  it("stores secrets encrypted + round-trips", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(new Response(JSON.stringify(goodManifest), { status: 200 }));
    const u = await makeUser("sec");
    await installMarketApp(u.id, "https://example.com/weatherx.json");
    await setMarketAppSecrets(u.id, "weatherx", { apiKey: "sk-real-secret" });
    const back = await getMarketAppSecrets(u.id, "weatherx");
    expect(back.apiKey).toBe("sk-real-secret");
    // Raw row should not contain the plaintext
    const inst = await db.connectorInstall.findUnique({ where: { userId_slug: { userId: u.id, slug: "m.weatherx" } } });
    expect(inst?.configCipher).not.toContain("sk-real-secret");
  });
});

describe("marketplace - executeManifestAction", () => {
  it("renders templated URLs with URL-encoding + appends auth query param", async () => {
    const calls: string[] = [];
    vi.spyOn(global, "fetch").mockImplementation(async (url: any) => {
      calls.push(String(url));
      return new Response(JSON.stringify({ ok: true, temp: 27 }), { status: 200 });
    });
    const r = await executeManifestAction(goodManifest, "current", { city: "Lagos & Abuja" }, { apiKey: "SECRET" });
    expect(r.ok).toBe(true);
    expect(r.output).toEqual({ ok: true, temp: 27 });
    expect(calls[0]).toBe("https://api.example.com/weather?q=Lagos%20%26%20Abuja&appid=SECRET");
  });

  it("supports outputJsonPath subset", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ list: [{ a: 1 }, { a: 2 }] }), { status: 200 })
    );
    const m: any = { ...goodManifest, actions: [{ ...goodManifest.actions[0], outputJsonPath: "$.list[0].a" }] };
    const r = await executeManifestAction(ManifestSchema.parse(m), "current", { city: "x" }, { apiKey: "k" });
    expect(r.output).toBe(1);
  });

  it("auth in:header sends the secret as a header, not query", async () => {
    let captured: any;
    vi.spyOn(global, "fetch").mockImplementation(async (url: any, init: any) => {
      captured = { url: String(url), headers: init?.headers || {} };
      return new Response(JSON.stringify({}), { status: 200 });
    });
    const m: any = { ...goodManifest, auth: { type: "apiKey", in: "header", name: "X-API-Key" } };
    await executeManifestAction(ManifestSchema.parse(m), "current", { city: "x" }, { apiKey: "ZEKEY" });
    expect(captured.url).toBe("https://api.example.com/weather?q=x");
    expect(captured.headers["X-API-Key"]).toBe("ZEKEY");
  });

  it("returns ok=false on non-2xx without throwing", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(new Response("nope", { status: 503 }));
    const r = await executeManifestAction(goodManifest, "current", { city: "x" }, { apiKey: "k" });
    expect(r.ok).toBe(false);
    expect(r.status).toBe(503);
  });
});
