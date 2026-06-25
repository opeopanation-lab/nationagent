// List connected accounts + which providers are configured server-side.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withApi } from "@/lib/errors";
import { listForUser, listConfiguredOAuthSlugs, OAUTH_PROVIDERS } from "@/lib/oauth";

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const u = await requireUser();
  const accounts = await listForUser(u.id);
  const configured = listConfiguredOAuthSlugs();
  // Surface scope info too so the UI can show "What we'll access"
  const available = configured.map((s) => ({
    slug: s,
    scope: OAUTH_PROVIDERS[s].scope,
  }));
  return NextResponse.json({ accounts, available });
});
