import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "fs/promises";
import path from "path";
import os from "os";
import { db } from "@/lib/db";

// Point BACKUP_DIR at a fresh temp dir before importing the backup module
const TMP = fs.mkdtemp(path.join(os.tmpdir(), "na-backups-")).then((p) => {
  process.env.BACKUP_DIR = p;
  return p;
});

let bkpDir = "";
beforeAll(async () => { bkpDir = await TMP; });
afterAll(async () => {
  try { await fs.rm(bkpDir, { recursive: true, force: true }); } catch {}
});

async function makeUser(prefix: string) {
  return await db.user.create({
    data: { email: `${prefix}-${Date.now()}-${Math.random()}@x.com`, name: "B", passwordHash: "x" },
  });
}

// The backup engine targets SQLite (uses VACUUM INTO). On Postgres deployments
// operators use pg_dump, which this codebase doesn't wrap. Skip the suite when
// running against Postgres so the rest of the integration tests still exercise.
const isPg = /^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL || "");

describe.skipIf(isPg)("backup engine", () => {
  it("isSqlite returns true under the test config", async () => {
    const { isSqlite } = await import("@/lib/backup");
    expect(isSqlite()).toBe(true);
  });

  it("createBackup writes a real SQLite file with a sidecar", async () => {
    const { createBackup } = await import("@/lib/backup");
    const u = await makeUser("create");
    const b = await createBackup("manual");
    expect(b.id).toMatch(/^nationagent-.*-manual\.sqlite$/);
    expect(b.bytes).toBeGreaterThan(100);
    expect(b.sha256).toMatch(/^[a-f0-9]{64}$/);

    // Verify the file actually starts with SQLite magic
    const fd = await fs.open(b.file, "r");
    const buf = Buffer.alloc(16);
    await fd.read(buf, 0, 16, 0);
    await fd.close();
    expect(buf.toString("utf8", 0, 15)).toBe("SQLite format 3");

    // Sidecar exists
    const sidecar = JSON.parse(await fs.readFile(b.file + ".json", "utf8"));
    expect(sidecar.sha256).toBe(b.sha256);
    expect(sidecar.bytes).toBe(b.bytes);
  });

  it("listBackups returns newest first and respects naming pattern", async () => {
    const { createBackup, listBackups } = await import("@/lib/backup");
    await createBackup("daily");
    await new Promise((r) => setTimeout(r, 1100)); // ensure distinct second-level timestamps
    await createBackup("weekly");
    // Drop in a random file that should NOT match
    await fs.writeFile(path.join(bkpDir, "not-a-backup.txt"), "noise");

    const all = await listBackups();
    expect(all.length).toBeGreaterThanOrEqual(2);
    expect(all[0].createdAt.getTime()).toBeGreaterThanOrEqual(all[1].createdAt.getTime());
    expect(all.find((b) => b.id === "not-a-backup.txt")).toBeUndefined();
  });

  it("pruneBackups keeps the configured number of dailies and never deletes manual", async () => {
    const { createBackup, pruneBackups, listBackups } = await import("@/lib/backup");
    // Make several distinct dailies + one manual
    for (let i = 0; i < 5; i++) {
      await createBackup("daily");
      await new Promise((r) => setTimeout(r, 1100));
    }
    const manual = await createBackup("manual");
    const pruned = await pruneBackups({ keepDaily: 2, keepWeekly: 0 });
    expect(pruned.length).toBeGreaterThanOrEqual(3);
    const after = await listBackups();
    const dailies = after.filter((b) => b.kind === "daily");
    expect(dailies.length).toBeLessThanOrEqual(2);
    // Manual still present
    expect(after.find((b) => b.id === manual.id)).toBeDefined();
  });

  it("restoreBackup validates SQLite header and creates a safety snapshot", async () => {
    const { createBackup, restoreBackup, listBackups } = await import("@/lib/backup");

    // Snapshot 1 — user is present
    const presentBeforeBackup = await makeUser("present");
    const before = await createBackup("manual");

    // Add a marker AFTER the backup; restoring should drop it
    const afterMarker = await makeUser("after-backup");

    const r = await restoreBackup(before.id);
    expect(r.restored).toMatch(/\.db$/);
    expect(r.safetyBackup).toMatch(/-manual\.sqlite$/);

    // Safety backup must exist
    const all = await listBackups();
    expect(all.find((b) => b.id === r.safetyBackup)).toBeDefined();

    // Row created BEFORE the backup must survive the restore
    const survived = await db.user.findUnique({ where: { id: presentBeforeBackup.id } });
    expect(survived).not.toBeNull();
    // Row created AFTER the backup must be gone
    const gone = await db.user.findUnique({ where: { id: afterMarker.id } });
    expect(gone).toBeNull();
  });

  it("restoreBackup rejects a non-SQLite file", async () => {
    const { restoreBackup } = await import("@/lib/backup");
    const bogus = path.join(bkpDir, "nationagent-2099-01-01T00-00-00-manual.sqlite");
    await fs.writeFile(bogus, "this is not sqlite data");
    await expect(restoreBackup(path.basename(bogus))).rejects.toThrow(/not a valid SQLite/);
  });

  it("restoreBackup rejects path-traversal ids", async () => {
    const { restoreBackup, deleteBackup } = await import("@/lib/backup");
    await expect(restoreBackup("../../../etc/passwd")).rejects.toThrow(/Invalid backup id/);
    await expect(deleteBackup("../../../etc/passwd")).rejects.toThrow(/Invalid backup id/);
  });

  it("deleteBackup removes both the file and the sidecar", async () => {
    const { createBackup, deleteBackup } = await import("@/lib/backup");
    const b = await createBackup("manual");
    expect(await deleteBackup(b.id)).toBe(true);
    await expect(fs.access(b.file)).rejects.toBeTruthy();
    await expect(fs.access(b.file + ".json")).rejects.toBeTruthy();
    expect(await deleteBackup(b.id)).toBe(false); // already gone
  });

  it("shouldBeWeekly returns true on Sundays", async () => {
    const { shouldBeWeekly } = await import("@/lib/backup");
    const sun = new Date("2026-01-04T12:00:00Z"); // a Sunday
    const mon = new Date("2026-01-05T12:00:00Z"); // a Monday
    expect(shouldBeWeekly(sun)).toBe(true);
    expect(shouldBeWeekly(mon)).toBe(false);
  });
});
