import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { getEntry } from "@/lib/catalog";
import { encrypt } from "@/lib/crypto";
import { withApi, NotFoundError } from "@/lib/errors";
import { verifyCsrf } from "@/lib/csrf";
import { z } from "zod";

const installSchema = z.object({ config: z.record(z.any()).optional() }).optional();

export const POST = withApi(async (req: Request, { params }: { params: { slug: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const entry = getEntry(params.slug);
  if (!entry) throw new NotFoundError("Unknown app");
  const body = installSchema.parse(await req.json().catch(() => ({})));
  const cfg = body?.config || {};
  const cipher = Object.keys(cfg).length ? encrypt(JSON.stringify(cfg)) : "";
  const install = await db.connectorInstall.upsert({
    where: { userId_slug: { userId: u.id, slug: params.slug } },
    update: { enabled: true, configCipher: cipher || undefined },
    create: { userId: u.id, slug: params.slug, kind: entry.kind, enabled: true, configCipher: cipher },
  });
  return NextResponse.json({
    install: { id: install.id, slug: install.slug, enabled: install.enabled },
  });
});

export const DELETE = withApi(async (req: Request, { params }: { params: { slug: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  await db.connectorInstall.deleteMany({ where: { userId: u.id, slug: params.slug } });
  return NextResponse.json({ ok: true });
});
