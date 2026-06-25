import { describe, it, expect, vi, beforeEach } from "vitest";
import { db } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import {
  pickRerankProvider,
  rerank,
  RERANK_PROVIDERS,
  type RerankCandidate,
} from "@/lib/reranker";

async function makeUser() {
  return await db.user.create({
    data: { email: `r-${Date.now()}-${Math.random()}@x.com`, name: "R", passwordHash: "x" },
  });
}

const SAMPLE: RerankCandidate[] = [
  { id: "a", text: "the rust programming language emphasises memory safety", prior: 0.3 },
  { id: "b", text: "kubernetes orchestrates containerised workloads",         prior: 0.2 },
  { id: "c", text: "python is widely used for data science and machine learning", prior: 0.1 },
];

beforeEach(() => {
  vi.restoreAllMocks();
  for (const p of ["COHERE_API_KEY", "VOYAGE_API_KEY", "JINA_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "OPENROUTER_API_KEY", "GROQ_API_KEY"]) {
    delete process.env[p];
  }
});

describe("reranker - RERANK_PROVIDERS catalog", () => {
  it("exposes the expected providers", () => {
    expect(Object.keys(RERANK_PROVIDERS).sort()).toEqual(["cohere", "jina", "llm", "voyage"]);
  });
  it("flags only llm as needsKey:false", () => {
    expect(RERANK_PROVIDERS.cohere.needsKey).toBe(true);
    expect(RERANK_PROVIDERS.voyage.needsKey).toBe(true);
    expect(RERANK_PROVIDERS.jina.needsKey).toBe(true);
    expect(RERANK_PROVIDERS.llm.needsKey).toBe(false);
  });
});

describe("reranker - pickRerankProvider precedence", () => {
  it("returns null when no key at all is configured", async () => {
    const u = await makeUser();
    expect(await pickRerankProvider(u.id)).toBeNull();
  });

  it("prefers cohere > voyage > jina", async () => {
    const u = await makeUser();
    await db.apiKey.create({ data: { userId: u.id, provider: "jina",   label: "j", keyMasked: "j…1", keyCipher: encrypt("jina_xxx") } });
    await db.apiKey.create({ data: { userId: u.id, provider: "voyage", label: "v", keyMasked: "v…1", keyCipher: encrypt("pa-xxx") } });
    let p = await pickRerankProvider(u.id);
    expect(p?.provider).toBe("voyage");
    await db.apiKey.create({ data: { userId: u.id, provider: "cohere", label: "c", keyMasked: "c…1", keyCipher: encrypt("co-xxx") } });
    p = await pickRerankProvider(u.id);
    expect(p?.provider).toBe("cohere");
  });

  it("falls back to LLM-as-judge when only a chat key exists", async () => {
    const u = await makeUser();
    await db.apiKey.create({ data: { userId: u.id, provider: "openai", label: "o", keyMasked: "o…1", keyCipher: encrypt("sk-test") } });
    const p = await pickRerankProvider(u.id);
    expect(p?.provider).toBe("llm");
    expect(p?.key).toBe("sk-test");
  });

  it("uses env keys when DB keys absent (cohere)", async () => {
    const u = await makeUser();
    process.env.COHERE_API_KEY = "env-cohere";
    const p = await pickRerankProvider(u.id);
    expect(p?.provider).toBe("cohere");
    expect(p?.key).toBe("env-cohere");
  });
});

describe("reranker - real provider HTTP shape (mocked transport)", () => {
  it("calls Cohere v2 rerank with the correct shape and parses results", async () => {
    const u = await makeUser();
    await db.apiKey.create({ data: { userId: u.id, provider: "cohere", label: "x", keyMasked: "x…1", keyCipher: encrypt("co-test") } });
    const seen: any[] = [];
    vi.spyOn(global, "fetch").mockImplementation(async (url: any, init: any) => {
      seen.push({ url: String(url), body: JSON.parse(init.body), headers: init.headers });
      // Cohere flips the input order: best match is candidate[2] (python)
      return new Response(JSON.stringify({
        results: [
          { index: 2, relevance_score: 0.95 },
          { index: 0, relevance_score: 0.40 },
          { index: 1, relevance_score: 0.05 },
        ],
      }), { status: 200, headers: { "content-type": "application/json" } });
    });
    const r = await rerank(u.id, "machine learning libraries", SAMPLE, 3);
    expect(r.via).toBe("cohere");
    expect(r.results.map((x) => x.id)).toEqual(["c", "a", "b"]);
    expect(r.results[0].score).toBeCloseTo(0.95);
    expect(r.results[0].rank).toBe(0);
    // Verify the actual outbound shape
    expect(seen[0].url).toBe("https://api.cohere.com/v2/rerank");
    expect(seen[0].headers.authorization).toBe("Bearer co-test");
    expect(seen[0].body.model).toBe(RERANK_PROVIDERS.cohere.defaultModel);
    expect(seen[0].body.query).toBe("machine learning libraries");
    expect(seen[0].body.documents).toEqual(SAMPLE.map((s) => s.text));
    expect(seen[0].body.top_n).toBe(3);
  });

  it("calls Voyage rerank with the correct shape and parses results", async () => {
    const u = await makeUser();
    await db.apiKey.create({ data: { userId: u.id, provider: "voyage", label: "x", keyMasked: "x…1", keyCipher: encrypt("pa-test") } });
    vi.spyOn(global, "fetch").mockImplementation(async (url: any, _init: any) => {
      expect(String(url)).toBe("https://api.voyageai.com/v1/rerank");
      return new Response(JSON.stringify({
        data: [
          { index: 1, relevance_score: 0.88 },
          { index: 0, relevance_score: 0.50 },
        ],
      }), { status: 200 });
    });
    const r = await rerank(u.id, "container orchestration", SAMPLE, 2);
    expect(r.via).toBe("voyage");
    expect(r.results.map((x) => x.id)).toEqual(["b", "a"]);
  });

  it("calls Jina rerank with the correct shape", async () => {
    const u = await makeUser();
    await db.apiKey.create({ data: { userId: u.id, provider: "jina", label: "x", keyMasked: "x…1", keyCipher: encrypt("jina_test") } });
    vi.spyOn(global, "fetch").mockImplementation(async (url: any, _init: any) => {
      expect(String(url)).toBe("https://api.jina.ai/v1/rerank");
      return new Response(JSON.stringify({
        results: [
          { index: 0, relevance_score: 0.7 },
          { index: 2, relevance_score: 0.6 },
        ],
      }), { status: 200 });
    });
    const r = await rerank(u.id, "memory safe languages", SAMPLE, 2);
    expect(r.via).toBe("jina");
    expect(r.results.map((x) => x.id)).toEqual(["a", "c"]);
  });

  it("falls back to identity ordering when the provider HTTP call fails", async () => {
    const u = await makeUser();
    await db.apiKey.create({ data: { userId: u.id, provider: "cohere", label: "x", keyMasked: "x…1", keyCipher: encrypt("co-test") } });
    vi.spyOn(global, "fetch").mockImplementation(async () => {
      return new Response("rate limited", { status: 429 });
    });
    const r = await rerank(u.id, "x", SAMPLE, 3);
    expect(r.via).toBe("none");
    expect(r.error).toMatch(/cohere 429/);
    // Identity falls back to prior-score order: a (0.3) > b (0.2) > c (0.1)
    expect(r.results.map((x) => x.id)).toEqual(["a", "b", "c"]);
  });

  it("returns empty results for empty candidates without making any HTTP call", async () => {
    const u = await makeUser();
    const fetchSpy = vi.spyOn(global, "fetch");
    const r = await rerank(u.id, "x", [], 5);
    expect(r.results).toEqual([]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("returns single result without HTTP when only one candidate", async () => {
    const u = await makeUser();
    const fetchSpy = vi.spyOn(global, "fetch");
    const r = await rerank(u.id, "x", [{ id: "solo", text: "only one" }], 5);
    expect(r.results).toHaveLength(1);
    expect(r.results[0].id).toBe("solo");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("LLM-as-judge: posts to openai chat completions, parses JSON scores", async () => {
    const u = await makeUser();
    await db.apiKey.create({ data: { userId: u.id, provider: "openai", label: "o", keyMasked: "o…1", keyCipher: encrypt("sk-test") } });
    const seen: any[] = [];
    vi.spyOn(global, "fetch").mockImplementation(async (url: any, init: any) => {
      seen.push({ url: String(url), body: JSON.parse(init.body) });
      return new Response(JSON.stringify({
        choices: [{
          message: {
            content: JSON.stringify({ scores: [
              { i: 1, score: 95 },
              { i: 0, score: 30 },
              { i: 2, score: 10 },
            ]}),
          },
        }],
      }), { status: 200 });
    });
    const r = await rerank(u.id, "container orchestration", SAMPLE, 3);
    expect(r.via).toBe("llm");
    expect(r.results.map((x) => x.id)).toEqual(["b", "a", "c"]);
    expect(r.results[0].score).toBeCloseTo(0.95);
    expect(seen[0].url).toContain("chat/completions");
    expect(seen[0].body.response_format).toEqual({ type: "json_object" });
    expect(seen[0].body.temperature).toBe(0);
  });

  it("LLM-as-judge: tolerates code-fence-wrapped JSON output", async () => {
    const u = await makeUser();
    await db.apiKey.create({ data: { userId: u.id, provider: "openai", label: "o", keyMasked: "o…1", keyCipher: encrypt("sk-test") } });
    vi.spyOn(global, "fetch").mockImplementation(async () => {
      return new Response(JSON.stringify({
        choices: [{ message: { content: "Sure, here are my scores:\n```json\n{\"scores\":[{\"i\":0,\"score\":80}]}\n```\nThat's my answer." } }],
      }), { status: 200 });
    });
    const r = await rerank(u.id, "x", SAMPLE, 1);
    expect(r.via).toBe("llm");
    expect(r.results).toHaveLength(1);
    expect(r.results[0].id).toBe("a");
  });

  it("LLM-as-judge: throws-then-falls-back when model returns no JSON", async () => {
    const u = await makeUser();
    await db.apiKey.create({ data: { userId: u.id, provider: "openai", label: "o", keyMasked: "o…1", keyCipher: encrypt("sk-test") } });
    vi.spyOn(global, "fetch").mockImplementation(async () => {
      return new Response(JSON.stringify({
        choices: [{ message: { content: "I refuse to do this." } }],
      }), { status: 200 });
    });
    const r = await rerank(u.id, "x", SAMPLE, 3);
    expect(r.via).toBe("none");
    expect(r.error).toMatch(/did not return JSON/);
    expect(r.results).toHaveLength(3); // identity fallback
  });

  it("LLM-as-judge: uses anthropic protocol when key looks anthropic", async () => {
    const u = await makeUser();
    await db.apiKey.create({ data: { userId: u.id, provider: "anthropic", label: "a", keyMasked: "a…1", keyCipher: encrypt("sk-ant-test") } });
    const seen: any[] = [];
    vi.spyOn(global, "fetch").mockImplementation(async (url: any, init: any) => {
      seen.push({ url: String(url), headers: init.headers });
      return new Response(JSON.stringify({
        content: [{ text: JSON.stringify({ scores: [{ i: 0, score: 50 }] }) }],
      }), { status: 200 });
    });
    const r = await rerank(u.id, "x", SAMPLE, 1);
    expect(r.via).toBe("llm");
    expect(seen[0].url).toMatch(/api\.anthropic\.com.*\/messages$/);
    expect(seen[0].headers["x-api-key"]).toBe("sk-ant-test");
    expect(seen[0].headers["anthropic-version"]).toBe("2023-06-01");
  });

  it("LLM-as-judge: drops out-of-range indices and duplicates safely", async () => {
    const u = await makeUser();
    await db.apiKey.create({ data: { userId: u.id, provider: "openai", label: "o", keyMasked: "o…1", keyCipher: encrypt("sk-test") } });
    vi.spyOn(global, "fetch").mockImplementation(async () => {
      return new Response(JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ scores: [
          { i: 99, score: 100 }, // out of range
          { i: 0, score: 80 },
          { i: 0, score: 70 },   // duplicate
          { i: -1, score: 60 },  // out of range
          { i: 2, score: 50 },
        ] }) } }],
      }), { status: 200 });
    });
    const r = await rerank(u.id, "x", SAMPLE, 5);
    expect(r.via).toBe("llm");
    // Only `a` (i=0) and `c` (i=2) survive; `a` ranks first (0.80 > 0.50)
    expect(r.results.map((x) => x.id)).toEqual(["a", "c"]);
  });
});
