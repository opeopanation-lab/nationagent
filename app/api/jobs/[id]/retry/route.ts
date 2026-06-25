// Retry a failed JobRun by re-enqueueing the originating automation.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { withApi, NotFoundError, HttpError } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { enqueueAutomation } from "@/lib/queue";

export const POST = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const run = await db.jobRun.findFirst({ where: { id: params.id, userId: u.id } });
  if (!run) throw new NotFoundError();
  if (!run.automationId) {
    throw new HttpError(400, "This JobRun has no associated automation to retry", "NO_AUTOMATION");
  }
  const a = await db.automation.findUnique({ where: { id: run.automationId } });
  if (!a) throw new NotFoundError("Automation no longer exists");
  const res = await enqueueAutomation(a, { source: "manual" });
  return NextResponse.json({ ok: true, ...res });
});
