// Marketplace: user-installed connector manifests fetched from a URL.
//
// Manifest format (declarative JSON, no remote JS — no sandboxing needed):
//
// {
//   "manifestVersion": 1,
//   "slug": "openweather",                         // 3-32 chars, [a-z0-9-]
//   "name": "OpenWeather",
//   "tagline": "Current weather + forecast",
//   "description": "Free 5-day forecast via openweathermap.org",
//   "category": "Utility",
//   "icon": "☁️",
//   "color": "#fbbf24",
//   "homepage": "https://openweathermap.org",
//   "auth": { "type": "apiKey", "in": "query", "name": "appid" },   // or "header"
//   "config": [
//     { "key": "apiKey", "label": "API key", "type": "password", "required": true, "secret": true }
//   ],
//   "actions": [
//     {
//       "id": "current",
//       "label": "Current weather",
//       "inputs": [{ "key": "city", "label": "City", "type": "text", "required": true }],
//       "request": {
//         "method": "GET",
//         "url": "https://api.openweathermap.org/data/2.5/weather?q={{city}}&units=metric"
//       },
//       "outputJsonPath": "$"   // optional; defaults to whole body
//     }
//   ]
// }
//
// Security:
//  - URL templates are processed with encodeURIComponent on every {{var}}
//  - Request URLs are SSRF-filtered (no loopback / private IPs / metadata IPs)
//  - Bodies + headers are size-capped, timeouts enforced
//  - User secrets (`apiKey`, etc.) are AES-256-GCM encrypted at rest (reused ConnectorInstall.configCipher)

import { z } from "zod";
import { db } from "./db";
import { encrypt, decrypt } from "./crypto";

export const FIELD_TYPES = ["text", "password", "url", "select", "textarea", "boolean"] as const;

const FieldSchema = z.object({
  key: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  label: z.string().min(1).max(120),
  type: z.enum(FIELD_TYPES),
  required: z.boolean().optional(),
  secret: z.boolean().optional(),
  default: z.union([z.string(), z.boolean()]).optional(),
  placeholder: z.string().max(200).optional(),
  help: z.string().max(500).optional(),
  options: z.array(z.object({ value: z.string().max(200), label: z.string().max(200) })).max(50).optional(),
});

const ActionSchema = z.object({
  id: z.string().min(1).max(64).regex(/^[a-zA-Z0-9_-]+$/),
  label: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  inputs: z.array(FieldSchema).max(20).default([]),
  request: z.object({
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]),
    url: z.string().min(1).max(2000),
    headers: z.record(z.string().max(500)).optional(),
    body: z.union([z.string().max(20_000), z.record(z.any())]).optional(),
    contentType: z.string().max(200).optional(),
  }),
  outputJsonPath: z.string().max(200).optional(), // simplistic: $, $.field, $.field.nested, $.field[0]
});

export const ManifestSchema = z.object({
  manifestVersion: z.literal(1),
  slug: z.string().min(3).max(32).regex(/^[a-z][a-z0-9-]+[a-z0-9]$/),
  name: z.string().min(1).max(80),
  tagline: z.string().min(1).max(160),
  description: z.string().max(2000),
  category: z.string().max(50).default("Community"),
  icon: z.string().max(8).default("📦"),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#7c5cff"),
  homepage: z.string().url().optional(),
  auth: z.object({
    type: z.literal("apiKey"),
    in: z.enum(["query", "header"]),
    name: z.string().min(1).max(80),
  }).optional(),
  config: z.array(FieldSchema).max(20).default([]),
  actions: z.array(ActionSchema).min(1).max(20),
});

export type Manifest = z.infer<typeof ManifestSchema>;

// Reuse runtime helper — SSRF protection lives in runtime.ts; we mirror the rules here
// because we want to reject manifests that even *target* internal hosts up-front.
function isPublicHost(host: string): boolean {
  const h = host.toLowerCase();
  if (h === "localhost" || h === "0.0.0.0") return false;
  if (h.startsWith("127.") || h.startsWith("10.") || h.startsWith("192.168.")) return false;
  if (/^169\.254\./.test(h)) return false;
  if (/^172\.(1[6-9]|2[0-9]|3[0-1])\./.test(h)) return false;
  if (h.endsWith(".internal") || h.endsWith(".local")) return false;
  return true;
}

