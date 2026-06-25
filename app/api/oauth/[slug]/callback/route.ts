import { NextResponse } from "next/server";
import { withApi, HttpError } from "@/lib/errors";
import { completeAuth, readOAuthCookie, clearOAuthCookie } from "@/lib/oauth";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req: Request, { params }: { params: { slug: string } }) => {
  const url = new URL(req.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const error = url.searchParams.get("error");

  // Build a redirect target back to the store with a status param the UI can react to
  const back = (status: "ok" | "error", message?: string) => {
    const u = new URL("/store", url.origin);
    u.searchParams.set("oauth", status);
    u.searchParams.set("slug", params.slug);
    if (message) u.searchParams.set("message", message.slice(0, 200));
    return NextResponse.redirect(u, { status: 303 });
  };

  if (error) {
    logger.warn({ slug: params.slug, error }, "OAuth provider returned error");
    clearOAuthCookie();
    return back("error", error);
  }
  if (!code || !state) return back("error", "Missing code or state");

  const ctx = readOAuthCookie();
  if (!ctx) return back("error", "OAuth session expired — please try again");
  if (ctx.state !== state) {
    logger.warn({ slug: params.slug }, "OAuth state mismatch");
    return back("error", "State mismatch (possible CSRF)");
  }
  if (ctx.slug !== params.slug) return back("error", "Slug mismatch");

  try {
    const saved = await completeAuth(req, params.slug, code, ctx);
    clearOAuthCookie();
    return back("ok", saved.accountLabel || "connected");
  } catch (e: any) {
    logger.error({ err: e, slug: params.slug }, "OAuth completeAuth failed");
    clearOAuthCookie();
    return back("error", e?.message || "OAuth failed");
  }
});
