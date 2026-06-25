import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { withApi } from "@/lib/errors";
import { taskCreateSchema } from "@/lib/validation";
import { verifyCsrf } from "@/lib/csrf";

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const u = await requireUser();
  const tasks = await db.task.findMany({
    where: { userId: u.id },
    orderBy: [{ status: "asc" }, { createdAt: "desc" }],
  });
  return NextResponse.json({ tasks });
});

export const POST = withApi(async (req: Request) => {
  verifyCsrf(req);
  const u = await requireUser();
  const data = taskCreateSchema.parse(await req.json());
  const task = await db.task.create({
    data: {
      userId: u.id,
      title: data.title,
      description: data.description || null,
      status: data.status,
      priority: data.priority,
      tags: data.tags,
      dueAt: data.dueAt ? new Date(data.dueAt) : null,
    },
  });
  return NextResponse.json({ task });
});