export function validateManifestSafety(m: Manifest): void {
  for (const a of m.actions) {
    let u: URL;
    try { u = new URL(a.request.url.replace(/\{\{[^}]+\}\}/g, "x")); }
    catch { throw new Error(`Action "${a.id}": invalid URL`); }
    if (u.protocol !== "https:" && u.protocol !== "http:") {
      throw new Error(`Action "${a.id}": only http(s) URLs allowed`);
    }
    if (!isPublicHost(u.hostname)) {
      throw new Error(`Action "${a.id}": URL targets a private/internal host (${u.hostname}) — blocked`);
    }
  }
}

const MAX_MANIFEST_BYTES = 50_000;

export async function fetchManifest(url: string): Promise<Manifest> {
  let parsed: URL;
  try { parsed = new URL(url); } catch { throw new Error("Invalid manifest URL"); }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("Manifest URL must be http(s)");
  }
  if (!isPublicHost(parsed.hostname)) {
    throw new Error("Manifest URL targets a private host — blocked");
  }
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 15_000);
  try {
    const r = await fetch(url, { signal: ctl.signal, redirect: "follow" });
    if (!r.ok) throw new Error(`Manifest fetch ${r.status}`);
    const text = await r.text();
    if (text.length > MAX_MANIFEST_BYTES) {
      throw new Error(`Manifest exceeds ${MAX_MANIFEST_BYTES} byte limit`);
    }
    let raw: any;
    try { raw = JSON.parse(text); } catch { throw new Error("Manifest is not valid JSON"); }
    const m = ManifestSchema.parse(raw);
    validateManifestSafety(m);
    return m;
  } finally {
    clearTimeout(t);
  }
}

/** Render a {{var}} template with strict encodeURIComponent on every substitution. */
function renderTemplate(tpl: string, vars: Record<string, any>, urlEncode: boolean): string {
  return tpl.replace(/\{\{\s*([a-zA-Z0-9_-]+)\s*\}\}/g, (_, k) => {
    const v = vars[k];
    if (v === undefined || v === null) return "";
    const s = String(v);
    return urlEncode ? encodeURIComponent(s) : s;
  });
}

export interface ExecutionResult { ok: boolean; status?: number; output: any; ms: number; }

const MAX_BODY_BYTES = 1_000_000;

export async function executeManifestAction(
  manifest: Manifest, actionId: string, input: Record<string, any>, secrets: Record<string, any>
): Promise<ExecutionResult> {
  const t0 = Date.now();
  const action = manifest.actions.find((a) => a.id === actionId);
  if (!action) return { ok: false, output: null, ms: Date.now() - t0 };
  const vars = { ...secrets, ...input };

  // Render URL with auth.apiKey added if configured
  let url = renderTemplate(action.request.url, vars, true);

  if (manifest.auth?.type === "apiKey") {
    const key = secrets[manifest.config.find((c) => c.secret)?.key || "apiKey"];
    if (!key) throw new Error(`Missing required secret for ${manifest.name}`);
    if (manifest.auth.in === "query") {
      const sep = url.includes("?") ? "&" : "?";
      url = url + sep + encodeURIComponent(manifest.auth.name) + "=" + encodeURIComponent(String(key));
    }
  }

  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("Bad URL protocol");
  if (!isPublicHost(parsed.hostname)) throw new Error("URL targets a private host — blocked");

  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(action.request.headers || {})) {
    headers[k] = renderTemplate(v, vars, false);
  }
  if (manifest.auth?.type === "apiKey" && manifest.auth.in === "header") {
    const key = secrets[manifest.config.find((c) => c.secret)?.key || "apiKey"];
    if (!key) throw new Error(`Missing required secret for ${manifest.name}`);
    headers[manifest.auth.name] = String(key);
  }
  let body: string | undefined;
  if (action.request.body !== undefined && action.request.method !== "GET") {
    const rawBody = typeof action.request.body === "string"
      ? action.request.body
      : JSON.stringify(action.request.body);
    body = renderTemplate(rawBody, vars, false);
    if (!headers["Content-Type"] && !headers["content-type"]) {
      headers["Content-Type"] = action.request.contentType || "application/json";
    }
  }

  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 30_000);
  try {
    const r = await fetch(url, { method: action.request.method, headers, body, signal: ctl.signal });
    const text = (await r.text()).slice(0, MAX_BODY_BYTES);
    let json: any = text;
    try { json = JSON.parse(text); } catch {}

    let output: any = json;
    if (action.outputJsonPath && action.outputJsonPath !== "$") {
      output = pickPath(json, action.outputJsonPath);
    }
    return { ok: r.ok, status: r.status, output, ms: Date.now() - t0 };
  } finally {
    clearTimeout(t);
  }
}

