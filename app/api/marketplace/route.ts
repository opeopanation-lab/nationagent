// Install / list user marketplace apps from URL.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withApi, HttpError } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { rateLimitFromRequest } from "@/lib/rate-limit";
import { installMarketApp, listMarketApps } from "@/lib/marketplace";
import { z } from "zod";

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const u = await requireUser();
  const apps = await listMarketApps(u.id);
  return NextResponse.json({
    apps: apps.map((a) => ({
      slug: a.slug, manifestUrl: a.manifestUrl, enabled: a.enabled,
      installedAt: a.installedAt.toISOString(), updatedAt: a.updatedAt.toISOString(),
    })),
  });
});

export const POST = withApi(async (req: Request) => {
  verifyCsrf(req);
  rateLimitFromRequest(req, "market-install", { max: 10, windowMs: 60_000 });
  const u = await requireUser();
  const { manifestUrl } = z.object({ manifestUrl: z.string().url().max(2000) }).parse(await req.json());
  try {
    const result = await installMarketApp(u.id, manifestUrl);
    return NextResponse.json({ ok: true, slug: result.slug });
  } catch (e: any) {
    throw new HttpError(400, e?.message || "Failed to install", "MARKET_INSTALL_FAILED");
  }
});
