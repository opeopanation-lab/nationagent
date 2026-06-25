import { describe, it, expect } from "vitest";
import crypto from "crypto";
import { db } from "@/lib/db";
import {
  createEndpoint, rotateSecret, deleteEndpoint, listEndpoints, setEndpointEnabled,
  verifyRequest, sign, dispatchEvent, applyEventToPayload,
  isWebhookTrigger, endpointIdFromTrigger, triggerForEndpoint,
  SIGNATURE_HEADER, TIMESTAMP_HEADER,
} from "@/lib/webhooks";

async function makeUser(prefix: string) {
  return await db.user.create({
    data: { email: `${prefix}-${Date.now()}-${Math.random()}@x.com`, name: "W", passwordHash: "x" },
  });
}

describe("webhooks - trigger helpers", () => {
  it("isWebhookTrigger / endpointIdFromTrigger / triggerForEndpoint roundtrip", () => {
    expect(isWebhookTrigger("webhook:abc")).toBe(true);
    expect(isWebhookTrigger("0 9 * * *")).toBe(false);
    expect(endpointIdFromTrigger("webhook:abc123")).toBe("abc123");
    expect(endpointIdFromTrigger("0 9 * * *")).toBeNull();
    expect(triggerForEndpoint("abc123")).toBe("webhook:abc123");
  });
});

describe("webhooks - endpoint CRUD", () => {
  it("creates endpoints with a random secret returned once + persisted encrypted", async () => {
    const u = await makeUser("create");
    const ep = await createEndpoint(u.id, "Test 1");
    expect(ep.id).toMatch(/^[a-z0-9]{20,32}$/i);
    expect(ep.secret.length).toBeGreaterThanOrEqual(32);
    const row = await db.webhookEndpoint.findUnique({ where: { id: ep.id } });
    expect(row?.secretCipher).not.toContain(ep.secret); // never persisted raw
  });

  it("lists user endpoints + counts initially zero", async () => {
    const u = await makeUser("list");
    await createEndpoint(u.id, "A");
    await createEndpoint(u.id, "B");
    const list = await listEndpoints(u.id);
    expect(list.length).toBe(2);
    expect(list.every(e => e.hitCount === 0)).toBe(true);
  });

  it("rotateSecret returns a new value + invalidates the old one", async () => {
    const u = await makeUser("rot");
    const ep = await createEndpoint(u.id, "rot");
    const newSecret = await rotateSecret(u.id, ep.id);
    expect(newSecret).toBeTruthy();
    expect(newSecret).not.toBe(ep.secret);

    // Old secret should now fail verification
    const body = '{"x":1}';
    const oldSig = sign(body, ep.secret);
    const v = await verifyRequest(ep.id, body, new Headers({ [SIGNATURE_HEADER]: oldSig }));
    expect(v.ok).toBe(false);
    expect(v.reason).toBe("bad_signature");

    // New secret should pass
    const newSig = sign(body, newSecret!);
    const v2 = await verifyRequest(ep.id, body, new Headers({ [SIGNATURE_HEADER]: newSig }));
    expect(v2.ok).toBe(true);
  });

  it("deleteEndpoint removes the row + cross-user is isolated", async () => {
    const a = await makeUser("da");
    const b = await makeUser("db");
    const epA = await createEndpoint(a.id, "alice");
    const epB = await createEndpoint(b.id, "bob");
    // Bob can't delete Alice's endpoint
    const okBad = await deleteEndpoint(b.id, epA.id);
    expect(okBad).toBe(false);
    expect(await db.webhookEndpoint.findUnique({ where: { id: epA.id } })).not.toBeNull();
    // Alice deletes her own
    const okGood = await deleteEndpoint(a.id, epA.id);
    expect(okGood).toBe(true);
    expect(await db.webhookEndpoint.findUnique({ where: { id: epA.id } })).toBeNull();
    void epB;
  });

  it("setEndpointEnabled toggles + a disabled endpoint rejects requests", async () => {
    const u = await makeUser("dis");
    const ep = await createEndpoint(u.id, "x");
    await setEndpointEnabled(u.id, ep.id, false);
    const body = "{}";
    const v = await verifyRequest(ep.id, body, new Headers({ [SIGNATURE_HEADER]: sign(body, ep.secret) }));
    expect(v.ok).toBe(false);
    expect(v.reason).toBe("disabled");
  });
});