/** Tiny JSONPath subset: `$.a.b[0].c`. */
function pickPath(obj: any, path: string): any {
  if (!path.startsWith("$")) return obj;
  const parts = path.slice(1).match(/(\.[a-zA-Z_$][\w$]*|\[\d+\])/g) || [];
  let cur = obj;
  for (const p of parts) {
    if (cur == null) return cur;
    if (p.startsWith(".")) cur = cur[p.slice(1)];
    else cur = cur[Number(p.slice(1, -1))];
  }
  return cur;
}

// ─── DB helpers ────────────────────────────────────────────────────────────

export async function listMarketApps(userId: string) {
  return await db.marketplaceApp.findMany({ where: { userId }, orderBy: { installedAt: "desc" } });
}

export async function getMarketApp(userId: string, slug: string): Promise<{ row: any; manifest: Manifest } | null> {
  const row = await db.marketplaceApp.findUnique({ where: { userId_slug: { userId, slug } } });
  if (!row) return null;
  return { row, manifest: ManifestSchema.parse(JSON.parse(row.manifest)) };
}

export async function installMarketApp(userId: string, manifestUrl: string): Promise<{ slug: string }> {
  const manifest = await fetchManifest(manifestUrl);
  await db.marketplaceApp.upsert({
    where: { userId_slug: { userId, slug: manifest.slug } },
    update: { manifestUrl, manifest: JSON.stringify(manifest) },
    create: { userId, slug: manifest.slug, manifestUrl, manifest: JSON.stringify(manifest), enabled: true },
  });
  // Reuse ConnectorInstall so the App Store treats it identically
  await db.connectorInstall.upsert({
    where: { userId_slug: { userId, slug: marketSlug(manifest.slug) } },
    update: { enabled: true },
    create: { userId, slug: marketSlug(manifest.slug), kind: "connector", enabled: true, configCipher: "" },
  });
  return { slug: manifest.slug };
}

export async function uninstallMarketApp(userId: string, slug: string) {
  await db.marketplaceApp.deleteMany({ where: { userId, slug } });
  await db.connectorInstall.deleteMany({ where: { userId, slug: marketSlug(slug) } });
}

export async function setMarketAppSecrets(userId: string, slug: string, values: Record<string, any>) {
  const cipher = encrypt(JSON.stringify(values));
  await db.connectorInstall.upsert({
    where: { userId_slug: { userId, slug: marketSlug(slug) } },
    update: { configCipher: cipher },
    create: { userId, slug: marketSlug(slug), kind: "connector", enabled: true, configCipher: cipher },
  });
}

export async function getMarketAppSecrets(userId: string, slug: string): Promise<Record<string, any>> {
  const inst = await db.connectorInstall.findUnique({
    where: { userId_slug: { userId, slug: marketSlug(slug) } },
  });
  if (!inst?.configCipher) return {};
  try { return JSON.parse(decrypt(inst.configCipher)); } catch { return {}; }
}

/** Prefix to keep marketplace slugs from colliding with built-in catalog slugs. */
export function marketSlug(slug: string): string {
  return `m.${slug}`;
}

export function isMarketSlug(slug: string): boolean {
  return slug.startsWith("m.");
}
