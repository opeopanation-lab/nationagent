// NationAgent service worker.
// Strategies:
//   - Precache the offline fallback page + app icons + the manifest at install time
//   - Network-first for HTML page navigations (so users see fresh content), with an
//     offline-page fallback when the network is unavailable
//   - Stale-while-revalidate for /_next/static and /icons (these change rarely)
//   - Network-only for /api/* (we never serve stale data for stateful endpoints)
//
// IMPORTANT: bump SW_VERSION on every release so old caches are evicted.
// The version is read from the build-time SW_VERSION query string on the SW URL,
// e.g. <script>navigator.serviceWorker.register('/sw.js?v=2026.06.24.1')</script>,
// so app-level reloads pick up new SW bytes immediately.

const SW_VERSION = new URL(self.location.href).searchParams.get("v") || "dev";
const PRECACHE = `nationagent-precache-${SW_VERSION}`;
const RUNTIME = `nationagent-runtime-${SW_VERSION}`;

const PRECACHE_URLS = [
  "/offline",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/favicon-32.png",
];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(PRECACHE);
    // Best-effort precache: don't fail install if a single asset 404s in dev
    await Promise.allSettled(PRECACHE_URLS.map((u) => cache.add(u)));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith("nationagent-") && !k.endsWith(SW_VERSION))
        .map((k) => caches.delete(k))
    );
    await self.clients.claim();
  })());
});

// Listen for an explicit "skip waiting" trigger from the page (used when the UI
// surfaces an "update available" toast and the user clicks "Reload").
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

function isHtmlRequest(req) {
  if (req.mode === "navigate") return true;
  const accept = req.headers.get("accept") || "";
  return accept.includes("text/html");
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API responses or SSE streams or Sentry tunnel
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/monitoring") ||
    req.headers.get("accept") === "text/event-stream"
  ) {
    return; // fall through to default browser fetch
  }

  // Skip Next.js HMR / dev internals
  if (url.pathname.startsWith("/_next/webpack-hmr")) return;

  if (isHtmlRequest(req)) {
    event.respondWith(networkFirstHtml(req));
    return;
  }

  // /_next/static + /icons → stale-while-revalidate
  if (url.pathname.startsWith("/_next/static") || url.pathname.startsWith("/icons/") ||
      url.pathname === "/manifest.webmanifest" || url.pathname === "/favicon.ico" ||
      url.pathname === "/apple-touch-icon.png" || url.pathname === "/favicon-32.png") {
    event.respondWith(staleWhileRevalidate(req));
    return;
  }

  // Default: try network, fall back to cache if we have it
  event.respondWith((async () => {
    try { return await fetch(req); }
    catch {
      const cached = await caches.match(req);
      if (cached) return cached;
      throw new Error("Network failed and not in cache");
    }
  })());
});

async function networkFirstHtml(req) {
  const cache = await caches.open(RUNTIME);
  try {
    const fresh = await fetch(req);
    // Cache successful HTML page responses
    if (fresh.ok) cache.put(req, fresh.clone()).catch(() => {});
    return fresh;
  } catch {
    const cached = await cache.match(req);
    if (cached) return cached;
    // Last resort: the precached offline page
    const offline = await caches.match("/offline");
    if (offline) return offline;
    return new Response("Offline and no cached page available.", {
      status: 503,
      headers: { "content-type": "text/plain" },
    });
  }
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(RUNTIME);
  const cached = await cache.match(req);
  const fetchPromise = fetch(req).then((res) => {
    if (res && res.ok) cache.put(req, res.clone()).catch(() => {});
    return res;
  }).catch(() => undefined);
  return cached || (await fetchPromise) || new Response("Not available offline", { status: 503 });
}
