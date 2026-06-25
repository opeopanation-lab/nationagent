import { NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { db } from "@/lib/db";
import { signSession, setSessionCookie } from "@/lib/auth";
import { withApi, HttpError } from "@/lib/errors";
import { rateLimitFromRequest } from "@/lib/rate-limit";
import { registerSchema } from "@/lib/validation";
import { env } from "@/lib/env";
import { logger } from "@/lib/logger";
import { issueToken } from "@/lib/auth-tokens";
import { send, tokenEmail, isMailerConfigured } from "@/lib/mailer";

export const POST = withApi(async (req: Request) => {
  rateLimitFromRequest(req, "auth", { max: env.AUTH_RATE_LIMIT_MAX });
  const body = await req.json();
  const { name, email, password } = registerSchema.parse(body);

  const exists = await db.user.findUnique({ where: { email } });
  if (exists) throw new HttpError(409, "Email already registered", "EMAIL_TAKEN");

  const passwordHash = await bcrypt.hash(password, 12);
  const user = await db.user.create({ data: { name, email, passwordHash } });

  // Fire-and-forget verify email — don't block registration if SMTP is slow/down
  (async () => {
    try {
      const raw = await issueToken(user.id, "verify_email");
      const origin = env.PUBLIC_URL || new URL(req.url).origin;
      const url = `${origin.replace(/\/$/, "")}/verify-email?token=${encodeURIComponent(raw)}`;
      const mail = tokenEmail({ kind: "verify", url, expiresIn: "24 hours" });
      await send({ to: user.email, ...mail });
    } catch (e: any) {
      logger.warn({ err: e?.message, userId: user.id }, "Failed to send verify email on register");
    }
  })().catch(() => {});

  const token = await signSession(user.id);
  await setSessionCookie(token);
  logger.info({ userId: user.id, smtp: isMailerConfigured() }, "User registered");
  return NextResponse.json({ ok: true });
});
