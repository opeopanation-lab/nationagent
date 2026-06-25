// Real backup engine for SQLite.
// Uses SQLite's online backup API (`VACUUM INTO`) which works while the database
// is being written to and produces a consistent snapshot in one statement.
//
// For non-SQLite providers (Postgres) this module surfaces a clear error — the
// caller should use `pg_dump` instead.
import fs from "fs/promises";
import path from "path";
import crypto from "crypto";
import { db } from "./db";
import { env } from "./env";
import { logger } from "./logger";

export interface BackupRecord {
  id: string;
  file: string;
  bytes: number;
  sha256: string;
  createdAt: Date;
  kind: "daily" | "weekly" | "manual";
}

// Filename format: nationagent-<ISO_DATE>T<HMS>-<ms3>-<kind>.sqlite
// The 3-digit millisecond suffix makes backups uniquely named even when taken in rapid succession.
const FILE_RE = /^nationagent-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})-(\d{3})-(daily|weekly|manual)\.sqlite$/;

/** Resolve the directory where backups live. */
export function backupDir(): string {
  if (env.BACKUP_DIR) return path.resolve(env.BACKUP_DIR);
  return path.resolve(process.cwd(), "backups");
}

/** Resolve the absolute path to the live SQLite database. */
export function sqliteDbPath(): string | null {
  const url = env.DATABASE_URL || "";
  // Prisma SQLite URL: file:./relative or file:/absolute
  const m = url.match(/^file:(.+)$/);
  if (!m) return null;
  let p = m[1];
  // Prisma resolves relative paths against the schema file's directory (prisma/).
  // We mirror that so backup/restore line up with the actual on-disk file.
  if (p.startsWith("/")) return p;
  return path.resolve(process.cwd(), "prisma", p);
}

export function isSqlite(): boolean {
  return (env.DATABASE_URL || "").startsWith("file:");
}

async function ensureDir(p: string) {
  await fs.mkdir(p, { recursive: true });
}

async function sha256(file: string): Promise<string> {
  const h = crypto.createHash("sha256");
  const data = await fs.readFile(file);
  h.update(data);
  return h.digest("hex");
}

function timestamp(d = new Date()): { date: string; ms: string } {
  const iso = d.toISOString();             // 2026-06-24T03:17:00.123Z
  // Keep the T separator but replace : (illegal in many filesystems) with -
  return {
    date: iso.slice(0, 19).replace(/:/g, "-"),
    ms: iso.slice(20, 23),                 // "123"
  };
}

