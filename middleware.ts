import { NextRequest, NextResponse } from "next/server";

const isProd = process.env.NODE_ENV === "production";

// Build a strict CSP. We use 'unsafe-inline' for styles because Tailwind injects them;
// 'unsafe-eval' would only be needed if we used eval-based libs (we don't).
function csp() {
  const directives: Record<string, string[]> = {
    "default-src": ["'self'"],
    "script-src": ["'self'", isProd ? "" : "'unsafe-eval'", "'unsafe-inline'"].filter(Boolean) as string[],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:", "https:"],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'", "https:", "http:", "ws:", "wss:"], // app needs to reach 3rd-party APIs
    "worker-src": ["'self'"],            // service worker
    "manifest-src": ["'self'"],          // web app manifest
    "frame-ancestors": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "object-src": ["'none'"],
  };
  return Object.entries(directives)
    .map(([k, v]) => `${k} ${v.join(" ")}`)
    .join("; ");
}

export function middleware(req: NextRequest) {
  const res = NextResponse.next();

  // Security headers
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  res.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), interest-cohort=()");
  res.headers.set("X-DNS-Prefetch-Control", "off");

  if (isProd) {
    res.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
    res.headers.set("Content-Security-Policy", csp());
  }

  // Service worker must NEVER be cached by the browser for long — otherwise
  // users get stuck on an old version. The body is still cached by the SW itself.
  const path = req.nextUrl.pathname;
  if (path === "/sw.js") {
    res.headers.set("Cache-Control", "no-cache, no-store, must-revalidate");
    res.headers.set("Service-Worker-Allowed", "/");
  } else if (path === "/manifest.webmanifest") {
    res.headers.set("Cache-Control", "public, max-age=3600");
  }

  // Request ID for tracing
  const reqId = req.headers.get("x-request-id") || crypto.randomUUID();
  res.headers.set("x-request-id", reqId);

  return res;
}

export const config = {
  matcher: [
    // skip static assets + Next internals
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)",
  ],
};
