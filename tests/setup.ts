// Vitest global setup: configures a clean DB per test run.
//
// Default: spin up a fresh SQLite file at prisma/test.db and `prisma db push` the schema.
// Override:  if DATABASE_URL is set to a postgres URL *before* vitest starts, we use that
//            DB as-is (assumed already migrated). This is how the pgvector integration
//            suite runs against a real Postgres + pgvector instance.
import { execSync } from "child_process";
import fs from "fs";
import path from "path";
import { beforeAll, afterAll, beforeEach } from "vitest";

const PREEXISTING_PG = /^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL || "");
const TEST_DB = path.resolve(__dirname, "../prisma/test.db");

// CRITICAL: set env BEFORE any module that imports @/lib/env or @/lib/db is loaded.
process.env.NODE_ENV = "test";
if (!PREEXISTING_PG) {
  process.env.DATABASE_URL = `file:${TEST_DB}`;
}
process.env.AUTH_SECRET = "test-secret-for-unit-tests-only-32chars-min!!!!";
process.env.LOG_LEVEL = "error";
process.env.ENABLE_SCHEDULER = "false";
process.env.SHELL_ALLOW_UNRESTRICTED = "false";
process.env.SHELL_TIMEOUT_MS = "5000";
process.env.RATE_LIMIT_MAX = "1000";
process.env.AUTH_RATE_LIMIT_MAX = "1000";
// Force tests to use the in-process fallback path so they don't depend on Redis.
delete process.env.REDIS_URL;
delete process.env.OLLAMA_URL; // no implicit Ollama fallback in tests
process.env.RUN_WORKER_IN_WEB = "false";

// Vitest's `env` config doesn't run early enough for .env values loaded by Vite.
// Re-clear before every test to make sure no real REDIS_URL leaks in.
beforeEach(() => {
  delete process.env.REDIS_URL;
  delete process.env.OLLAMA_URL;
  // OAuth tests set these on themselves — but make sure they aren't inherited from .env
  if (!process.env._KEEP_OAUTH_ENV) {
    // tests that need them set them explicitly
  }
});

beforeAll(() => {
  if (PREEXISTING_PG) {
    // Postgres is managed externally (CI service, local docker, etc). We assume
    // `prisma migrate deploy` has already been run against it. Don't touch it.
    return;
  }
  // Fresh SQLite DB
  try { fs.unlinkSync(TEST_DB); } catch {}
  try { fs.unlinkSync(TEST_DB + "-journal"); } catch {}
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    stdio: "ignore",
    env: { ...process.env, DATABASE_URL: `file:${TEST_DB}` },
  });
});

afterAll(() => {
  if (PREEXISTING_PG) return;
  try { fs.unlinkSync(TEST_DB); } catch {}
  try { fs.unlinkSync(TEST_DB + "-journal"); } catch {}
});
