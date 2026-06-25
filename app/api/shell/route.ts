import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { runShell } from "@/lib/shell";
import { withApi } from "@/lib/errors";
import { shellExecSchema } from "@/lib/validation";
import { rateLimitFromRequest } from "@/lib/rate-limit";
import { verifyCsrf } from "@/lib/csrf";

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const u = await requireUser();
  const runs = await db.shellRun.findMany({
    where: { userId: u.id },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  return NextResponse.json({ runs });
});

export const POST = withApi(async (req: Request) => {
  verifyCsrf(req);
  rateLimitFromRequest(req, "shell", { max: 30, windowMs: 60_000 });
  const u = await requireUser();
  const { command, target } = shellExecSchema.parse(await req.json());
  const result = await runShell(target, command);
  const run = await db.shellRun.create({
    data: {
      userId: u.id,
      command,
      exitCode: result.exitCode,
      stdout: result.stdout,
      stderr: result.stderr,
      durationMs: result.durationMs,
      source: target,
    },
  });
  return NextResponse.json({ run });
});

export const DELETE = withApi(async (req: Request) => {
  verifyCsrf(req);
  const u = await requireUser();
  await db.shellRun.deleteMany({ where: { userId: u.id } });
  return NextResponse.json({ ok: true });
});
