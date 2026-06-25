import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { fetchModels, FALLBACK_MODELS, PROVIDERS, ProviderId } from "@/lib/providers";
import { withApi } from "@/lib/errors";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export const GET = withApi(async (req: Request) => {
  const u = await requireUser();
  const url = new URL(req.url);
  const provider = url.searchParams.get("provider") as ProviderId | null;

  if (provider) {
    if (!PROVIDERS[provider]) return NextResponse.json({ models: [] });
    const apiKey = await db.apiKey.findFirst({ where: { userId: u.id, provider } });
    const envFallback: Record<string, string | undefined> = {
      openrouter: env.OPENROUTER_API_KEY,
      openai: env.OPENAI_API_KEY,
      anthropic: env.ANTHROPIC_API_KEY,
      groq: env.GROQ_API_KEY,
      ollama: "ollama",
    };
    const raw = apiKey ? decrypt(apiKey.keyCipher) : envFallback[provider];
    if (!raw) return NextResponse.json({ models: FALLBACK_MODELS[provider], stale: true });
    const models = await fetchModels(provider, raw);
    return NextResponse.json({ models });
  }

  const keys = await db.apiKey.findMany({ where: { userId: u.id } });
  const providers = Object.values(PROVIDERS).map((p) => ({
    ...p,
    hasKey: keys.some((k) => k.provider === p.id) || !!process.env[`${p.id.toUpperCase()}_API_KEY`],
  }));
  return NextResponse.json({ providers });
});
