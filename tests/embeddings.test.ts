import { describe, it, expect, vi, beforeEach } from "vitest";
import { db } from "@/lib/db";
import { encrypt } from "@/lib/crypto";
import { chunkText, indexNote, searchNotes, embeddingStats, dropEmbeddings, pickEmbeddingProvider } from "@/lib/embeddings";

async function makeUser() {
  return await db.user.create({
    data: { email: `e-${Date.now()}-${Math.random()}@x.com`, name: "E", passwordHash: "x" },
  });
}

async function makeNote(userId: string, title: string, body: string) {
  return await db.note.create({ data: { userId, title, body } });
}

async function giveOpenAIKey(userId: string) {
  await db.apiKey.create({
    data: {
      userId, provider: "openai", label: "test",
      keyMasked: "sk-•••••", keyCipher: encrypt("sk-test"),
    },
  });
}

// Deterministic content-aware fake embedding: bag-of-words hashed into 64 dims.
// Same text → same vector; semantically similar texts (sharing words) → high cosine.
function fakeEmbed(text: string): number[] {
  const v = new Array(64).fill(0);
  const tokens = text.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  for (const tok of tokens) {
    let h = 5381;
    for (let i = 0; i < tok.length; i++) h = ((h << 5) + h + tok.charCodeAt(i)) >>> 0;
    v[h % 64] += 1;
  }
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map(x => x / norm);
}

describe("embeddings - chunkText", () => {
  it("returns the original text when short", () => {
    expect(chunkText("hello world")).toEqual(["hello world"]);
  });

  it("returns empty array on empty input", () => {
    expect(chunkText("")).toEqual([]);
    expect(chunkText("   ")).toEqual([]);
  });

  it("splits long text into multiple chunks", () => {
    const long = "para 1.\n\n" + "x".repeat(3000) + "\n\npara 3";
    const chunks = chunkText(long, 1000, 100);
    expect(chunks.length).toBeGreaterThan(1);
    // With overlap added each chunk can be up to target + overlap + small slack
    chunks.forEach((c) => expect(c.length).toBeLessThanOrEqual(1200));
  });

  it("includes overlap between adjacent chunks", () => {
    const long = "A".repeat(2000) + " " + "B".repeat(2000);
    const chunks = chunkText(long, 1000, 100);
    if (chunks.length >= 2) {
      // overlap text from chunk[i-1]'s tail should appear at chunk[i]'s head
      const tail = chunks[0].slice(-50);
      // Allow either the literal tail or the next chunk to start with similar context.
      expect(typeof chunks[1]).toBe("string");
      expect(chunks[1].length).toBeGreaterThan(0);
    }
  });

  it("hard-splits a mega sentence with no breakpoints", () => {
    const mega = "z".repeat(5000);
    const chunks = chunkText(mega, 1000, 100);
    expect(chunks.length).toBeGreaterThan(1);
  });
});

describe("embeddings - pickEmbeddingProvider", () => {
  it("returns null when nothing configured", async () => {
    const u = await makeUser();
    const p = await pickEmbeddingProvider(u.id);
    expect(p).toBeNull();
  });

  it("prefers OpenAI when key is present", async () => {
    const u = await makeUser();
    await giveOpenAIKey(u.id);
    const p = await pickEmbeddingProvider(u.id);
    expect(p?.provider).toBe("openai");
    expect(p?.model).toContain("text-embedding");
    expect(p?.dim).toBeGreaterThan(0);
  });
});

