// Request a password-reset email. Public endpoint.
// Always returns 200 regardless of whether the email exists — never leak account presence.
import { NextResponse } from "next/server";
import { withApi } from "@/lib/errors";
import { db } from "@/lib/db";
import { issueToken } from "@/lib/auth-tokens";
import { send, tokenEmail, isMailerConfigured } from "@/lib/mailer";
import { emailSchema } from "@/lib/validation";
import { rateLimitFromRequest } from "@/lib/rate-limit";
import { env } from "@/lib/env";
import { z } from "zod";

const schema = z.object({ email: emailSchema });

export const POST = withApi(async (req: Request) => {
  rateLimitFromRequest(req, "reset-start", { max: 5, windowMs: 60_000 });
  const { email } = schema.parse(await req.json());
  const user = await db.user.findUnique({ where: { email } });
  if (user) {
    const raw = await issueToken(user.id, "reset_password");
    const origin = env.PUBLIC_URL || new URL(req.url).origin;
    const url = `${origin.replace(/\/$/, "")}/reset-password?token=${encodeURIComponent(raw)}`;
    const mail = tokenEmail({ kind: "reset", url, expiresIn: "1 hour" });
    await send({ to: email, ...mail });
  }
  // Same response whether or not the user exists — prevents email enumeration
  return NextResponse.json({ ok: true, smtp: isMailerConfigured() });
});
