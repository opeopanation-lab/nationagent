import { describe, it, expect, vi } from "vitest";

// Mock next/headers BEFORE importing the module under test
const cookieStore = new Map<string, { value: string }>();
vi.mock("next/headers", () => ({
  cookies: () => ({
    get: (name: string) => cookieStore.get(name),
    set: (name: string, value: string) => { cookieStore.set(name, { value }); },
    delete: (name: string) => { cookieStore.delete(name); },
  }),
}));

const { getOrCreateCsrfToken, verifyCsrf } = await import("@/lib/csrf");

function reqWith(opts: { method: string; cookie?: string; header?: string }) {
  const headers = new Headers();
  if (opts.cookie) headers.set("cookie", opts.cookie);
  if (opts.header) headers.set("x-csrf-token", opts.header);
  return new Request("http://test/x", { method: opts.method, headers });
}

describe("csrf", () => {
  it("getOrCreateCsrfToken issues a 64-char hex token", () => {
    cookieStore.clear();
    const token = getOrCreateCsrfToken();
    expect(token).toMatch(/^[a-f0-9]{64}$/);
  });

  it("returns existing token on subsequent calls", () => {
    cookieStore.clear();
    const a = getOrCreateCsrfToken();
    const b = getOrCreateCsrfToken();
    expect(a).toBe(b);
  });

  it("GET requests bypass verification", () => {
    expect(() => verifyCsrf(reqWith({ method: "GET" }))).not.toThrow();
  });

  it("POST without token is rejected", () => {
    expect(() => verifyCsrf(reqWith({ method: "POST" }))).toThrow(/CSRF/);
  });

  it("POST with cookie but no header is rejected", () => {
    expect(() => verifyCsrf(reqWith({
      method: "POST",
      cookie: `na_csrf=${"a".repeat(64)}`,
    }))).toThrow(/CSRF/);
  });

  it("POST with mismatched tokens is rejected", () => {
    expect(() => verifyCsrf(reqWith({
      method: "POST",
      cookie: `na_csrf=${"a".repeat(64)}`,
      header: "b".repeat(64),
    }))).toThrow(/Invalid CSRF/);
  });

  it("POST with matching tokens passes", () => {
    const token = "c".repeat(64);
    expect(() => verifyCsrf(reqWith({
      method: "POST",
      cookie: `na_csrf=${token}`,
      header: token,
    }))).not.toThrow();
  });

  it("accepts PUT and PATCH and DELETE", () => {
    const token = "d".repeat(64);
    for (const method of ["PUT", "PATCH", "DELETE"]) {
      expect(() => verifyCsrf(reqWith({
        method,
        cookie: `na_csrf=${token}`,
        header: token,
      }))).not.toThrow();
    }
  });
});
