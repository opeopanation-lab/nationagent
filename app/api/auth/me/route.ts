import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { withApi } from "@/lib/errors";

export const dynamic = "force-dynamic";
export const GET = withApi(async () => {
  const u = await getCurrentUser();
  if (!u) return NextResponse.json({ user: null });
  return NextResponse.json({
    user: {
      id: u.id,
      email: u.email,
      name: u.name,
      emailVerifiedAt: u.emailVerifiedAt?.toISOString() ?? null,
    },
  });
});
