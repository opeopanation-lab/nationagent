import { describe, it, expect, vi } from "vitest";
import { db } from "@/lib/db";
import { encrypt } from "@/lib/crypto";

async function makeUser() {
  return await db.user.create({
    data: { email: `c-${Date.now()}-${Math.random()}@x.com`, name: "C", passwordHash: "x" },
  });
}
async function install(userId: string, slug: string, cfg: any = {}) {
  return await db.connectorInstall.create({
    data: { userId, slug, kind: "connector", enabled: true, configCipher: encrypt(JSON.stringify(cfg)) },
  });
}

describe("runtime - Slack connector", () => {
  it("rejects non-slack webhook URLs", async () => {
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "slack", { webhook: "https://evil.example.com/hook" });
    const r = await invoke(u.id, "slack", "post_message", { text: "hi" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Invalid Slack/);
  });

  it("requires a webhook", async () => {
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "slack", {});
    const r = await invoke(u.id, "slack", "post_message", { text: "hi" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/webhook/);
  });

  it("posts when webhook is valid", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(new Response("ok", { status: 200 }));
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "slack", { webhook: "https://hooks.slack.com/services/T/B/x" });
    const r = await invoke(u.id, "slack", "post_message", { text: "hello world" });
    expect(r.ok).toBe(true);
  });
});

describe("runtime - Discord connector", () => {
  it("rejects non-discord webhook URLs", async () => {
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "discord", { webhook: "https://evil.example.com/hook" });
    const r = await invoke(u.id, "discord", "post_message", { content: "hi" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Invalid Discord/);
  });

  it("accepts the discord.com webhook prefix", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(new Response("ok", { status: 200 }));
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "discord", { webhook: "https://discord.com/api/webhooks/abc/xyz" });
    const r = await invoke(u.id, "discord", "post_message", { content: "hi" });
    expect(r.ok).toBe(true);
  });
});

describe("runtime - GitHub connector", () => {
  it("rejects malformed repo on list_issues", async () => {
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "github", { token: "ghp_fake" });
    const r = await invoke(u.id, "github", "list_issues", { repo: "no-slash-here" });
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/Invalid repo/);
  });

  it("requires token", async () => {
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "github", {});
    const r = await invoke(u.id, "github", "list_repos", {});
    expect(r.ok).toBe(false);
    expect(r.error).toMatch(/token/i);
  });

  it("returns repo list from fake API", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(new Response(JSON.stringify([
      { full_name: "owner/repo1", private: false, stargazers_count: 5, html_url: "https://x", description: "d" },
    ]), { status: 200 }));
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "github", { token: "ghp_fake" });
    const r = await invoke(u.id, "github", "list_repos", {});
    expect(r.ok).toBe(true);
    expect(r.output[0].name).toBe("owner/repo1");
  });
});

describe("runtime - Web Search (zero-config, DDG)", () => {
  it("returns AbstractText results", async () => {
    vi.spyOn(global, "fetch").mockResolvedValueOnce(new Response(JSON.stringify({
      AbstractText: "Lagos is a city in Nigeria",
      Heading: "Lagos",
      AbstractURL: "https://en.wikipedia.org/wiki/Lagos",
      RelatedTopics: [],
    }), { status: 200 }));
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "websearch");
    const r = await invoke(u.id, "websearch", "search", { query: "Lagos" });
    expect(r.ok).toBe(true);
    expect(r.output[0].snippet).toMatch(/Nigeria/);
  });

  it("rejects empty query", async () => {
    const { invoke } = await import("@/lib/runtime");
    const u = await makeUser();
    await install(u.id, "websearch");
    const r = await invoke(u.id, "websearch", "search", { query: "" });
    expect(r.ok).toBe(false);
  });
});
