// Consume a reset token + set a new password. Signs the user in afterward.
import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { withApi, HttpError } from "@/lib/errors";
import { consumeToken } from "@/lib/auth-tokens";
import { db } from "@/lib/db";
import { passwordSchema } from "@/lib/validation";
import { signSession, setSessionCookie } from "@/lib/auth";
import { rateLimitFromRequest } from "@/lib/rate-limit";
import { z } from "zod";

const schema = z.object({ token: z.string().min(8).max(500), password: passwordSchema });

export const POST = withApi(async (req: Request) => {
  rateLimitFromRequest(req, "reset-confirm", { max: 10, windowMs: 60_000 });
  const { token, password } = schema.parse(await req.json());
  const userId = await consumeToken(token, "reset_password");
  if (!userId) throw new HttpError(400, "Invalid or expired reset link.", "INVALID_TOKEN");
  const passwordHash = await bcrypt.hash(password, 12);
  // Also: invalidate any pending verify tokens so they can't be reused after password change
  await db.$transaction([
    db.user.update({ where: { id: userId }, data: { passwordHash } }),
    db.authToken.deleteMany({ where: { userId, usedAt: null } }),
  ]);
  // Sign the user in immediately
  const sessionToken = await signSession(userId);
  await setSessionCookie(sessionToken);
  return NextResponse.json({ ok: true });
});
