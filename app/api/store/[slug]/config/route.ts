import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { decrypt, encrypt } from "@/lib/crypto";
import { getEntry } from "@/lib/catalog";
import { withApi, NotFoundError } from "@/lib/errors";
import { storeConfigSchema } from "@/lib/validation";
import { verifyCsrf } from "@/lib/csrf";

function mask(v: string) {
  if (!v) return "";
  if (v.length <= 8) return "•".repeat(v.length);
  return v.slice(0, 3) + "•".repeat(Math.max(4, v.length - 6)) + v.slice(-3);
}

export const dynamic = "force-dynamic";

export const GET = withApi(async (_req: Request, { params }: { params: { slug: string } }) => {
  const u = await requireUser();
  const entry = getEntry(params.slug);
  if (!entry) throw new NotFoundError("Unknown app");
  const inst = await db.connectorInstall.findUnique({
    where: { userId_slug: { userId: u.id, slug: params.slug } },
  });
  if (!inst) return NextResponse.json({ config: {}, installed: false });
  let cfg: any = {};
  try {
    cfg = inst.configCipher ? JSON.parse(decrypt(inst.configCipher)) : {};
  } catch {}
  const masked: any = {};
  for (const f of entry.config) {
    masked[f.key] = f.secret ? mask(String(cfg[f.key] || "")) : (cfg[f.key] ?? f.default ?? "");
  }
  return NextResponse.json({ config: masked, installed: true, enabled: inst.enabled });
});

export const PUT = withApi(async (req: Request, { params }: { params: { slug: string } }) => {
  verifyCsrf(req);
  const u = await requireUser();
  const entry = getEntry(params.slug);
  if (!entry) throw new NotFoundError("Unknown app");
  const body = storeConfigSchema.parse(await req.json());
  const inst = await db.connectorInstall.findUnique({
    where: { userId_slug: { userId: u.id, slug: params.slug } },
  });
  let current: any = {};
  if (inst?.configCipher) {
    try { current = JSON.parse(decrypt(inst.configCipher)); } catch {}
  }
  for (const f of entry.config) {
    const val = body.config?.[f.key];
    if (val === undefined) continue;
    if (f.secret && (val === "" || /^•+$/.test(String(val)))) continue; // keep existing secret
    current[f.key] = val;
  }
  const cipher = encrypt(JSON.stringify(current));
  const updated = await db.connectorInstall.upsert({
    where: { userId_slug: { userId: u.id, slug: params.slug } },
    update: { configCipher: cipher, enabled: body.enabled ?? inst?.enabled ?? true },
    create: { userId: u.id, slug: params.slug, kind: entry.kind, configCipher: cipher, enabled: true },
  });
  return NextResponse.json({ ok: true, enabled: updated.enabled });
});
