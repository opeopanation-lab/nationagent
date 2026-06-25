// Per-backup operations: download, delete.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withApi, NotFoundError } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { deleteBackup, readBackupBytes } from "@/lib/backup";

export const GET = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  await requireUser();
  let bytes: Buffer;
  try { bytes = await readBackupBytes(params.id); }
  catch (e: any) {
    if (e?.code === "ENOENT") throw new NotFoundError();
    throw e;
  }
  // Use Uint8Array to satisfy BodyInit typing
  return new NextResponse(new Uint8Array(bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Disposition": `attachment; filename="${params.id}"`,
      "Content-Length": String(bytes.byteLength),
      "Cache-Control": "no-store",
    },
  });
});

export const DELETE = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  await requireUser();
  const ok = await deleteBackup(params.id);
  if (!ok) throw new NotFoundError();
  return NextResponse.json({ ok: true });
});