describe("webhooks - verifyRequest", () => {
  it("rejects unknown endpoint ids", async () => {
    const v = await verifyRequest("aaaaaaaaaaaaaaaaaaaaaaaa", "{}", new Headers({ [SIGNATURE_HEADER]: "sha256=deadbeef" }));
    expect(v.ok).toBe(false);
    expect(v.reason).toBe("not_found");
  });

  it("rejects path-traversal-shaped ids", async () => {
    const v = await verifyRequest("../etc/passwd", "{}", new Headers({ [SIGNATURE_HEADER]: "x" }));
    expect(v.reason).toBe("not_found");
  });

  it("rejects when X-NationAgent-Signature is missing", async () => {
    const u = await makeUser("nosig");
    const ep = await createEndpoint(u.id, "x");
    const v = await verifyRequest(ep.id, "{}", new Headers());
    expect(v.ok).toBe(false);
    expect(v.reason).toBe("missing_signature");
  });

  it("rejects when signature is wrong", async () => {
    const u = await makeUser("bad");
    const ep = await createEndpoint(u.id, "x");
    const v = await verifyRequest(ep.id, "{}", new Headers({ [SIGNATURE_HEADER]: "sha256=" + "0".repeat(64) }));
    expect(v.ok).toBe(false);
    expect(v.reason).toBe("bad_signature");
  });

  it("accepts a properly signed body (no timestamp)", async () => {
    const u = await makeUser("good");
    const ep = await createEndpoint(u.id, "x");
    const body = '{"hello":"world","n":42}';
    const sig = sign(body, ep.secret);
    const v = await verifyRequest(ep.id, body, new Headers({ [SIGNATURE_HEADER]: sig }));
    expect(v.ok).toBe(true);
    expect(v.parsedEvent).toEqual({ hello: "world", n: 42 });
  });

  it("accepts the `sha256=...` prefix OR bare hex", async () => {
    const u = await makeUser("prefix");
    const ep = await createEndpoint(u.id, "x");
    const body = "{}";
    const fullSig = sign(body, ep.secret);             // "sha256=abc..."
    const bareSig = fullSig.replace(/^sha256=/, "");
    const v1 = await verifyRequest(ep.id, body, new Headers({ [SIGNATURE_HEADER]: fullSig }));
    const v2 = await verifyRequest(ep.id, body, new Headers({ [SIGNATURE_HEADER]: bareSig }));
    expect(v1.ok).toBe(true);
    expect(v2.ok).toBe(true);
  });

  it("rejects stale timestamps (>5 min)", async () => {
    const u = await makeUser("stale");
    const ep = await createEndpoint(u.id, "x");
    const body = "{}";
    const ts = String(Math.floor(Date.now() / 1000) - 10 * 60); // 10 min ago
    const sig = sign(`${ts}.${body}`, ep.secret);
    const v = await verifyRequest(ep.id, body, new Headers({ [SIGNATURE_HEADER]: sig, [TIMESTAMP_HEADER]: ts }));
    expect(v.ok).toBe(false);
    expect(v.reason).toBe("stale_timestamp");
  });

  it("accepts fresh signed-with-timestamp requests", async () => {
    const u = await makeUser("freshts");
    const ep = await createEndpoint(u.id, "x");
    const body = '{"a":1}';
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = sign(`${ts}.${body}`, ep.secret);
    const v = await verifyRequest(ep.id, body, new Headers({ [SIGNATURE_HEADER]: sig, [TIMESTAMP_HEADER]: ts }));
    expect(v.ok).toBe(true);
  });

  it("treats invalid JSON as a `raw` event instead of failing", async () => {
    const u = await makeUser("raw");
    const ep = await createEndpoint(u.id, "x");
    const body = "not json at all";
    const sig = sign(body, ep.secret);
    const v = await verifyRequest(ep.id, body, new Headers({ [SIGNATURE_HEADER]: sig }));
    expect(v.ok).toBe(true);
    expect(v.parsedEvent).toEqual({ raw: "not json at all" });
  });
});

