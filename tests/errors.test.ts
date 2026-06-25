import { describe, it, expect } from "vitest";
import { ZodError, z } from "zod";
import {
  HttpError, UnauthorizedError, ForbiddenError, NotFoundError, ValidationError, RateLimitError,
  handleApiError, withApi,
} from "@/lib/errors";
import { NextResponse } from "next/server";

describe("errors - classes", () => {
  it("each error has correct status + code", () => {
    expect(new UnauthorizedError().status).toBe(401);
    expect(new ForbiddenError().status).toBe(403);
    expect(new NotFoundError().status).toBe(404);
    expect(new ValidationError().status).toBe(400);
    expect(new RateLimitError().status).toBe(429);
    expect(new HttpError(418, "teapot").status).toBe(418);
  });
});

describe("errors - handleApiError", () => {
  it("maps ZodError to 400 with issues", async () => {
    const ze = await z.string().safeParseAsync(123);
    if (ze.success) throw new Error("expected fail");
    const res = handleApiError(ze.error);
    expect(res.status).toBe(400);
    const j = await res.json();
    expect(j.code).toBe("VALIDATION_ERROR");
    expect(j.issues.length).toBeGreaterThan(0);
  });

  it("maps RateLimitError with Retry-After", async () => {
    const res = handleApiError(new RateLimitError("slow down", 42));
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBe("42");
  });

  it("maps HttpError directly", async () => {
    const res = handleApiError(new HttpError(409, "conflict", "EMAIL_TAKEN"));
    expect(res.status).toBe(409);
    const j = await res.json();
    expect(j.code).toBe("EMAIL_TAKEN");
  });

  it("maps unknown errors to 500 (hides details in prod)", async () => {
    process.env.NODE_ENV = "production";
    const res = handleApiError(new Error("secret stack trace"));
    expect(res.status).toBe(500);
    const j = await res.json();
    expect(j.error).toBe("Internal server error");
    process.env.NODE_ENV = "test";
  });

  it("exposes message in non-prod", async () => {
    process.env.NODE_ENV = "test";
    const res = handleApiError(new Error("dev-visible"));
    const j = await res.json();
    expect(j.error).toBe("dev-visible");
  });
});

describe("errors - withApi", () => {
  it("attaches x-request-id on success", async () => {
    const handler = withApi(async () => NextResponse.json({ ok: true }));
    const res = await handler();
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  it("catches thrown errors into a response", async () => {
    const handler = withApi(async () => { throw new UnauthorizedError(); });
    const res = await handler();
    expect(res.status).toBe(401);
  });
});
