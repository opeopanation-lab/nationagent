// Validated environment configuration. Fails fast on bad config.
import { z } from "zod";

// Helper: treat empty string as undefined before validation
const optionalUrl = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v : undefined))
  .pipe(z.string().url().optional());

const optionalString = z
  .string()
  .optional()
  .transform((v) => (v && v.trim() !== "" ? v : undefined));

const schema = z.object({
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  AUTH_SECRET: z.string().min(1, "AUTH_SECRET is required"),
  PORT: z.coerce.number().default(3000),

  // Optional provider fallbacks
  OPENROUTER_API_KEY: optionalString,
  OPENAI_API_KEY: optionalString,
  ANTHROPIC_API_KEY: optionalString,
  GROQ_API_KEY: optionalString,
  OLLAMA_URL: optionalUrl,

  // Shell
  SHELL_ALLOW_UNRESTRICTED: z
    .string()
    .optional()
    .transform((v) => v === "true"),
  SHELL_TIMEOUT_MS: z.coerce.number().default(15000),

  // Termux
  ADB_HOST: optionalString,
  TERMUX_MCP_URL: optionalString,
  TERMUX_MCP_TOKEN: optionalString,

  // Rate limiting
  RATE_LIMIT_WINDOW_MS: z.coerce.number().default(60_000),
  RATE_LIMIT_MAX: z.coerce.number().default(120),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().default(10),

  // Scheduler / job queue
  ENABLE_SCHEDULER: z
    .string()
    .optional()
    .default("true")
    .transform((v) => v !== "false"),
  REDIS_URL: optionalString,                                 // e.g. redis://localhost:6379
  JOB_QUEUE_CONCURRENCY: z.coerce.number().int().min(1).max(64).default(5),
  JOB_DEFAULT_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(10).default(3),
  /** When true, this process runs as a worker only (no HTTP server). */
  WORKER_ONLY: z.string().optional().transform((v) => v === "true"),
  /** When false, this process is a web server only (does not start a worker). */
  RUN_WORKER_IN_WEB: z.string().optional().default("true").transform((v) => v !== "false"),

  // Logging
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  // Application
  PUBLIC_URL: optionalUrl,
  TRUST_PROXY: z
    .string()
    .optional()
    .transform((v) => v === "true"),

  // OAuth client credentials (per provider, optional).
  // The "Connect with X" button only appears when both id and secret are set.
  GITHUB_OAUTH_CLIENT_ID: optionalString,
  GITHUB_OAUTH_CLIENT_SECRET: optionalString,
  SLACK_OAUTH_CLIENT_ID: optionalString,
  SLACK_OAUTH_CLIENT_SECRET: optionalString,
  GOOGLE_OAUTH_CLIENT_ID: optionalString,
  GOOGLE_OAUTH_CLIENT_SECRET: optionalString,
  NOTION_OAUTH_CLIENT_ID: optionalString,
  NOTION_OAUTH_CLIENT_SECRET: optionalString,
  LINEAR_OAUTH_CLIENT_ID: optionalString,
  LINEAR_OAUTH_CLIENT_SECRET: optionalString,
  SPOTIFY_OAUTH_CLIENT_ID: optionalString,
  SPOTIFY_OAUTH_CLIENT_SECRET: optionalString,

  // SMTP — required only for email verification + password reset.
  // When unset, the app still works; those flows simply log the token to stdout for dev.
  SMTP_URL: optionalString,                                  // e.g. smtps://user:pass@smtp.gmail.com:465
  SMTP_FROM: optionalString,                                 // e.g. "NationAgent <noreply@example.com>"
  EMAIL_VERIFICATION_REQUIRED: z.string().optional().default("false").transform((v) => v === "true"),

  // Backups
  BACKUP_DIR: optionalString,                                // default: <cwd>/backups
  BACKUP_DAILY_KEEP: z.coerce.number().int().min(0).max(365).default(14),
  BACKUP_WEEKLY_KEEP: z.coerce.number().int().min(0).max(104).default(8),
  BACKUP_CRON: z.string().optional().default("17 3 * * *"),  // 03:17 daily
  BACKUP_AUTO: z.string().optional().default("true").transform((v) => v !== "false"),

  // Sentry observability (optional). When SENTRY_DSN is unset, all Sentry code no-ops.
  SENTRY_DSN: optionalString,
  NEXT_PUBLIC_SENTRY_DSN: optionalString, // exposed to client; usually same as SENTRY_DSN
  SENTRY_ENVIRONMENT: optionalString,
  SENTRY_RELEASE: optionalString,
  SENTRY_TRACES_SAMPLE_RATE: z.coerce.number().min(0).max(1).optional().default(0.1),
  SENTRY_PROFILES_SAMPLE_RATE: z.coerce.number().min(0).max(1).optional().default(0),
  SENTRY_REPLAY_SAMPLE_RATE: z.coerce.number().min(0).max(1).optional().default(0),
  SENTRY_REPLAY_ON_ERROR_SAMPLE_RATE: z.coerce.number().min(0).max(1).optional().default(1),
  SENTRY_DEBUG: z.string().optional().transform((v) => v === "true"),
  // For uploading source maps from CI:
  SENTRY_AUTH_TOKEN: optionalString,
  SENTRY_ORG: optionalString,
  SENTRY_PROJECT: optionalString,
});

