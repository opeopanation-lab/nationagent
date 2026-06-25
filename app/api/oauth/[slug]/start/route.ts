import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withApi, NotFoundError, HttpError } from "@/lib/errors";
import { beginAuth, isOAuthConfigured } from "@/lib/oauth";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req: Request, { params }: { params: { slug: string } }) => {
  await requireUser();
  if (!isOAuthConfigured(params.slug)) {
    throw new HttpError(501, `OAuth is not configured for "${params.slug}" on this server.`, "OAUTH_NOT_CONFIGURED");
  }
  const u = await requireUser();
  const url = await beginAuth(req, params.slug, u.id);
  // 302 redirect to the provider's authorize endpoint
  return NextResponse.redirect(url, { status: 302 });
});
