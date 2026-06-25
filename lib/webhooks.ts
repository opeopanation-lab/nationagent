// Inbound webhook engine.
//
// Each user creates one or more `WebhookEndpoint`s. The public URL is
//   POST <PUBLIC_URL>/api/webhooks/<endpointId>
// and the body MUST be signed with HMAC-SHA256 using the endpoint's secret:
//   X-NationAgent-Signature: sha256=<hex digest of body>
// X-NationAgent-Timestamp: <unix epoch seconds>  (within ±5 min)
//
// When the signature verifies, every enabled Automation whose `trigger` field
// equals "webhook:<endpointId>" is enqueued via the existing job queue, with
// `event` = the parsed JSON body (or {raw: "<text>"} if not JSON) merged into
// the payload as `{...originalPayload, event}`. Automations can reference
// fields with the standard `{{event.foo.bar}}` template syntax (see
// `applyEventToPayload`).
import crypto from "crypto";
import { db } from "./db";
import { encrypt, decrypt } from "./crypto";
import { enqueueAutomation } from "./queue";
import { logger } from "./logger";

export const TRIGGER_PREFIX = "webhook:";
export const SIGNATURE_HEADER = "x-nationagent-signature";
export const TIMESTAMP_HEADER = "x-nationagent-timestamp";
const REPLAY_WINDOW_S = 5 * 60;

export function isWebhookTrigger(trigger: string): boolean {
  return typeof trigger === "string" && trigger.startsWith(TRIGGER_PREFIX);
}
export function endpointIdFromTrigger(trigger: string): string | null {
  if (!isWebhookTrigger(trigger)) return null;
  const id = trigger.slice(TRIGGER_PREFIX.length).trim();
  return id || null;
}
export function triggerForEndpoint(id: string): string {
  return TRIGGER_PREFIX + id;
}

/** Create a new endpoint. Returns the plain secret ONCE (never stored). */
export async function createEndpoint(userId: string, name: string): Promise<{ id: string; secret: string }> {
  const secret = crypto.randomBytes(32).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  const row = await db.webhookEndpoint.create({
    data: { userId, name: name.slice(0, 120) || "Unnamed webhook", secretCipher: encrypt(secret), enabled: true },
  });
  logger.info({ userId, endpointId: row.id }, "Webhook endpoint created");
  return { id: row.id, secret };
}

/** Rotate the secret. Returns the new plain secret ONCE. */
export async function rotateSecret(userId: string, id: string): Promise<string | null> {
  const row = await db.webhookEndpoint.findFirst({ where: { id, userId } });
  if (!row) return null;
  const secret = crypto.randomBytes(32).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
  await db.webhookEndpoint.update({ where: { id }, data: { secretCipher: encrypt(secret) } });
  return secret;
}

export async function deleteEndpoint(userId: string, id: string): Promise<boolean> {
  const r = await db.webhookEndpoint.deleteMany({ where: { id, userId } });
  return r.count > 0;
}

export async function listEndpoints(userId: string) {
  const rows = await db.webhookEndpoint.findMany({ where: { userId }, orderBy: { createdAt: "desc" } });
  return rows.map((r) => ({
    id: r.id, name: r.name, enabled: r.enabled, hitCount: r.hitCount,
    lastSeenAt: r.lastSeenAt?.toISOString() ?? null, createdAt: r.createdAt.toISOString(),
  }));
}

export async function setEndpointEnabled(userId: string, id: string, enabled: boolean): Promise<boolean> {
  const r = await db.webhookEndpoint.updateMany({ where: { id, userId }, data: { enabled } });
  return r.count > 0;
}

/** Constant-time hex compare. */
function timingSafeEqHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  try { return crypto.timingSafeEqual(Buffer.from(a, "hex"), Buffer.from(b, "hex")); } catch { return false; }
}

/** Compute the expected signature for a body using an endpoint's plain secret. */
export function sign(body: string | Buffer, secret: string): string {
  return "sha256=" + crypto.createHmac("sha256", secret).update(body).digest("hex");
}

export interface VerifyResult {
  ok: boolean;
  reason?: "not_found" | "disabled" | "missing_signature" | "bad_signature" | "stale_timestamp";
  endpoint?: { id: string; userId: string };
  parsedEvent?: any;
}

/**
 * Verify a webhook request. Looks up the endpoint, decrypts the secret,
 * computes the expected signature, applies an optional replay-protection
 * window, and returns whether the request is authentic.
 */
