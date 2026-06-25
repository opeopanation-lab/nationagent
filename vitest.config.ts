import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

export default defineConfig({
  plugins: [react()],
  test: {
    environment: "node",
    // Per-file environment via the @vitest-environment pragma at the top of .tsx tests
    environmentMatchGlobs: [
      ["tests/**/*.test.tsx", "jsdom"],
    ],
    setupFiles: ["./tests/setup.ts"],
    include: ["tests/**/*.test.ts", "tests/**/*.test.tsx"],
    globals: false,
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
    coverage: {
      provider: "v8",
      reporter: ["text", "html", "lcov"],
      include: ["lib/**/*.ts"],
      exclude: ["lib/db.ts", "lib/logger.ts", "lib/env.ts", "lib/client.ts"],
      thresholds: {
        lines: 45,
        functions: 40,
        statements: 45,
        branches: 30,
      },
    },
    testTimeout: 15_000,
    hookTimeout: 30_000,
    env: {
      NODE_ENV: "test",
      REDIS_URL: "",
      RUN_WORKER_IN_WEB: "false",
      ENABLE_SCHEDULER: "false",
      SENTRY_DSN: "",
      GITHUB_OAUTH_CLIENT_ID: "",
      GITHUB_OAUTH_CLIENT_SECRET: "",
      SLACK_OAUTH_CLIENT_ID: "",
      SLACK_OAUTH_CLIENT_SECRET: "",
      GOOGLE_OAUTH_CLIENT_ID: "",
      GOOGLE_OAUTH_CLIENT_SECRET: "",
    },
  },
  resolve: {
    alias: { "@": path.resolve(__dirname, ".") },
  },
});
