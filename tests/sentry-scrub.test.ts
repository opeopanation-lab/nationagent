import { describe, it, expect } from "vitest";
import { beforeSend, scrubBreadcrumb } from "@/lib/sentry-scrub";

describe("sentry-scrub - sensitive keys", () => {
  it("redacts known sensitive keys at any depth", () => {
    const e: any = {
      extra: {
        password: "hunter2",
        passwordHash: "$2a$12$abc",
        access_token: "ghp_realtokenhere",
        refresh_token: "rt_secret",
        accessTokenCipher: "ZW5jcnlwdGVk",
        configCipher: "ZW5jcnlwdGVk",
        keyCipher: "ZW5jcnlwdGVk",
        webhook: "https://hooks.slack.com/services/T/B/SECRET",
        nested: { apiKey: "sk-real", child: { secret: "yes", clientSecret: "GOCSPX-real" } },
      },
    };
    const cleaned = beforeSend(e, {} as any)!;
    expect(cleaned.extra.password).toBe("[REDACTED]");
    expect(cleaned.extra.passwordHash).toBe("[REDACTED]");
    expect(cleaned.extra.access_token).toBe("[REDACTED]");
    expect(cleaned.extra.refresh_token).toBe("[REDACTED]");
    expect(cleaned.extra.accessTokenCipher).toBe("[REDACTED]");
    expect(cleaned.extra.configCipher).toBe("[REDACTED]");
    expect(cleaned.extra.keyCipher).toBe("[REDACTED]");
    expect(cleaned.extra.webhook).toBe("[REDACTED]");
    expect(cleaned.extra.nested.apiKey).toBe("[REDACTED]");
    expect(cleaned.extra.nested.child.secret).toBe("[REDACTED]");
    expect(cleaned.extra.nested.child.clientSecret).toBe("[REDACTED]");
  });

  it("redacts headers and cookies", () => {
    const e: any = {
      request: {
        headers: { Authorization: "Bearer sk-real-key", "x-csrf-token": "a".repeat(64), "User-Agent": "Mozilla" },
        cookies: { na_session: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.payload.sig" },
      },
    };
    const cleaned = beforeSend(e, {} as any)!;
    expect(cleaned.request!.headers!.Authorization).toBe("[REDACTED]");
    expect(cleaned.request!.headers!["x-csrf-token"]).toBe("[REDACTED]");
    expect(cleaned.request!.headers!["User-Agent"]).toBe("Mozilla");
    // cookies map keys aren't in the sensitive set, but the JWT value is matched by pattern
    expect(JSON.stringify(cleaned.request!.cookies)).toContain("[REDACTED]");
  });
});

describe("sentry-scrub - pattern-based string scrubbing", () => {
  it.each([
    ["sk-ant-api03-abc123def456",          "[REDACTED]"],
    ["sk-or-v1-realopenrouterkey",         "[REDACTED]"],
    ["gsk_groqkey1234567890",              "[REDACTED]"],
    ["ghp_githubpat1234567890",            "[REDACTED]"],
    ["xoxb-slackbottoken-123-abc-def",     "[REDACTED]"],
    ["AKIAIOSFODNN7EXAMPLE",               "[REDACTED]"],
    ["eyJhbc.eyJ123.signature_part_here",  "[REDACTED]"],
  ])("redacts inline secret %s in messages", (raw, expected) => {
    const e = { message: `Error talking to API: ${raw}`, extra: {} } as any;
    const cleaned = beforeSend(e, {} as any)!;
    expect(cleaned.message).toContain(expected);
    expect(cleaned.message).not.toContain(raw);
  });

  it("64-hex CSRF-like tokens are scrubbed", () => {
    const token = "a".repeat(64);
    const e = { message: `csrf ${token} mismatch`, extra: {} } as any;
    const cleaned = beforeSend(e, {} as any)!;
    expect(cleaned.message).not.toContain(token);
  });

  it("leaves normal messages alone", () => {
    const e = { message: "Hello world: response 200 OK", extra: {} } as any;
    const cleaned = beforeSend(e, {} as any)!;
    expect(cleaned.message).toBe("Hello world: response 200 OK");
  });
});

describe("sentry-scrub - exception values + query strings", () => {
  it("scrubs token-shaped strings inside exception values", () => {
    const e: any = {
      exception: { values: [{ type: "Error", value: "Failed: sk-or-v1-realkey" }] },
      extra: {},
    };
    const cleaned = beforeSend(e, {} as any)!;
    expect(cleaned.exception!.values![0].value).toBe("Failed: [REDACTED]");
  });

  it("scrubs query strings", () => {
    const e: any = {
      request: { query_string: "code=abc&access_token=ghp_secretvalue&state=ok" },
      extra: {},
    };
    const cleaned = beforeSend(e, {} as any)!;
    expect(cleaned.request!.query_string).toContain("[REDACTED]");
    expect(cleaned.request!.query_string).not.toContain("ghp_secretvalue");
  });

  it("does not crash on unexpected shapes", () => {
    expect(() => beforeSend({} as any, {} as any)).not.toThrow();
    expect(() => beforeSend({ extra: { circular: undefined } } as any, {} as any)).not.toThrow();
  });

  it("limits recursion depth to avoid runaway objects", () => {
    let deep: any = { v: "ok" };
    for (let i = 0; i < 30; i++) deep = { nested: deep };
    const e = { extra: deep } as any;
    expect(() => beforeSend(e, {} as any)).not.toThrow();
  });
});

describe("sentry-scrub - breadcrumbs", () => {
  it("scrubs breadcrumb messages", () => {
    const b = { message: "sending sk-ant-abc to api", data: { token: "sk-ant-secret" } };
    const cleaned = scrubBreadcrumb(b);
    expect(cleaned.message).not.toContain("sk-ant-abc");
    expect(cleaned.data!.token).toBe("[REDACTED]");
  });
});
