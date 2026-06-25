// Thin shim around @sentry/nextjs so the rest of the app doesn't import Sentry directly.
// When SENTRY_DSN is unset, every export is a safe no-op.

type SeverityLevel = "fatal" | "error" | "warning" | "info" | "debug" | "log";

let Sentry: any = null;
async function load() {
  if (Sentry) return Sentry;
  if (!process.env.SENTRY_DSN) return null;
  try { Sentry = await import("@sentry/nextjs"); }
  catch { Sentry = null; }
  return Sentry;
}
// Eager fire-and-forget; subsequent calls await the cached module
void load();

export function captureException(err: unknown, context?: Record<string, any>) {
  if (!Sentry) { void load(); return; }
  try {
    Sentry.withScope((scope: any) => {
      if (context) {
        if (context.userId) scope.setUser({ id: context.userId });
        if (context.requestId) scope.setTag("request_id", context.requestId);
        if (context.slug) scope.setTag("connector", context.slug);
        if (context.route) scope.setTag("route", context.route);
        const extras: Record<string, any> = {};
        for (const [k, v] of Object.entries(context)) {
          if (!["userId", "requestId", "slug", "route"].includes(k)) extras[k] = v;
        }
        if (Object.keys(extras).length) scope.setContext("extra", extras);
      }
      Sentry.captureException(err);
    });
  } catch {}
}

export function captureMessage(message: string, level: SeverityLevel = "info", context?: Record<string, any>) {
  if (!Sentry) return;
  try {
    Sentry.withScope((scope: any) => {
      scope.setLevel(level);
      if (context) scope.setContext("extra", context);
      Sentry.captureMessage(message);
    });
  } catch {}
}

export function setUser(user: { id: string; email?: string } | null) {
  if (!Sentry) return;
  try { Sentry.setUser(user); } catch {}
}

export function addBreadcrumb(b: { category?: string; message?: string; level?: SeverityLevel; data?: any }) {
  if (!Sentry) return;
  try { Sentry.addBreadcrumb(b); } catch {}
}

export function isEnabled() {
  return !!process.env.SENTRY_DSN;
}
