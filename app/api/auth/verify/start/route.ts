// Issue a fresh verify-email token for the currently signed-in user + send email.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withApi, HttpError } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { issueToken } from "@/lib/auth-tokens";
import { send, tokenEmail, isMailerConfigured } from "@/lib/mailer";
import { rateLimitFromRequest } from "@/lib/rate-limit";
import { env } from "@/lib/env";

export const POST = withApi(async (req: Request) => {
  verifyCsrf(req);
  rateLimitFromRequest(req, "verify-start", { max: 5, windowMs: 60_000 });
  const u = await requireUser();
  if (u.emailVerifiedAt) {
    throw new HttpError(409, "Email is already verified.", "ALREADY_VERIFIED");
  }
  const raw = await issueToken(u.id, "verify_email");
  const origin = env.PUBLIC_URL || new URL(req.url).origin;
  const url = `${origin.replace(/\/$/, "")}/verify-email?token=${encodeURIComponent(raw)}`;
  const mail = tokenEmail({ kind: "verify", url, expiresIn: "24 hours" });
  const result = await send({ to: u.email, ...mail });
  return NextResponse.json({ ok: true, sent: result.sent, smtp: isMailerConfigured() });
});
