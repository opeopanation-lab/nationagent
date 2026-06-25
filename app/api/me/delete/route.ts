// Permanently delete the authenticated user and everything that cascades from them.
// Requires double confirmation: body must contain { confirm: "DELETE", email: <ownEmail> }.
import { NextResponse } from "next/server";
import { requireUser, clearSession } from "@/lib/auth";
import { withApi, HttpError } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { deleteUser } from "@/lib/user-export";
import { logger } from "@/lib/logger";

export const POST = withApi(async (req: Request) => {
  verifyCsrf(req);
  const u = await requireUser();
  const body = await req.json().catch(() => ({}));
  if (body?.confirm !== "DELETE") {
    throw new HttpError(400, "Account delete requires confirm: 'DELETE' in the request body.", "NEED_CONFIRM");
  }
  if (String(body?.email || "").toLowerCase() !== u.email.toLowerCase()) {
    throw new HttpError(400, "Email confirmation does not match the signed-in account.", "EMAIL_MISMATCH");
  }
  await deleteUser(u.id);
  await clearSession();
  logger.warn({ userId: u.id, email: u.email }, "User account deleted by self-service");
  return NextResponse.json({ ok: true });
});
