import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { withApi } from "@/lib/errors";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export const GET = withApi(async () => {
  const count = await db.user.count();
  return NextResponse.json({ any: count > 0 }, { headers: { "Cache-Control": "no-store" } });
});
