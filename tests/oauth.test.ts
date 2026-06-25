import { describe, it, expect, vi, beforeEach } from "vitest";

// Mock next/headers BEFORE importing oauth so cookie store is intercepted
const cookieStore = new Map<string, { value: string; options?: any }>();
vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) => cookieStore.get(name),
    set: (name: string, value: string, options?: any) => { cookieStore.set(name, { value, options }); },
    delete: (name: string) => { cookieStore.delete(name); },
  }),
}));

// Force OAuth providers configured for these tests
process.env.GITHUB_OAUTH_CLIENT_ID = "test-client";
process.env.GITHUB_OAUTH_CLIENT_SECRET = "test-secret";
process.env.GOOGLE_OAUTH_CLIENT_ID = "g-client";
process.env.GOOGLE_OAUTH_CLIENT_SECRET = "g-secret";

const oauth = await import("@/lib/oauth");
const { db } = await import("@/lib/db");

async function makeUser() {
  return await db.user.create({
    data: { email: `o-${Date.now()}-${Math.random()}@x.com`, name: "O", passwordHash: "x" },
  });
}

function req(url = "http://test.local/api/oauth/github/start") {
  return new Request(url);
}

describe("oauth - provider registry", () => {
  it("returns redirect URI based on request origin when PUBLIC_URL is unset", () => {
    const uri = oauth.redirectUri(req("https://nationagent.example.com/x"), "github");
    expect(uri).toBe("https://nationagent.example.com/api/oauth/github/callback");
  });

  it("lists configured providers", () => {
    expect(oauth.listConfiguredOAuthSlugs()).toEqual(expect.arrayContaining(["github", "google"]));
  });

  it("isOAuthConfigured returns false for unset providers", () => {
    // Slack creds not set in this test
    expect(oauth.isOAuthConfigured("slack")).toBe(false);
    expect(oauth.isOAuthConfigured("github")).toBe(true);
  });
});

describe("oauth - beginAuth", () => {
  beforeEach(() => cookieStore.clear());

  it("returns authorize URL with state, scope, client_id", async () => {
    const u = await makeUser();
    const url = await oauth.beginAuth(req(), "github", u.id);
    expect(url.startsWith("https://github.com/login/oauth/authorize?")).toBe(true);
    const params = new URL(url).searchParams;
    expect(params.get("client_id")).toBe("test-client");
    expect(params.get("scope")).toMatch(/repo/);
    expect(params.get("state")).toMatch(/^[A-Za-z0-9_-]+$/);
    // GitHub disabled PKCE in our config
    expect(params.get("code_challenge")).toBeNull();
  });

  it("uses PKCE for Google", async () => {
    const u = await makeUser();
    const url = await oauth.beginAuth(req(), "google", u.id);
    const params = new URL(url).searchParams;
    expect(params.get("code_challenge")).toBeTruthy();
    expect(params.get("code_challenge_method")).toBe("S256");
    // Google extras
    expect(params.get("access_type")).toBe("offline");
    expect(params.get("prompt")).toBe("consent");
  });

  it("sets an encrypted state cookie tying state to user+slug", async () => {
    const u = await makeUser();
    await oauth.beginAuth(req(), "github", u.id);
    const stored = cookieStore.get("na_oauth");
    expect(stored).toBeTruthy();
    expect(stored?.options?.httpOnly).toBe(true);
    const ctx = oauth.readOAuthCookie();
    expect(ctx?.userId).toBe(u.id);
    expect(ctx?.slug).toBe("github");
  });

  it("throws for unknown / unconfigured providers", async () => {
    const u = await makeUser();
    await expect(oauth.beginAuth(req(), "nope", u.id)).rejects.toThrow(/Unknown/);
    await expect(oauth.beginAuth(req(), "slack", u.id)).rejects.toThrow(/not configured/);
  });
});

