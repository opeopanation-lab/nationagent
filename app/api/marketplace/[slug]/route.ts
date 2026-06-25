// Uninstall a market app + set/get secrets.
import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { withApi } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { uninstallMarketApp, setMarketAppSecrets, getMarketApp } from "@/lib/marketplace";
import { z } from "zod";

export const dynamic = "force-dynamic";

export const DELETE = withApi(async (req: Request, { params }: { params: { slug: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  await uninstallMarketApp(u.id, params.slug);
  return NextResponse.json({ ok: true });
});

// Save secrets / config for a market app
export const PUT = withApi(async (req: Request, { params }: { params: { slug: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const { config } = z.object({ config: z.record(z.any()) }).parse(await req.json());
  const app = await getMarketApp(u.id, params.slug);
  if (!app) return NextResponse.json({ error: "Not installed" }, { status: 404 });
  await setMarketAppSecrets(u.id, params.slug, config);
  return NextResponse.json({ ok: true });
});
