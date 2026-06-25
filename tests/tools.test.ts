import { describe, it, expect, beforeEach } from "vitest";
import { db } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { buildToolsForUser, toolsSystemAddon } from "@/lib/tools";

async function makeUser() {
  return await db.user.create({
    data: { email: `tools-${Date.now()}-${Math.random()}@x.com`, name: "T", passwordHash: "x" },
  });
}

describe("tools - buildToolsForUser", () => {
  it("returns empty when nothing installed", async () => {
    const u = await makeUser();
    expect(await buildToolsForUser(u.id)).toEqual([]);
  });

  it("returns tools for installed connectors", async () => {
    const u = await makeUser();
    await db.connectorInstall.create({
      data: { userId: u.id, slug: "weather", kind: "connector", enabled: true, configCipher: encrypt(JSON.stringify({})) },
    });
    const tools = await buildToolsForUser(u.id);
    expect(tools.length).toBeGreaterThan(0);
    const forecast = tools.find((t) => t.name === "weather__forecast");
    expect(forecast).toBeDefined();
    expect(forecast?.parameters.type).toBe("object");
    expect(forecast?.parameters.properties.city).toBeDefined();
  });

  it("excludes disabled installs", async () => {
    const u = await makeUser();
    await db.connectorInstall.create({
      data: { userId: u.id, slug: "weather", kind: "connector", enabled: false, configCipher: "" },
    });
    expect(await buildToolsForUser(u.id)).toEqual([]);
  });

  it("does not leak tools across users", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await db.connectorInstall.create({
      data: { userId: a.id, slug: "weather", kind: "connector", enabled: true, configCipher: "" },
    });
    expect((await buildToolsForUser(a.id)).length).toBeGreaterThan(0);
    expect(await buildToolsForUser(b.id)).toEqual([]);
  });

  it("tool names match the LLM-compatible regex", async () => {
    const u = await makeUser();
    for (const slug of ["github", "weather", "websearch", "http"]) {
      await db.connectorInstall.create({
        data: { userId: u.id, slug, kind: "connector", enabled: true, configCipher: "" },
      });
    }
    const tools = await buildToolsForUser(u.id);
    for (const t of tools) {
      expect(t.name).toMatch(/^[a-zA-Z0-9_-]+$/);
      expect(t.name.length).toBeLessThanOrEqual(64);
    }
  });

  it("required input fields are reflected in the JSON schema", async () => {
    const u = await makeUser();
    await db.connectorInstall.create({
      data: { userId: u.id, slug: "github", kind: "connector", enabled: true, configCipher: "" },
    });
    const tools = await buildToolsForUser(u.id);
    const createIssue = tools.find((t) => t.name === "github__create_issue");
    expect(createIssue?.parameters.required).toEqual(expect.arrayContaining(["repo", "title"]));
  });
});

describe("tools - systemAddon", () => {
  it("describes 'no tools' when list is empty", () => {
    expect(toolsSystemAddon([])).toMatch(/no external tools/i);
  });
  it("includes tool names and descriptions when present", () => {
    const out = toolsSystemAddon([
      { name: "weather__forecast", description: "weather thing", parameters: { type: "object", properties: {}, required: [] }, slug: "weather", action: "forecast" },
    ]);
    expect(out).toContain("weather__forecast");
    expect(out).toContain("weather thing");
  });
});
