import { describe, it, expect } from "vitest";
import { CATALOG, getEntry } from "@/lib/catalog";

describe("catalog", () => {
  it("has every required field on every entry", () => {
    for (const entry of CATALOG) {
      expect(entry.slug).toBeTruthy();
      expect(["connector", "skill", "tool"]).toContain(entry.kind);
      expect(entry.name).toBeTruthy();
      expect(entry.tagline).toBeTruthy();
      expect(entry.description).toBeTruthy();
      expect(entry.icon).toBeTruthy();
      expect(entry.color).toMatch(/^#[0-9a-fA-F]{6}$/);
      expect(entry.category).toBeTruthy();
      expect(Array.isArray(entry.config)).toBe(true);
      expect(Array.isArray(entry.actions)).toBe(true);
    }
  });

  it("slugs are unique", () => {
    const slugs = CATALOG.map((c) => c.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
  });

  it("slugs match the LLM tool naming regex when joined with action ids", () => {
    for (const entry of CATALOG) {
      for (const action of entry.actions) {
        const tool = `${entry.slug}__${action.id}`;
        expect(tool).toMatch(/^[a-zA-Z0-9_-]+$/);
      }
    }
  });

  it("getEntry returns the right entry", () => {
    expect(getEntry("github")?.kind).toBe("connector");
    expect(getEntry("weather")?.zeroConfig).toBe(true);
    expect(getEntry("does-not-exist")).toBeUndefined();
  });

  it("zero-config apps have no required config fields", () => {
    for (const entry of CATALOG.filter((c) => c.zeroConfig)) {
      const required = entry.config.filter((f) => f.required);
      expect(required.length, `${entry.slug} has required fields but is zeroConfig`).toBe(0);
    }
  });

  it("has at least the expected core apps", () => {
    const slugs = CATALOG.map((c) => c.slug);
    for (const s of ["github", "slack", "notion", "termux", "weather", "websearch", "http", "summarize"]) {
      expect(slugs).toContain(s);
    }
  });
});
