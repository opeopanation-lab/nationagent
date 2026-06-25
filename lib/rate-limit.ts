// In-memory sliding-window rate limiter. For multi-instance deployments, swap with Redis.
import { env } from "./env";
import { RateLimitError } from "./errors";

interface Bucket {
  count: number;
  resetAt: number;
}

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

// Periodic cleanup to bound memory
setInterval(() => {
  const now = Date.now();
  if (buckets.size > MAX_BUCKETS) {
    // Drop oldest half
    const entries = Array.from(buckets.entries()).sort((a, b) => a[1].resetAt - b[1].resetAt);
    for (let i = 0; i < entries.length / 2; i++) buckets.delete(entries[i][0]);
  }
  for (const [key, bucket] of buckets) {
    if (bucket.resetAt < now) buckets.delete(key);
  }
}, 60_000).unref?.();

export interface RateLimitOptions {
  key: string;
  max?: number;
  windowMs?: number;
}

export function rateLimit({ key, max, windowMs }: RateLimitOptions) {
  const limit = max ?? env.RATE_LIMIT_MAX;
  const win = windowMs ?? env.RATE_LIMIT_WINDOW_MS;
  const now = Date.now();
  const bucket = buckets.get(key);
  if (!bucket || bucket.resetAt < now) {
    buckets.set(key, { count: 1, resetAt: now + win });
    return { remaining: limit - 1, resetAt: now + win };
  }
  bucket.count++;
  if (bucket.count > limit) {
    const retryAfter = Math.ceil((bucket.resetAt - now) / 1000);
    // Best-effort metric (don't fail the throw if metrics module isn't ready).
    // Use dynamic-import-via-require so this stays sync for the throw site.
    try {
      // eslint-disable-next-line global-require
      const m = require("./metrics");
      m?.metrics?.rateLimitHits?.inc?.({});
    } catch {}
    throw new RateLimitError(`Rate limit exceeded. Try again in ${retryAfter}s.`, retryAfter);
  }
  return { remaining: limit - bucket.count, resetAt: bucket.resetAt };
}

export function rateLimitFromRequest(req: Request, scope: string, opts?: Partial<RateLimitOptions>) {
  const ip = getClientIp(req);
  const key = `${scope}:${ip}`;
  return rateLimit({ key, ...opts });
}

export function getClientIp(req: Request): string {
  const trust = env.TRUST_PROXY;
  if (trust) {
    const xff = req.headers.get("x-forwarded-for");
    if (xff) return xff.split(",")[0].trim();
    const real = req.headers.get("x-real-ip");
    if (real) return real;
  }
  return "unknown";
}
