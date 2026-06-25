// PUBLIC webhook ingest. CSRF-exempt by design — auth is HMAC signature only.
// Path: POST /api/webhooks/<endpointId>
import { NextResponse } from "next/server";
import { withApi } from "@/lib/errors";
import { rateLimitFromRequest, getClientIp } from "@/lib/rate-limit";
import { verifyRequest, dispatchEvent, recordDelivery } from "@/lib/webhooks";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const MAX_BODY_BYTES = 1_000_000;

// Allow other systems to POST without a session — auth is HMAC only.
// We intentionally do NOT call verifyCsrf() here.
export const POST = withApi(async (req: Request, { params }: { params: { id: string } }) => {
  // Generous limit; per-endpoint is enforced by the signature requirement.
  rateLimitFromRequest(req, "webhook-ingest", { max: 600, windowMs: 60_000 });

  const ip = getClientIp(req);
  // Read body as text so we can sign it deterministically
  let body = "";
  try {
    const reader = req.body?.getReader();
    if (reader) {
      const dec = new TextDecoder();
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_BODY_BYTES) {
          return NextResponse.json({ error: "Body too large" }, { status: 413 });
        }
        body += dec.decode(value, { stream: true });
      }
    } else {
      body = await req.text();
      if (body.length > MAX_BODY_BYTES) {
        return NextResponse.json({ error: "Body too large" }, { status: 413 });
      }
    }
  } catch (e: any) {
    return NextResponse.json({ error: "Could not read body" }, { status: 400 });
  }

  const v = await verifyRequest(params.id, body, req.headers);
  const sig = req.headers.get("x-nationagent-signature") || "";

  if (!v.ok) {
    if (v.endpoint) {
      await recordDelivery({
        userId: v.endpoint.userId, endpointId: v.endpoint.id, status: v.reason || "error",
        ip, signature: sig, body, matchedAutomations: 0, jobRunIds: [], error: v.reason,
      });
    }
    logger.warn({ endpointId: params.id, ip, reason: v.reason }, "Webhook rejected");
    if (v.reason === "not_found") return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (v.reason === "disabled") return NextResponse.json({ error: "Endpoint disabled" }, { status: 403 });
    if (v.reason === "missing_signature" || v.reason === "bad_signature") return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
    if (v.reason === "stale_timestamp") return NextResponse.json({ error: "Stale timestamp" }, { status: 401 });
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }

  // Dispatch — fan out to every matching automation
  let ids: string[] = [];
  let error: string | undefined;
  try {
    ids = await dispatchEvent(v.endpoint!, v.parsedEvent);
  } catch (e: any) {
    error = e?.message || String(e);
    logger.error({ err: error, endpointId: params.id }, "Dispatch failed");
  }

  await recordDelivery({
    userId: v.endpoint!.userId, endpointId: v.endpoint!.id,
    status: error ? "error" : (ids.length === 0 ? "no_match" : "ok"),
    ip, signature: sig, body, matchedAutomations: ids.length, jobRunIds: ids, error,
  });

  return NextResponse.json({
    ok: !error, endpoint: v.endpoint!.id, enqueued: ids.length, jobRunIds: ids,
  }, { status: error ? 500 : (ids.length === 0 ? 202 : 200) });
});

// HEAD probe — useful for "test" buttons in external services that ping before sending.
export async function HEAD(_req: Request, { params }: { params: { id: string } }) {
  // Don't disclose existence to unauthenticated probes
  return new Response(null, { status: /^[a-z0-9]{20,32}$/i.test(params.id) ? 204 : 404 });
}
