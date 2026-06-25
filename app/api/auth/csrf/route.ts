import { NextResponse } from "next/server";
import { getOrCreateCsrfToken } from "@/lib/csrf";
import { withApi } from "@/lib/errors";

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const token = getOrCreateCsrfToken();
  return NextResponse.json({ token }, { headers: { "Cache-Control": "no-store" } });
});
