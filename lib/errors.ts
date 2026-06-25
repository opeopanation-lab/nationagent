import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { logger } from "./logger";
import { captureException } from "./observability";

export class HttpError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
    this.name = "HttpError";
  }
}

export class UnauthorizedError extends HttpError {
  constructor(message = "Unauthorized") {
    super(401, message, "UNAUTHORIZED");
  }
}

export class ForbiddenError extends HttpError {
  constructor(message = "Forbidden") {
    super(403, message, "FORBIDDEN");
  }
}

export class NotFoundError extends HttpError {
  constructor(message = "Not found") {
    super(404, message, "NOT_FOUND");
  }
}

export class ValidationError extends HttpError {
  constructor(message = "Invalid input", public issues?: any) {
    super(400, message, "VALIDATION_ERROR");
  }
}

export class RateLimitError extends HttpError {
  constructor(message = "Too many requests", public retryAfter?: number) {
    super(429, message, "RATE_LIMITED");
  }
}

export function handleApiError(err: unknown, requestId?: string): NextResponse {
  if (err instanceof Response) {
    return err as unknown as NextResponse;
  }
  if (err instanceof ZodError) {
    logger.warn({ issues: err.issues, requestId }, "Validation failed");
    return NextResponse.json(
      { error: "Validation failed", code: "VALIDATION_ERROR", issues: err.issues },
      { status: 400 }
    );
  }
  if (err instanceof RateLimitError) {
    const res = NextResponse.json({ error: err.message, code: err.code }, { status: 429 });
    if (err.retryAfter) res.headers.set("Retry-After", String(err.retryAfter));
    return res;
  }
  if (err instanceof HttpError) {
    return NextResponse.json({ error: err.message, code: err.code }, { status: err.status });
  }
  // Unknown error - log full + send to Sentry, but don't leak details to the client
  logger.error({ err, requestId }, "Unhandled API error");
  captureException(err, { requestId, kind: "api_error" });
  const message = err instanceof Error ? err.message : "Internal server error";
  const expose = process.env.NODE_ENV !== "production";
  return NextResponse.json(
    { error: expose ? message : "Internal server error", code: "INTERNAL_ERROR" },
    { status: 500 }
  );
}

/** Wrap a route handler with logging + error handling. Supports streaming Response too. */
export function withApi<T extends (...args: any[]) => Promise<Response>>(handler: T): T {
  return (async (...args: any[]) => {
    const requestId = crypto.randomUUID();
    const t0 = Date.now();
    let status = 200;
    let req: Request | undefined;
    if (args[0] && typeof (args[0] as any).method === "string") req = args[0] as Request;
    try {
      const res = await handler(...args);
      try { res.headers.set("x-request-id", requestId); } catch {}
      status = res.status;
      return res;
    } catch (err) {
      const res = handleApiError(err, requestId);
      status = res.status;
      return res;
    } finally {
      // Best-effort metric capture; never let observability break the request
      try {
        const { metrics } = await import("./metrics");
        const route = req ? routePathFromUrl(req.url) : "unknown";
        const method = req?.method || "GET";
        metrics.httpRequests.inc({ route, method, status: String(status) });
        metrics.httpDurationMs.observe(Date.now() - t0, { route, method });
      } catch {}
    }
  }) as T;
}

function routePathFromUrl(url: string): string {
  try {
    const p = new URL(url).pathname;
    // Collapse dynamic ids so we don't explode cardinality
    return p
      .replace(/\/[a-z0-9]{25,}\b/g, "/:id")
      .replace(/\/\d+\b/g, "/:n")
      .slice(0, 100);
  } catch { return "unknown"; }
}