/** Snapshot the live DB to a new file in BACKUP_DIR. Returns the backup record. */
export async function createBackup(kind: "daily" | "weekly" | "manual" = "manual"): Promise<BackupRecord> {
  if (!isSqlite()) {
    throw new Error(
      "createBackup only supports SQLite. For PostgreSQL use pg_dump in your container or a managed snapshot."
    );
  }
  const dir = backupDir();
  await ensureDir(dir);

  const ts = timestamp();
  const filename = `nationagent-${ts.date}-${ts.ms}-${kind}.sqlite`;
  const dest = path.join(dir, filename);

  // VACUUM INTO is the official SQLite online backup mechanism; it writes a
  // fully consistent snapshot to a new file while other writes proceed.
  // We need to pass the literal path; quote single quotes by doubling them.
  const escaped = dest.replace(/'/g, "''");
  await db.$executeRawUnsafe(`VACUUM INTO '${escaped}'`);

  const stat = await fs.stat(dest);
  const hash = await sha256(dest);
  // Persist a small JSON sidecar so we can inspect history without touching the .sqlite
  const meta = { kind, createdAt: new Date().toISOString(), bytes: stat.size, sha256: hash };
  await fs.writeFile(dest + ".json", JSON.stringify(meta, null, 2));

  logger.info({ file: filename, bytes: stat.size, kind }, "Backup created");
  return {
    id: filename,
    file: dest,
    bytes: stat.size,
    sha256: hash,
    createdAt: new Date(),
    kind,
  };
}

/** List existing backups, newest first. */
export async function listBackups(): Promise<BackupRecord[]> {
  const dir = backupDir();
  let entries: string[];
  try { entries = await fs.readdir(dir); } catch { return []; }

  const records: BackupRecord[] = [];
  for (const name of entries) {
    const m = name.match(FILE_RE);
    if (!m) continue;
    const file = path.join(dir, name);
    let stat;
    try { stat = await fs.stat(file); } catch { continue; }
    let sha = "";
    try {
      const sidecar = JSON.parse(await fs.readFile(file + ".json", "utf8"));
      sha = sidecar.sha256 || "";
    } catch {
      try { sha = await sha256(file); } catch {}
    }
    // Reconstruct an ISO timestamp from the filename pieces
    const datePart = m[1].slice(0, 10);                                   // 2026-06-24
    const timePart = m[1].slice(11).replace(/-/g, ":");                   // 03:17:00
    const iso = `${datePart}T${timePart}.${m[2]}Z`;
    records.push({
      id: name,
      file,
      bytes: stat.size,
      sha256: sha,
      createdAt: new Date(iso),
      kind: m[3] as BackupRecord["kind"],
    });
  }
  records.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  return records;
}

/**
 * Apply retention policy: keep the last N daily and last M weekly backups,
 * always keep ALL manual backups. Returns the list of files that were deleted.
 */
export async function pruneBackups(opts?: { keepDaily?: number; keepWeekly?: number }): Promise<string[]> {
  const keepDaily = opts?.keepDaily ?? env.BACKUP_DAILY_KEEP;
  const keepWeekly = opts?.keepWeekly ?? env.BACKUP_WEEKLY_KEEP;
  const all = await listBackups();
  const daily = all.filter((b) => b.kind === "daily");
  const weekly = all.filter((b) => b.kind === "weekly");

  const toDelete = [
    ...daily.slice(keepDaily),
    ...weekly.slice(keepWeekly),
    // manual backups never auto-deleted
  ];
  const deleted: string[] = [];
  for (const b of toDelete) {
    try {
      await fs.unlink(b.file);
      await fs.unlink(b.file + ".json").catch(() => {});
      deleted.push(b.id);
    } catch (e: any) {
      logger.warn({ file: b.id, err: e?.message }, "Failed to prune backup");
    }
  }
  if (deleted.length) logger.info({ count: deleted.length, files: deleted }, "Pruned backups");
  return deleted;
}

/**
 * Restore the live DB from a backup file. CRITICAL: this stops the DB,
 * overwrites the file, and forces the caller to re-instantiate Prisma.
 *
 * For safety we:
 *  - verify the backup is a valid SQLite file (magic header check)
 *  - create a pre-restore safety backup of the current DB
 *  - return the path of the safety backup so it can be inspected/rolled back
 */
export async function restoreBackup(backupId: string): Promise<{ restored: string; safetyBackup: string }> {
  if (!isSqlite()) {
    throw new Error("restoreBackup only supports SQLite. For PostgreSQL use pg_restore.");
  }
  if (!/^[A-Za-z0-9._-]+$/.test(backupId)) throw new Error("Invalid backup id");
  const dir = backupDir();
  const src = path.join(dir, backupId);
  const stat = await fs.stat(src).catch(() => null);
  if (!stat) throw new Error("Backup not found");

  // SQLite files start with "SQLite format 3\0"
  const fd = await fs.open(src, "r");
  const head = Buffer.alloc(16);
  try { await fd.read(head, 0, 16, 0); } finally { await fd.close(); }
  if (head.toString("utf8", 0, 15) !== "SQLite format 3") {
    throw new Error("File is not a valid SQLite database");
  }

  // 1) Take a "before-restore" safety snapshot using the live DB
  const safety = await createBackup("manual");

  // 2) Close Prisma's connection so we can overwrite the file
  await db.$disconnect();

  // 3) Overwrite the live DB file
  const live = sqliteDbPath()!;
  await fs.copyFile(src, live);
  // Also remove any -journal/-wal sibling files that would conflict
  await fs.unlink(live + "-journal").catch(() => {});
  await fs.unlink(live + "-wal").catch(() => {});
  await fs.unlink(live + "-shm").catch(() => {});

  // 4) Prisma re-connects lazily on the next query
  logger.warn({ from: backupId, safety: safety.id }, "Database restored — server should be restarted to drop any stale connections");

  return { restored: live, safetyBackup: safety.id };
}

export async function deleteBackup(backupId: string): Promise<boolean> {
  if (!/^[A-Za-z0-9._-]+$/.test(backupId)) throw new Error("Invalid backup id");
  const file = path.join(backupDir(), backupId);
  try {
    await fs.unlink(file);
    await fs.unlink(file + ".json").catch(() => {});
    return true;
  } catch (e: any) {
    if (e?.code === "ENOENT") return false;
    throw e;
  }
}

/** Stream the raw backup bytes — used by the download endpoint. */
export async function readBackupBytes(backupId: string): Promise<Buffer> {
  if (!/^[A-Za-z0-9._-]+$/.test(backupId)) throw new Error("Invalid backup id");
  return await fs.readFile(path.join(backupDir(), backupId));
}

/** True if the timestamp matches a "weekly" cadence (Sunday + first daily of the week). */
export function shouldBeWeekly(d = new Date()): boolean {
  return d.getDay() === 0;
}
