import { NextResponse } from "next/server";
import { clearSession } from "@/lib/auth";
import { withApi } from "@/lib/errors";

export const POST = withApi(async () => {
  await clearSession();
  return NextResponse.json({ ok: true });
});
