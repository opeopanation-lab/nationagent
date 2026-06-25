// List + create backups. Any authenticated user can take a manual backup
// (single-tenant app — the user IS the operator). For multi-tenant deployments,
// add an admin flag check here.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withApi, HttpError } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { createBackup, listBackups, isSqlite, backupDir } from "@/lib/backup";

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  await requireUser();
  const supported = isSqlite();
  const backups = supported ? await listBackups() : [];
  return NextResponse.json({
    supported,
    dir: supported ? backupDir() : null,
    backups: backups.map((b) => ({
      id: b.id, bytes: b.bytes, sha256: b.sha256,
      createdAt: b.createdAt.toISOString(), kind: b.kind,
    })),
  });
});

export const POST = withApi(async (req: Request) => {
  verifyCsrf(req);
  await requireUser();
  if (!isSqlite()) {
    throw new HttpError(501, "Live backup is supported on SQLite. For PostgreSQL use pg_dump.", "UNSUPPORTED");
  }
  const b = await createBackup("manual");
  return NextResponse.json({
    backup: { id: b.id, bytes: b.bytes, sha256: b.sha256, createdAt: b.createdAt.toISOString(), kind: b.kind },
  });
});
