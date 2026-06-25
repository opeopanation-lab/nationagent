// Restore the live DB from a backup. The caller must POST a confirmation.
// CRITICAL: this overwrites the live database. A safety snapshot of the current
// state is taken first and returned so the operator can roll back.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withApi, HttpError } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { restoreBackup } from "@/lib/backup";
import { logger } from "@/lib/logger";

export const POST = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const body = await req.json().catch(() => ({}));
  if (body?.confirm !== "RESTORE") {
    throw new HttpError(400, "Restore requires confirm: 'RESTORE' in the request body.", "NEED_CONFIRM");
  }
  logger.warn({ userId: u.id, backupId: params.id }, "Restore initiated");
  const result = await restoreBackup(params.id);
  return NextResponse.json({
    ok: true,
    restored: result.restored,
    safetyBackup: result.safetyBackup,
    note: "The database has been overwritten. Restart the server to drop any stale connections.",
  });
});
