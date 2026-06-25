#!/usr/bin/env node
// Selects which Prisma schema + migration set to use based on DATABASE_URL.
//
//   sqlite (file:…) or unset → prisma/schema.sqlite.prisma   + prisma/migrations-sqlite/
//   postgres / postgresql    → prisma/schema.postgres.prisma + prisma/migrations-postgres/
//
// Idempotent: writes prisma/schema.prisma + (re)links prisma/migrations only when needed.
import { readFileSync, writeFileSync, existsSync, rmSync, cpSync, mkdirSync, readdirSync } from "node:fs";
import { resolve, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = resolve(__dirname, "..");
const url = process.env.DATABASE_URL || "";

function provider(u) {
  if (/^postgres(ql)?:\/\//i.test(u)) return "postgres";
  return "sqlite";
}

const target = provider(url);
const schemaSrc = resolve(root, `prisma/schema.${target}.prisma`);
const schemaDst = resolve(root, "prisma/schema.prisma");
const migSrcDir = resolve(root, `prisma/migrations-${target}`);
const migDstDir = resolve(root, "prisma/migrations");

if (!existsSync(schemaSrc)) {
  console.error(`[select-prisma-schema] missing source schema: ${schemaSrc}`);
  process.exit(1);
}

// 1) schema
const newSchema = readFileSync(schemaSrc, "utf8");
const curSchema = existsSync(schemaDst) ? readFileSync(schemaDst, "utf8") : "";
let changed = false;
if (curSchema !== newSchema) {
  writeFileSync(schemaDst, newSchema);
  changed = true;
}

// 2) migrations
if (existsSync(migSrcDir)) {
  // detect if dst already matches src (compare top-level entry names + lock file content)
  const srcEntries = readdirSync(migSrcDir).sort().join("|");
  const dstEntries = existsSync(migDstDir) ? readdirSync(migDstDir).sort().join("|") : "";
  const srcLock = existsSync(join(migSrcDir, "migration_lock.toml"))
    ? readFileSync(join(migSrcDir, "migration_lock.toml"), "utf8") : "";
  const dstLock = existsSync(join(migDstDir, "migration_lock.toml"))
    ? readFileSync(join(migDstDir, "migration_lock.toml"), "utf8") : "";
  if (srcEntries !== dstEntries || srcLock !== dstLock) {
    if (existsSync(migDstDir)) rmSync(migDstDir, { recursive: true, force: true });
    mkdirSync(migDstDir, { recursive: true });
    cpSync(migSrcDir, migDstDir, { recursive: true });
    changed = true;
  }
}

// If we switched providers, the generated Prisma client in node_modules/@prisma/client
// is now stale (wrong datasource). Regenerate it so subsequent prisma/test runs use
// the correct binding. We skip this when nothing changed to avoid the ~2-5s cost.
if (changed) {
  try {
    const localPrisma = resolve(root, "node_modules/.bin/prisma");
    if (existsSync(localPrisma)) {
      execSync(`"${localPrisma}" generate`, { cwd: root, stdio: "inherit" });
    }
  } catch (e) {
    console.warn(`[select-prisma-schema] prisma generate after switch failed: ${e.message}`);
  }
}

console.log(`[select-prisma-schema] ${target}${changed ? " (switched + regenerated)" : " (already active)"}`);
