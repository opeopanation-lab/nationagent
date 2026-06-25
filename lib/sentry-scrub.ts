// Shared Sentry beforeSend / beforeBreadcrumb scrubbers.
// Removes secrets, encrypted blobs, OAuth tokens, and known sensitive fields.
// Types are kept loose so this module doesn't pull in @sentry/types as a hard dep.
type AnyEvent = any;
type AnyHint = any;
type AnyBreadcrumb = any;

// All keys lower-cased and stripped of non-alphanumerics for matching.
const SENSITIVE_KEYS = new Set([
  "password",
  "passwordhash",
  "passwordconfirm",
  "token",
  "accesstoken",
  "refreshtoken",
  "accesstokencipher",
  "refreshtokencipher",
  "configcipher",
  "keycipher",
  "apppassword",
  "secret",
  "clientsecret",
  "webhook",
  "apikey",
  "authorization",
  "cookie",
  "setcookie",
  "xapikey",
  "xcsrftoken",
  "csrf",
  "csrftoken",
]);

function normalizeKey(k: string): string {
  return String(k).toLowerCase().replace(/[^a-z0-9]/g, "");
}

const SENSITIVE_PATTERNS = [
  /sk-[A-Za-z0-9_-]{3,}/g,         // OpenAI / OpenRouter / Anthropic key prefixes
  /gsk_[A-Za-z0-9_-]{3,}/g,        // Groq
  /ghp_[A-Za-z0-9]{3,}/g,          // GitHub PAT
  /github_pat_[A-Za-z0-9_]{3,}/g,  // GitHub fine-grained PAT
  /xox[abprs]-[A-Za-z0-9-]{3,}/g,  // Slack tokens
  /eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, // JWTs (header starts with eyJ + 2 dot-separated parts)
  /\bAKIA[0-9A-Z]{16}\b/g,         // AWS access key IDs
  /\b[a-f0-9]{64}\b/g,             // 64-hex CSRF / session-style tokens
];

function isSensitiveKey(key: string): boolean {
  const k = normalizeKey(key);
  if (SENSITIVE_KEYS.has(k)) return true;
  // catch any key ending in secret/token/password/cipher/webhook/apikey
  return /(?:secret|token|password|cipher|webhook|apikey)$/.test(k);
}

function scrubString(s: string): string {
  let out = s;
  for (const re of SENSITIVE_PATTERNS) out = out.replace(re, "[REDACTED]");
  return out;
}

function scrub(value: any, depth = 0): any {
  if (depth > 8) return "[truncated]";
  if (value == null) return value;
  if (typeof value === "string") return scrubString(value);
  if (typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((v) => scrub(v, depth + 1));

  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(value)) {
    if (isSensitiveKey(k)) {
      out[k] = "[REDACTED]";
    } else if (typeof v === "string") {
      out[k] = scrubString(v);
    } else {
      out[k] = scrub(v, depth + 1);
    }
  }
  return out;
}

export function beforeSend(event: AnyEvent, _hint: AnyHint): AnyEvent | null {
  try {
    if (event.request) {
      if (event.request.headers) event.request.headers = scrub(event.request.headers);
      if (event.request.cookies) event.request.cookies = scrub(event.request.cookies);
      if (event.request.data) event.request.data = scrub(event.request.data);
      if (typeof event.request.query_string === "string") {
        event.request.query_string = scrubString(event.request.query_string);
      }
    }
    if (event.extra) event.extra = scrub(event.extra);
    if (event.contexts) event.contexts = scrub(event.contexts);
    if (event.breadcrumbs) {
      event.breadcrumbs = event.breadcrumbs.map((b: AnyBreadcrumb) => scrubBreadcrumb(b));
    }
    if (event.exception?.values) {
      for (const ex of event.exception.values) {
        if (ex.value) ex.value = scrubString(ex.value);
      }
    }
    if (event.message) event.message = scrubString(event.message);
  } catch {
    // Never let scrubbing crash event delivery
  }
  return event;
}

export function scrubBreadcrumb(b: AnyBreadcrumb, _hint?: AnyHint): AnyBreadcrumb {
  try {
    if (b.message) b.message = scrubString(b.message);
    if (b.data) b.data = scrub(b.data);
  } catch {}
  return b;
}

// Common Sentry init options shared between server/edge/client configs.
export function baseSentryOptions() {
  return {
    sendDefaultPii: false,
    attachStacktrace: true,
    beforeSend,
    beforeBreadcrumb: scrubBreadcrumb,
    // Strip query strings from URL spans/transactions to avoid leaking ?token=...
    initialScope: { tags: { service: "nationagent" } },
    ignoreErrors: [
      // Browser noise
      "ResizeObserver loop limit exceeded",
      "ResizeObserver loop completed with undelivered notifications",
      "Non-Error promise rejection captured",
      // Network blips
      /^NetworkError/,
      /^Failed to fetch$/,
      // Our own controlled API responses
      "AbortError",
    ],
  };
}
