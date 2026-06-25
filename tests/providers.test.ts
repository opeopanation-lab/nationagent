import { describe, it, expect } from "vitest";
import { detectProviderFromKey, maskKey, PROVIDERS, FALLBACK_MODELS } from "@/lib/providers";

describe("providers - detectProviderFromKey", () => {
  it.each([
    ["sk-or-v1-abc123def456",                    "openrouter"],
    ["sk-or-1234567890",                          "openrouter"],
    ["sk-ant-api03-abc",                          "anthropic"],
    ["sk-ant-someotherkey",                       "anthropic"],
    ["gsk_abc123",                                "groq"],
    ["sk-proj-realopenai",                        "openai"],
    ["sk-abc",                                    "openai"],
    ["ollama",                                    "ollama"],
    ["ollama:custom",                             "ollama"],
  ])("classifies %s as %s", (key, expected) => {
    expect(detectProviderFromKey(key)).toBe(expected);
  });

  it.each(["", "   ", "garbage", "Bearer abc", "12345"])(
    "returns null for invalid key %s",
    (key) => { expect(detectProviderFromKey(key)).toBeNull(); }
  );

  it("trims whitespace", () => {
    expect(detectProviderFromKey("  sk-ant-abc  ")).toBe("anthropic");
  });

  it("openrouter takes precedence over openai because sk- prefixes overlap", () => {
    // sk-or- starts with sk-, but openrouter is checked first
    expect(detectProviderFromKey("sk-or-anything")).toBe("openrouter");
  });
});

describe("providers - maskKey", () => {
  it("masks middle of long key keeping head and tail", () => {
    const m = maskKey("sk-or-1234567890abcdef");
    expect(m.startsWith("sk-o")).toBe(true);
    expect(m.endsWith("cdef")).toBe(true);
    expect(m).toContain("•");
  });

  it("fully dots short keys", () => {
    expect(maskKey("abc")).toBe("•••");
    expect(maskKey("12345678")).toBe("••••••••");
  });

  it("handles whitespace", () => {
    expect(maskKey("  sk-key  ").length).toBeGreaterThan(0);
  });
});

describe("providers - catalog", () => {
  it("has all five providers", () => {
    expect(Object.keys(PROVIDERS).sort()).toEqual(["anthropic", "groq", "ollama", "openai", "openrouter"]);
  });

  it("each provider has at least one fallback model", () => {
    for (const id of Object.keys(FALLBACK_MODELS) as Array<keyof typeof FALLBACK_MODELS>) {
      expect(FALLBACK_MODELS[id].length).toBeGreaterThan(0);
    }
  });

  it("each provider has a docs URL and base URL", () => {
    for (const p of Object.values(PROVIDERS)) {
      expect(p.docsUrl).toMatch(/^https?:\/\//);
      expect(p.defaultBaseUrl).toMatch(/^https?:\/\//);
    }
  });
});
