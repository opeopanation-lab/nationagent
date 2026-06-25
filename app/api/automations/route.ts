import { NextResponse } from "next/server";
import cron from "node-cron";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { withApi, ValidationError } from "@/lib/errors";
import { automationCreateSchema } from "@/lib/validation";
import { verifyCsrf } from "@/lib/csrf";

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const u = await requireUser();
  const automations = await db.automation.findMany({
    where: { userId: u.id },
    orderBy: { createdAt: "desc" },
  });
  return NextResponse.json({ automations });
});

export const POST = withApi(async (req: Request) => {
  verifyCsrf(req);
  const u = await requireUser();
  const data = automationCreateSchema.parse(await req.json());

  const { isWebhookTrigger } = await import("@/lib/webhooks");
  if (!isWebhookTrigger(data.trigger) && !cron.validate(data.trigger)) {
    throw new ValidationError(`Invalid trigger: "${data.trigger}" — must be a cron expression OR "webhook:<endpointId>"`);
  }
  // Validate payload is JSON
  try { JSON.parse(data.payload); } catch { throw new ValidationError("Payload must be valid JSON"); }

  const automation = await db.automation.create({
    data: {
      userId: u.id,
      name: data.name,
      description: data.description || null,
      trigger: data.trigger,
      action: data.action,
      payload: data.payload,
      enabled: data.enabled,
      maxAttempts: data.maxAttempts,
    },
  });
  return NextResponse.json({ automation });
});
