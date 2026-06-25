import { NextResponse } from "next/server";
import { detectProviderFromKey, PROVIDERS } from "@/lib/providers";
import { withApi } from "@/lib/errors";
import { z } from "zod";

export const POST = withApi(async (req: Request) => {
  const { key } = z.object({ key: z.string().max(2000) }).parse(await req.json());
  const provider = detectProviderFromKey(key);
  return NextResponse.json({ provider, info: provider ? PROVIDERS[provider] : null });
});
