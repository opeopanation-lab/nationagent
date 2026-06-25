import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";

const ROOT = path.resolve(__dirname, "..");

describe("PWA — web app manifest", () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "public/manifest.webmanifest"), "utf8"));

  it("declares required fields", () => {
    expect(manifest.name).toBeTruthy();
    expect(manifest.short_name).toBeTruthy();
    expect(manifest.start_url).toBeTruthy();
    expect(manifest.scope).toBe("/");
    expect(manifest.display).toBe("standalone");
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i);
  });

  it("includes both 192 and 512 'any' icons (required for installability on Chrome/Android)", () => {
    const any192 = manifest.icons.find((i: any) => i.sizes === "192x192" && (!i.purpose || i.purpose.includes("any")));
    const any512 = manifest.icons.find((i: any) => i.sizes === "512x512" && (!i.purpose || i.purpose.includes("any")));
    expect(any192).toBeDefined();
    expect(any512).toBeDefined();
  });

  it("includes at least one maskable icon at 192 and one at 512", () => {
    const maskable192 = manifest.icons.find((i: any) => i.sizes === "192x192" && (i.purpose || "").includes("maskable"));
    const maskable512 = manifest.icons.find((i: any) => i.sizes === "512x512" && (i.purpose || "").includes("maskable"));
    expect(maskable192).toBeDefined();
    expect(maskable512).toBeDefined();
  });

  it("every icon file referenced actually exists in public/", () => {
    for (const icon of manifest.icons) {
      const p = path.join(ROOT, "public", icon.src.replace(/^\//, ""));
      expect(fs.existsSync(p), `Missing: ${icon.src}`).toBe(true);
    }
  });

  it("shortcuts point at real routes", () => {
    const goodPaths = ["/chat", "/tasks", "/store", "/shell", "/notes", "/automations", "/dashboard", "/settings"];
    for (const s of manifest.shortcuts || []) {
      const base = s.url.split("?")[0];
      expect(goodPaths, `shortcut url not a known route: ${s.url}`).toContain(base);
    }
  });
});

describe("PWA — service worker", () => {
  const sw = fs.readFileSync(path.join(ROOT, "public/sw.js"), "utf8");

  it("has install, activate, fetch handlers", () => {
    expect(sw).toMatch(/addEventListener\(['"]install['"]/);
    expect(sw).toMatch(/addEventListener\(['"]activate['"]/);
    expect(sw).toMatch(/addEventListener\(['"]fetch['"]/);
  });

  it("precaches the offline fallback", () => {
    expect(sw).toMatch(/['"]\/offline['"]/);
  });

  it("never caches /api/*", () => {
    expect(sw).toMatch(/['"]\/api\/['"]/);
    expect(sw).toMatch(/return; \/\/ fall through to default browser fetch/);
  });

  it("supports SKIP_WAITING messages from the page", () => {
    expect(sw).toMatch(/SKIP_WAITING/);
    expect(sw).toMatch(/self\.skipWaiting\(\)/);
  });

  it("evicts old caches on activate (versioned cache keys)", () => {
    expect(sw).toMatch(/SW_VERSION/);
    expect(sw).toMatch(/caches\.delete/);
  });

  it("never caches SSE streams", () => {
    expect(sw).toMatch(/text\/event-stream/);
  });
});

describe("PWA — icons", () => {
  it.each([
    "public/icons/icon-192.png",
    "public/icons/icon-256.png",
    "public/icons/icon-384.png",
    "public/icons/icon-512.png",
    "public/icons/maskable-192.png",
    "public/icons/maskable-512.png",
    "public/apple-touch-icon.png",
    "public/favicon-32.png",
    "public/og-image.png",
  ])("%s exists and is non-empty", (rel) => {
    const p = path.join(ROOT, rel);
    expect(fs.existsSync(p), `Missing: ${rel}`).toBe(true);
    expect(fs.statSync(p).size, `Empty: ${rel}`).toBeGreaterThan(100);
  });

  it("PNG icons start with the PNG magic header", () => {
    const p = path.join(ROOT, "public/icons/icon-512.png");
    const buf = fs.readFileSync(p);
    // PNG: 89 50 4E 47 0D 0A 1A 0A
    expect(buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBe(true);
  });
});
