import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { CATALOG } from "@/lib/catalog";
import { withApi } from "@/lib/errors";
import { isOAuthConfigured } from "@/lib/oauth";
import { listMarketApps, marketSlug, ManifestSchema } from "@/lib/marketplace";

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const u = await requireUser();
  const [installs, oauthAccounts, marketApps] = await Promise.all([
    db.connectorInstall.findMany({ where: { userId: u.id } }),
    db.oAuthAccount.findMany({ where: { userId: u.id } }),
    listMarketApps(u.id),
  ]);
  const installMap = new Map(installs.map((i) => [i.slug, i]));
  const oauthMap = new Map(oauthAccounts.map((a) => [a.slug, a]));

  const built = CATALOG.map((c) => {
    const inst = installMap.get(c.slug);
    const oauthProvider = c.oauthProvider;
    const oauthAccount = oauthProvider ? oauthMap.get(oauthProvider) : undefined;
    const oauthConnected = !!oauthAccount;
    const oauthServerConfigured = oauthProvider ? isOAuthConfigured(oauthProvider) : false;

    return {
      ...c,
      source: "builtin" as const,
      installed: installMap.has(c.slug) || oauthConnected,
      enabled: inst?.enabled ?? oauthConnected,
      configured: c.zeroConfig || oauthConnected || (installMap.has(c.slug) && (inst?.configCipher?.length || 0) > 0),
      oauth: oauthProvider ? {
        provider: oauthProvider,
        available: oauthServerConfigured,
        connected: oauthConnected,
        label: oauthAccount?.accountLabel ?? null,
      } : null,
    };
  });

  const market = marketApps.map((row) => {
    const m = ManifestSchema.parse(JSON.parse(row.manifest));
    const inst = installMap.get(marketSlug(row.slug));
    const hasSecrets = !!inst?.configCipher;
    const requiresSecret = m.config.some((f) => f.required);
    return {
      slug: marketSlug(row.slug),
      bareSlug: row.slug,
      kind: "connector" as const,
      source: "market" as const,
      manifestUrl: row.manifestUrl,
      name: m.name,
      tagline: m.tagline,
      description: m.description,
      category: m.category,
      icon: m.icon,
      color: m.color,
      docsUrl: m.homepage,
      config: m.config,
      actions: m.actions.map((a) => ({ id: a.id, label: a.label, description: a.description, inputs: a.inputs })),
      zeroConfig: !requiresSecret,
      installed: true,
      enabled: inst?.enabled ?? true,
      configured: !requiresSecret || hasSecrets,
      oauth: null,
    };
  });

  return NextResponse.json({ items: [...built, ...market] });
});
