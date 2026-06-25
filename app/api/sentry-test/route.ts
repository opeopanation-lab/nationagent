// Throws a synthetic error so you can verify Sentry wiring.
// Only available to authenticated users + only in non-production unless explicitly allowed.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withApi, HttpError } from "@/lib/errors";
import { isEnabled } from "@/lib/observability";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req: Request) => {
  await requireUser();
  if (process.env.NODE_ENV === "production" && process.env.ALLOW_SENTRY_TEST !== "true") {
    throw new HttpError(403, "Sentry test endpoint disabled in production. Set ALLOW_SENTRY_TEST=true to enable.", "DISABLED");
  }
  const url = new URL(req.url);
  const kind = url.searchParams.get("kind") || "throw";
  if (kind === "throw") {
    throw new Error("Sentry test: this is a synthetic error (safe to ignore)");
  }
  if (kind === "reject") {
    await Promise.reject(new Error("Sentry test: rejected promise"));
  }
  return NextResponse.json({ ok: true, sentry: isEnabled() });
});