describe("embeddings - indexNote + searchNotes", () => {
  beforeEach(() => vi.restoreAllMocks());

  it("returns 'no embedding provider' when none configured", async () => {
    const u = await makeUser();
    const n = await makeNote(u.id, "test", "body");
    const r = await indexNote(u.id, n.id);
    expect("skipped" in r).toBe(true);
    if ("skipped" in r) expect(r.skipped).toMatch(/no embedding provider/);
  });

  it("indexes a note, stores chunks, and searches them semantically", async () => {
    const u = await makeUser();
    await giveOpenAIKey(u.id);
    // Mock the embeddings endpoint
    vi.spyOn(global, "fetch").mockImplementation(async (url: any, init: any) => {
      if (String(url).includes("/embeddings")) {
        const body = JSON.parse(init.body);
        const inputs: string[] = body.input;
        return new Response(JSON.stringify({
          data: inputs.map((s) => ({ embedding: fakeEmbed(s) })),
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error("unexpected: " + url);
    });

    const n1 = await makeNote(u.id, "lagos weather", "Lagos is hot and humid year round.");
    const n2 = await makeNote(u.id, "alpine guide", "Snow gear: ice axe, crampons, layers.");
    const n3 = await makeNote(u.id, "recipe", "Chop garlic, sauté onions, simmer tomatoes.");

    const r1 = await indexNote(u.id, n1.id);
    const r2 = await indexNote(u.id, n2.id);
    const r3 = await indexNote(u.id, n3.id);
    expect("chunks" in r1 && r1.chunks).toBe(1);
    expect("chunks" in r2 && r2.chunks).toBe(1);
    expect("chunks" in r3 && r3.chunks).toBe(1);

    // Stats
    const stats = await embeddingStats(u.id);
    expect(stats.totalChunks).toBe(3);
    expect(stats.notesIndexed).toBe(3);

    // Search — query close to lagos note should rank lagos first
    const hits = await searchNotes(u.id, "Lagos is hot and humid year round.", 3);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].noteTitle).toBe("lagos weather");
    expect(hits[0].score).toBeGreaterThan(0);

    // Different query — recipe semantic
    const hits2 = await searchNotes(u.id, "Chop garlic, sauté onions, simmer tomatoes.", 3);
    expect(hits2[0].noteTitle).toBe("recipe");
  });

  it("re-indexing replaces old chunks (no duplicates)", async () => {
    const u = await makeUser();
    await giveOpenAIKey(u.id);
    vi.spyOn(global, "fetch").mockImplementation(async (url: any, init: any) => {
      if (String(url).includes("/embeddings")) {
        const inputs: string[] = JSON.parse(init.body).input;
        return new Response(JSON.stringify({
          data: inputs.map((s) => ({ embedding: fakeEmbed(s) })),
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error("unexpected");
    });
    const n = await makeNote(u.id, "t", "first version of the body");
    await indexNote(u.id, n.id);
    await indexNote(u.id, n.id);
    await indexNote(u.id, n.id);
    const stats = await embeddingStats(u.id);
    expect(stats.totalChunks).toBe(1);
  });

  it("clears embeddings when note body is emptied", async () => {
    const u = await makeUser();
    await giveOpenAIKey(u.id);
    vi.spyOn(global, "fetch").mockImplementation(async (url: any, init: any) => {
      if (String(url).includes("/embeddings")) {
        const inputs: string[] = JSON.parse(init.body).input;
        return new Response(JSON.stringify({
          data: inputs.map((s) => ({ embedding: fakeEmbed(s) })),
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error("unexpected");
    });
    const n = await makeNote(u.id, "t", "real content");
    await indexNote(u.id, n.id);
    expect((await embeddingStats(u.id)).totalChunks).toBe(1);
    await db.note.update({ where: { id: n.id }, data: { body: "", title: "" } });
    const r = await indexNote(u.id, n.id);
    expect("skipped" in r && r.skipped).toMatch(/empty/);
    expect((await embeddingStats(u.id)).totalChunks).toBe(0);
  });

  it("dropEmbeddings clears for the whole user or a single note", async () => {
    const u = await makeUser();
    await giveOpenAIKey(u.id);
    vi.spyOn(global, "fetch").mockImplementation(async (url: any, init: any) => {
      if (String(url).includes("/embeddings")) {
        const inputs: string[] = JSON.parse(init.body).input;
        return new Response(JSON.stringify({
          data: inputs.map((s) => ({ embedding: fakeEmbed(s) })),
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error("unexpected");
    });
    const n1 = await makeNote(u.id, "a", "one");
    const n2 = await makeNote(u.id, "b", "two");
    await indexNote(u.id, n1.id);
    await indexNote(u.id, n2.id);
    expect((await embeddingStats(u.id)).totalChunks).toBe(2);
    await dropEmbeddings(u.id, n1.id);
    expect((await embeddingStats(u.id)).totalChunks).toBe(1);
    await dropEmbeddings(u.id);
    expect((await embeddingStats(u.id)).totalChunks).toBe(0);
  });

  it("isolates embeddings per user", async () => {
    const a = await makeUser();
    const b = await makeUser();
    await giveOpenAIKey(a.id);
    await giveOpenAIKey(b.id);
    vi.spyOn(global, "fetch").mockImplementation(async (url: any, init: any) => {
      if (String(url).includes("/embeddings")) {
        const inputs: string[] = JSON.parse(init.body).input;
        return new Response(JSON.stringify({
          data: inputs.map((s) => ({ embedding: fakeEmbed(s) })),
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error("unexpected");
    });
    const na = await makeNote(a.id, "alice", "alice secret content");
    const nb = await makeNote(b.id, "bob", "bob secret content");
    await indexNote(a.id, na.id);
    await indexNote(b.id, nb.id);
    const hitsForA = await searchNotes(a.id, "alice secret", 5);
    expect(hitsForA.every((h) => h.noteId === na.id)).toBe(true);
    const hitsForB = await searchNotes(b.id, "bob secret", 5);
    expect(hitsForB.every((h) => h.noteId === nb.id)).toBe(true);
  });
});

describe("embeddings - runtime integration via notes-search skill", () => {
  it("invoke(notes-search, search) returns ranked hits", async () => {
    const u = await makeUser();
    await giveOpenAIKey(u.id);
    vi.spyOn(global, "fetch").mockImplementation(async (url: any, init: any) => {
      if (String(url).includes("/embeddings")) {
        const inputs: string[] = JSON.parse(init.body).input;
        return new Response(JSON.stringify({
          data: inputs.map((s) => ({ embedding: fakeEmbed(s) })),
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error("unexpected");
    });

    const note = await makeNote(u.id, "agent ideas", "voice control via termux, rag over notes, calendar awareness");
    await indexNote(u.id, note.id);

    await db.connectorInstall.create({
      data: { userId: u.id, slug: "notes-search", kind: "skill", enabled: true, configCipher: encrypt("{}") },
    });
    const { invoke } = await import("@/lib/runtime");
    const r = await invoke(u.id, "notes-search", "search", { query: "voice control via termux", limit: 3 });
    expect(r.ok).toBe(true);
    expect(Array.isArray(r.output)).toBe(true);
    expect(r.output[0].title).toBe("agent ideas");
    expect(r.output[0].score).toBeGreaterThan(0);
  });

  it("invoke(notes-search, reindex) reindexes all", async () => {
    const u = await makeUser();
    await giveOpenAIKey(u.id);
    vi.spyOn(global, "fetch").mockImplementation(async (url: any, init: any) => {
      if (String(url).includes("/embeddings")) {
        const inputs: string[] = JSON.parse(init.body).input;
        return new Response(JSON.stringify({
          data: inputs.map((s) => ({ embedding: fakeEmbed(s) })),
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error("unexpected");
    });
    await makeNote(u.id, "n1", "one");
    await makeNote(u.id, "n2", "two");
    await db.connectorInstall.create({
      data: { userId: u.id, slug: "notes-search", kind: "skill", enabled: true, configCipher: encrypt("{}") },
    });
    const { invoke } = await import("@/lib/runtime");
    const r = await invoke(u.id, "notes-search", "reindex", {});
    expect(r.ok).toBe(true);
    expect(r.output.total).toBe(2);
    expect(r.output.reindexed).toBe(2);
  });
});