export async function verifyRequest(
  endpointId: string, body: string, headers: Headers
): Promise<VerifyResult> {
  if (!endpointId || !/^[a-z0-9]{20,32}$/i.test(endpointId)) return { ok: false, reason: "not_found" };
  const ep = await db.webhookEndpoint.findUnique({ where: { id: endpointId } });
  if (!ep) return { ok: false, reason: "not_found" };
  if (!ep.enabled) return { ok: false, reason: "disabled", endpoint: { id: ep.id, userId: ep.userId } };

  const sig = headers.get(SIGNATURE_HEADER) || headers.get(SIGNATURE_HEADER.toLowerCase()) || "";
  if (!sig) return { ok: false, reason: "missing_signature", endpoint: { id: ep.id, userId: ep.userId } };

  const ts = headers.get(TIMESTAMP_HEADER);
  if (ts) {
    const n = Number(ts);
    if (!Number.isFinite(n) || Math.abs(Date.now() / 1000 - n) > REPLAY_WINDOW_S) {
      return { ok: false, reason: "stale_timestamp", endpoint: { id: ep.id, userId: ep.userId } };
    }
  }

  const secret = decrypt(ep.secretCipher);
  // Timestamp (when present) is prepended to the signed payload so swapping the body
  // alone doesn't pass; this matches Slack's `v0:<ts>:<body>` convention.
  const signed = ts ? `${ts}.${body}` : body;
  const expected = sign(signed, secret);
  const provided = sig.startsWith("sha256=") ? sig : "sha256=" + sig;
  const ok = timingSafeEqHex(expected.slice("sha256=".length), provided.slice("sha256=".length));
  if (!ok) return { ok: false, reason: "bad_signature", endpoint: { id: ep.id, userId: ep.userId } };

  let parsedEvent: any = null;
  if (body.length > 0) {
    try { parsedEvent = JSON.parse(body); } catch { parsedEvent = { raw: body.slice(0, 8000) }; }
  }
  return { ok: true, endpoint: { id: ep.id, userId: ep.userId }, parsedEvent };
}

/** Walk an object and replace {{event.x.y}} / {{event.x[0].y}} tokens. */
export function applyEventToPayload(payload: any, event: any): any {
  if (typeof payload === "string") {
    return payload.replace(/\{\{\s*event(?:\.([a-zA-Z_$][\w$]*)|\[(\d+)\])+\s*\}\}/g, (m) => {
      const parts = m.slice(2, -2).trim().split(/\.|\[|\]/).filter(Boolean).slice(1);
      let cur = event;
      for (const p of parts) {
        if (cur == null) return "";
        const k = /^\d+$/.test(p) ? Number(p) : p;
        cur = cur[k];
      }
      return cur == null ? "" : typeof cur === "string" ? cur : JSON.stringify(cur);
    });
  }
  if (Array.isArray(payload)) return payload.map((p) => applyEventToPayload(p, event));
  if (payload && typeof payload === "object") {
    const out: any = {};
    for (const [k, v] of Object.entries(payload)) out[k] = applyEventToPayload(v, event);
    return out;
  }
  return payload;
}

/** Dispatch all matching automations. Returns the JobRun ids that were enqueued. */
export async function dispatchEvent(
  endpoint: { id: string; userId: string }, event: any
): Promise<string[]> {
  const trigger = triggerForEndpoint(endpoint.id);
  const matches = await db.automation.findMany({
    where: { userId: endpoint.userId, enabled: true, trigger },
  });
  const jobRunIds: string[] = [];
  for (const a of matches) {
    let payload: any = {};
    try { payload = JSON.parse(a.payload || "{}"); } catch {}
    const expanded = applyEventToPayload(payload, event);
    // Always include the raw event under .event so chat/invoke/shell payloads can read it
    if (expanded && typeof expanded === "object") expanded.event = event;
    const merged = JSON.stringify(expanded);
    const aug = { ...a, payload: merged };
    const r = await enqueueAutomation(aug, { source: "manual" }); // "manual" so it's not double-cron-ticked
    jobRunIds.push(r.jobRunId);
  }
  // Bump endpoint counters
  await db.webhookEndpoint.update({
    where: { id: endpoint.id }, data: { hitCount: { increment: 1 }, lastSeenAt: new Date() },
  }).catch(() => {});
  return jobRunIds;
}

/** Record a delivery for the audit trail (always — even when auth fails). */
export async function recordDelivery(args: {
  userId: string; endpointId?: string | null; status: string; ip: string;
  signature: string; body: string; matchedAutomations: number; jobRunIds: string[]; error?: string;
}) {
  await db.webhookDelivery.create({
    data: {
      userId: args.userId, endpointId: args.endpointId ?? null,
      status: args.status, ip: args.ip.slice(0, 64),
      signature: args.signature.slice(0, 200),
      payload: args.body.slice(0, 4000),
      matchedAutomations: args.matchedAutomations,
      enqueuedJobRunIds: args.jobRunIds.join(",").slice(0, 2000),
      error: (args.error || "").slice(0, 1000),
    },
  }).catch(() => {});
}

export async function listDeliveries(userId: string, opts: { endpointId?: string; limit?: number } = {}) {
  const where: any = { userId };
  if (opts.endpointId) where.endpointId = opts.endpointId;
  const limit = Math.min(200, Math.max(1, opts.limit || 50));
  const rows = await db.webhookDelivery.findMany({
    where, orderBy: { createdAt: "desc" }, take: limit,
  });
  return rows.map((r) => ({
    id: r.id, endpointId: r.endpointId, status: r.status, ip: r.ip,
    matchedAutomations: r.matchedAutomations, jobRunIds: r.enqueuedJobRunIds ? r.enqueuedJobRunIds.split(",") : [],
    error: r.error, payload: r.payload, createdAt: r.createdAt.toISOString(),
  }));
}
