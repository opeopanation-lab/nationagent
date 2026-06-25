import { NextResponse } from "next/server";
import { requireUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { detectProviderFromKey, maskKey, PROVIDERS, ProviderId } from "@/lib/providers";
import { RERANK_PROVIDERS, RerankProviderId } from "@/lib/reranker";
import { encrypt } from "@/lib/crypto";
import { withApi, ValidationError } from "@/lib/errors";
import { apiKeyCreateSchema } from "@/lib/validation";
import { verifyCsrf } from "@/lib/csrf";

// Reranker key prefixes — used when the user doesn't supply providerOverride.
// All three vendors use opaque keys with no consistent prefix, so prefix-detection
// only catches the obvious ones; users typically pick the provider from the
// dropdown anyway.
const RERANK_KEY_PREFIXES: Record<Exclude<RerankProviderId, "llm">, string[]> = {
  cohere: [],            // no public prefix
  voyage: ["pa-"],       // Voyage AI keys start with `pa-`
  jina:   ["jina_"],     // Jina keys start with `jina_`
};

function detectRerankProviderFromKey(key: string): Exclude<RerankProviderId, "llm"> | null {
  const k = key.trim();
  for (const [prov, prefixes] of Object.entries(RERANK_KEY_PREFIXES) as Array<[Exclude<RerankProviderId, "llm">, string[]]>) {
    if (prefixes.some((p) => p && k.startsWith(p))) return prov;
  }
  return null;
}

export const dynamic = "force-dynamic";

export const GET = withApi(async () => {
  const u = await requireUser();
  const keys = await db.apiKey.findMany({ where: { userId: u.id }, orderBy: { createdAt: "desc" } });
  return NextResponse.json({
    keys: keys.map((k) => ({
      id: k.id,
      provider: k.provider,
      label: k.label,
      keyMasked: k.keyMasked,
      createdAt: k.createdAt,
    })),
  });
});

export const POST = withApi(async (req: Request) => {
  verifyCsrf(req);
  const u = await requireUser();
  const { key, label, providerOverride } = apiKeyCreateSchema.parse(await req.json());
  const trimmed = key.trim();

  // Detect either a chat/LLM provider or a reranker provider.
  let provider: ProviderId | Exclude<RerankProviderId, "llm"> | null = null;
  let providerLabel = "";
  if (providerOverride) {
    if ((PROVIDERS as Record<string, unknown>)[providerOverride]) {
      provider = providerOverride as ProviderId;
      providerLabel = PROVIDERS[provider as ProviderId].label;
    } else if ((RERANK_PROVIDERS as Record<string, unknown>)[providerOverride]) {
      provider = providerOverride as Exclude<RerankProviderId, "llm">;
      providerLabel = RERANK_PROVIDERS[provider as RerankProviderId].label;
    } else {
      throw new ValidationError("Unknown provider");
    }
  } else {
    const llmGuess = detectProviderFromKey(trimmed);
    if (llmGuess) { provider = llmGuess; providerLabel = PROVIDERS[llmGuess].label; }
    else {
      const rerankGuess = detectRerankProviderFromKey(trimmed);
      if (rerankGuess) { provider = rerankGuess; providerLabel = RERANK_PROVIDERS[rerankGuess].label; }
    }
  }
  if (!provider) throw new ValidationError("Could not detect provider. Pick one manually.");

  const created = await db.apiKey.create({
    data: {
      userId: u.id,
      provider,
      label: label || `${providerLabel} key`,
      keyMasked: maskKey(trimmed),
      keyCipher: encrypt(trimmed),
    },
  });
  return NextResponse.json({
    key: { id: created.id, provider: created.provider, label: created.label, keyMasked: created.keyMasked },
  });
});
