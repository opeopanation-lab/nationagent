import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { withApi } from "@/lib/errors";
import { chatCreateSchema } from "@/lib/validation";
import { verifyCsrf } from "@/lib/csrf";

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const u = await requireUser();
  const chats = await db.chat.findMany({
    where: { userId: u.id },
    orderBy: { updatedAt: "desc" },
    include: { _count: { select: { messages: true } } },
  });
  return NextResponse.json({ chats });
});

export const POST = withApi(async (req: Request) => {
  verifyCsrf(req);
  const u = await requireUser();
  const body = chatCreateSchema.parse(await req.json());
  const chat = await db.chat.create({
    data: {
      userId: u.id,
      title: body.title || "New chat",
      model: body.model || "openrouter/anthropic/claude-3.5-sonnet",
      messages: {
        create: [{ role: "system", content: "You are NationAgent, a concise, helpful personal operator." }],
      },
    },
  });
  return NextResponse.json({ chat });
});