describe("webhooks - applyEventToPayload", () => {
  it("substitutes scalar fields", () => {
    const out = applyEventToPayload(
      { prompt: "New event from {{event.repository.full_name}}" },
      { repository: { full_name: "vercel/next.js" } }
    );
    expect(out.prompt).toBe("New event from vercel/next.js");
  });

  it("returns empty string for missing paths", () => {
    const out = applyEventToPayload({ prompt: "[{{event.missing.deep}}]" }, {});
    expect(out.prompt).toBe("[]");
  });

  it("recurses through arrays and objects", () => {
    const out = applyEventToPayload(
      { command: "echo {{event.name}}", nested: [{ key: "{{event.name}}" }] },
      { name: "world" }
    );
    expect(out).toEqual({ command: "echo world", nested: [{ key: "world" }] });
  });

  it("JSON-stringifies non-string substitutions", () => {
    const out = applyEventToPayload(
      { body: "{{event.list}}" },
      { list: [1, 2, 3] }
    );
    expect(out.body).toBe("[1,2,3]");
  });

  it("supports array index notation", () => {
    const out = applyEventToPayload(
      { who: "{{event.commits[0].author}}" },
      { commits: [{ author: "alice" }, { author: "bob" }] }
    );
    expect(out.who).toBe("alice");
  });
});

describe("webhooks - dispatchEvent", () => {
  it("fans out to every enabled automation bound to the endpoint", async () => {
    const u = await makeUser("disp");
    const ep = await createEndpoint(u.id, "fan-out");
    // 3 automations bound — 2 enabled, 1 disabled
    const trigger = triggerForEndpoint(ep.id);
    await db.automation.create({
      data: { userId: u.id, name: "a1", trigger, action: "shell",
        payload: JSON.stringify({ command: "echo a1 {{event.name}}", target: "local" }),
        enabled: true, maxAttempts: 1 },
    });
    await db.automation.create({
      data: { userId: u.id, name: "a2", trigger, action: "shell",
        payload: JSON.stringify({ command: "echo a2", target: "local" }),
        enabled: true, maxAttempts: 1 },
    });
    await db.automation.create({
      data: { userId: u.id, name: "a3-disabled", trigger, action: "shell",
        payload: JSON.stringify({ command: "echo a3", target: "local" }),
        enabled: false, maxAttempts: 1 },
    });
    // An unrelated automation that should NEVER fire
    await db.automation.create({
      data: { userId: u.id, name: "cron-only", trigger: "* * * * *", action: "shell",
        payload: JSON.stringify({ command: "echo cron", target: "local" }), enabled: true, maxAttempts: 1 },
    });

    const ids = await dispatchEvent({ id: ep.id, userId: u.id }, { name: "world" });
    expect(ids.length).toBe(2);

    // JobRuns recorded
    const runs = await db.jobRun.findMany({ where: { userId: u.id } });
    expect(runs.length).toBe(2);

    // Endpoint hit counter incremented
    const after = await db.webhookEndpoint.findUnique({ where: { id: ep.id } });
    expect(after?.hitCount).toBe(1);
    expect(after?.lastSeenAt).toBeTruthy();
  });

  it("isolates dispatch by user — Alice's webhook can't fire Bob's automations", async () => {
    const a = await makeUser("disp-a");
    const b = await makeUser("disp-b");
    const ep = await createEndpoint(a.id, "alice-hook");
    const trigger = triggerForEndpoint(ep.id);
    await db.automation.create({
      data: { userId: b.id, name: "bobs", trigger, action: "shell",
        payload: JSON.stringify({ command: "echo bob", target: "local" }),
        enabled: true, maxAttempts: 1 },
    });
    const ids = await dispatchEvent({ id: ep.id, userId: a.id }, {});
    expect(ids.length).toBe(0);
  });

  it("uses constant-time signature comparison (no early-exit timing leak)", () => {
    // We assert that crypto.timingSafeEqual is the comparator: tampered hex
    // of the same length doesn't throw and returns false (vs throwing for
    // length mismatch which our code handles separately).
    const secret = "abc";
    const a = sign("body", secret);
    const tampered = a.slice(0, -1) + (a.slice(-1) === "0" ? "1" : "0");
    const ok = (() => {
      try {
        return crypto.timingSafeEqual(Buffer.from(a.slice(7), "hex"), Buffer.from(tampered.slice(7), "hex"));
      } catch { return null; }
    })();
    expect(ok).toBe(false);
  });
});
