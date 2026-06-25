import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { withApi } from "@/lib/errors";

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const u = await requireUser();
  const items = await db.invocation.findMany({
    where: { userId: u.id },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
  return NextResponse.json({ items });
});
