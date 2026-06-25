import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { signSession, setSessionCookie } from "@/lib/auth";
import { withApi } from "@/lib/errors";
import { rateLimitFromRequest } from "@/lib/rate-limit";
import { loginSchema } from "@/lib/validation";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";

export const POST = withApi(async (req: Request) => {
  rateLimitFromRequest(req, "auth", { max: env.AUTH_RATE_LIMIT_MAX });
  const body = await req.json();
  const { email, password } = loginSchema.parse(body);

  const user = await db.user.findUnique({ where: { email } });
  // Constant-time-ish: always do the bcrypt compare even if user missing
  const hash = user?.passwordHash || "$2a$10$invalidinvalidinvalidinvalidinvalidinvalidinvalidinva";
  const ok = await bcrypt.compare(password, hash);
  if (!user || !ok) {
    logger.warn({ email }, "Login failed");
    return NextResponse.json({ error: "Invalid credentials" }, { status: 401 });
  }
  if (env.EMAIL_VERIFICATION_REQUIRED && !user.emailVerifiedAt) {
    logger.warn({ userId: user.id }, "Login blocked — email not verified");
    return NextResponse.json(
      { error: "Please verify your email first. Check your inbox or request a new verification link.", code: "EMAIL_NOT_VERIFIED" },
      { status: 403 }
    );
  }
  const token = await signSession(user.id);
  await setSessionCookie(token);
  logger.info({ userId: user.id }, "Login success");
  return NextResponse.json({ ok: true });
});