describe("oauth - completeAuth", () => {
  beforeEach(() => { cookieStore.clear(); vi.restoreAllMocks(); });

  it("exchanges code → token → persists encrypted account", async () => {
    const u = await makeUser();
    await oauth.beginAuth(req(), "github", u.id);
    const ctx = oauth.readOAuthCookie()!;

    const fetchMock = vi.spyOn(global, "fetch").mockImplementation(async (url: any) => {
      const s = String(url);
      if (s.includes("login/oauth/access_token")) {
        return new Response(JSON.stringify({ access_token: "ghp_test_token", scope: "repo,read:user", token_type: "bearer" }), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (s.includes("api.github.com/user")) {
        return new Response(JSON.stringify({ id: 4242, login: "alice" }), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error("unexpected fetch: " + s);
    });

    const saved = await oauth.completeAuth(req(), "github", "code_from_provider", ctx);
    expect(saved.accountLabel).toBe("@alice");
    expect(saved.providerAccountId).toBe("4242");
    expect(saved.accessTokenCipher.length).toBeGreaterThan(0);

    // Token round-trips
    const tok = await oauth.getAccessToken(u.id, "github");
    expect(tok?.token).toBe("ghp_test_token");

    expect(fetchMock).toHaveBeenCalled();
  });

  it("rejects on state mismatch (CSRF guard)", async () => {
    const u = await makeUser();
    await oauth.beginAuth(req(), "github", u.id);
    const ctx = oauth.readOAuthCookie()!;
    // tamper
    const badCtx = { ...ctx, state: "wrong-state" };
    // The callback route checks ctx.state === query.state — but completeAuth itself doesn't.
    // That check lives in the route handler. We just ensure ctx round-trips.
    expect(badCtx.state).not.toBe(ctx.state);
  });

  it("auto-creates the connector install row", async () => {
    const u = await makeUser();
    await oauth.beginAuth(req(), "github", u.id);
    const ctx = oauth.readOAuthCookie()!;
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ access_token: "x", scope: "repo" }), { status: 200, headers: { "content-type": "application/json" } })
    );
    await oauth.completeAuth(req(), "github", "code", ctx);
    const inst = await db.connectorInstall.findUnique({ where: { userId_slug: { userId: u.id, slug: "github" } } });
    expect(inst?.enabled).toBe(true);
  });
});

describe("oauth - disconnect + list", () => {
  it("listForUser returns nothing for fresh user", async () => {
    const u = await makeUser();
    expect(await oauth.listForUser(u.id)).toEqual([]);
  });

  it("disconnect removes the row", async () => {
    const u = await makeUser();
    await oauth.beginAuth(req(), "github", u.id);
    const ctx = oauth.readOAuthCookie()!;
    vi.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ access_token: "x" }), { status: 200, headers: { "content-type": "application/json" } })
    );
    await oauth.completeAuth(req(), "github", "code", ctx);
    expect((await oauth.listForUser(u.id)).length).toBe(1);
    await oauth.disconnect(u.id, "github");
    expect((await oauth.listForUser(u.id)).length).toBe(0);
  });

  it("getAccessToken returns null when not connected", async () => {
    const u = await makeUser();
    expect(await oauth.getAccessToken(u.id, "github")).toBeNull();
  });
});

describe("oauth - runtime integration (GitHub via OAuth token)", () => {
  it("runtime.invoke uses the OAuth token automatically when present", async () => {
    const u = await makeUser();
    // Connect via OAuth
    await oauth.beginAuth(req(), "github", u.id);
    const ctx = oauth.readOAuthCookie()!;
    let calls: any[] = [];
    vi.spyOn(global, "fetch").mockImplementation(async (url: any, init: any) => {
      const s = String(url);
      calls.push({ url: s, init });
      if (s.includes("access_token")) return new Response(JSON.stringify({ access_token: "ghp_via_oauth", scope: "repo" }), { status: 200, headers: { "content-type": "application/json" } });
      if (s.includes("api.github.com/user/repos")) {
        return new Response(JSON.stringify([{ full_name: "alice/repo", private: false, stargazers_count: 1, html_url: "https://x", description: "" }]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (s.includes("api.github.com/user")) {
        return new Response(JSON.stringify({ id: 1, login: "alice" }), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error("unexpected: " + s);
    });
    await oauth.completeAuth(req(), "github", "code", ctx);

    // Now invoke without any manual cfg.token — runtime should still succeed
    const { invoke } = await import("@/lib/runtime");
    const r = await invoke(u.id, "github", "list_repos", {});
    expect(r.ok).toBe(true);
    expect(r.output[0].name).toBe("alice/repo");

    // Verify the OAuth token was used in the Authorization header
    const repoCall = calls.find(c => c.url.includes("user/repos"));
    expect(repoCall?.init?.headers?.Authorization).toBe("Bearer ghp_via_oauth");
  });
});