function load() {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    // eslint-disable-next-line no-console
    console.error("❌ Invalid environment configuration:");
    for (const issue of parsed.error.issues) {
      // eslint-disable-next-line no-console
      console.error(`   ${issue.path.join(".")}: ${issue.message}`);
    }
    if (process.env.NODE_ENV === "production") {
      process.exit(1);
    }
    // dev fallback so the app still boots locally
    return schema.parse({
      NODE_ENV: process.env.NODE_ENV || "development",
      DATABASE_URL: process.env.DATABASE_URL || "file:./prisma/dev.db",
      AUTH_SECRET: process.env.AUTH_SECRET || "dev-secret-please-change-in-production-min-32",
    });
  }
  // Production sanity checks
  if (parsed.data.NODE_ENV === "production") {
    if (parsed.data.AUTH_SECRET.length < 32) {
      // eslint-disable-next-line no-console
      console.error("❌ AUTH_SECRET must be at least 32 chars in production");
      process.exit(1);
    }
    if (parsed.data.AUTH_SECRET.startsWith("dev-")) {
      // eslint-disable-next-line no-console
      console.error("❌ AUTH_SECRET appears to be the default dev value. Set a real one.");
      process.exit(1);
    }
  }
  return parsed.data;
}

// Cached parsed env. Exposed as a Proxy so individual property reads always
// reflect the LATEST process.env (important for tests that mutate env).
let cached: ReturnType<typeof load> | null = null;
function ensure() {
  if (cached) return cached;
  cached = load();
  return cached;
}

export const env = new Proxy({} as ReturnType<typeof load>, {
  get(_t, prop: string) {
    const c = ensure();
    // Some keys can mutate between calls (mostly OAuth + REDIS_URL during tests).
    // Re-read process.env for these so tests don't need a module reset.
    const liveKeys = new Set([
      "REDIS_URL", "SENTRY_DSN", "NEXT_PUBLIC_SENTRY_DSN",
      "GITHUB_OAUTH_CLIENT_ID", "GITHUB_OAUTH_CLIENT_SECRET",
      "SLACK_OAUTH_CLIENT_ID", "SLACK_OAUTH_CLIENT_SECRET",
      "GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET",
      "NOTION_OAUTH_CLIENT_ID", "NOTION_OAUTH_CLIENT_SECRET",
      "LINEAR_OAUTH_CLIENT_ID", "LINEAR_OAUTH_CLIENT_SECRET",
      "SPOTIFY_OAUTH_CLIENT_ID", "SPOTIFY_OAUTH_CLIENT_SECRET",
      "OPENROUTER_API_KEY", "OPENAI_API_KEY", "ANTHROPIC_API_KEY", "GROQ_API_KEY",
      "ADB_HOST", "TERMUX_MCP_URL", "TERMUX_MCP_TOKEN", "OLLAMA_URL",
      "BACKUP_DIR", "SMTP_URL", "SMTP_FROM",
    ]);
    if (liveKeys.has(prop)) {
      const v = process.env[prop];
      return v && v.trim() !== "" ? v : undefined;
    }
    return (c as any)[prop];
  },
});

export type Env = ReturnType<typeof load>;

/** Force a re-parse. Useful in tests when changing env between test files. */
export function resetEnvCache() { cached = null; }
