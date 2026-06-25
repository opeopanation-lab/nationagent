// Consume a verify-email token; mark the user as verified.
// Public endpoint (no session needed — the token IS the proof of email control).
import { NextResponse } from "next/server";
import { withApi, HttpError } from "@/lib/errors";
import { consumeToken } from "@/lib/auth-tokens";
import { db } from "@/lib/db";
import { rateLimitFromRequest } from "@/lib/rate-limit";
import { z } from "zod";

const schema = z.object({ token: z.string().min(8).max(500) });

export const POST = withApi(async (req: Request) => {
  rateLimitFromRequest(req, "verify-confirm", { max: 20, windowMs: 60_000 });
  const { token } = schema.parse(await req.json());
  const userId = await consumeToken(token, "verify_email");
  if (!userId) throw new HttpError(400, "Invalid or expired verification link.", "INVALID_TOKEN");
  await db.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
  return NextResponse.json({ ok: true });
});
