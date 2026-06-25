import { NextResponse } from "next/server";
import cron from "node-cron";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { withApi, NotFoundError, ValidationError } from "@/lib/errors";
import { automationUpdateSchema } from "@/lib/validation";
import { verifyCsrf } from "@/lib/csrf";

export const PATCH = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const body = automationUpdateSchema.parse(await req.json());
  if (body.trigger) {
    const { isWebhookTrigger } = await import("@/lib/webhooks");
    if (!isWebhookTrigger(body.trigger) && !cron.validate(body.trigger)) {
      throw new ValidationError(`Invalid trigger: "${body.trigger}" — must be a cron expression OR "webhook:<endpointId>"`);
    }
  }
  if (body.payload) {
    try { JSON.parse(body.payload); } catch { throw new ValidationError("Payload must be valid JSON"); }
  }
  const data: any = {};
  for (const k of ["name", "description", "trigger", "action", "enabled", "payload", "maxAttempts"] as const) {
    if (k in body && body[k] !== undefined) data[k] = body[k];
  }
  const r = await db.automation.updateMany({ where: { id: params.id, userId: u.id }, data });
  if (!r.count) throw new NotFoundError();
  return NextResponse.json({ ok: true });
});

export const DELETE = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const r = await db.automation.deleteMany({ where: { id: params.id, userId: u.id } });
  if (!r.count) throw new NotFoundError();
  return NextResponse.json({ ok: true });
});
