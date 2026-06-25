// Generic OAuth 2.0 (authorization code + PKCE for public-ish flows).
// One config per supported provider. Tokens are encrypted at rest.

import crypto from "crypto";
import { cookies } from "next/headers";
import { db } from "./db";
import { encrypt, decrypt, safeDecrypt } from "./crypto";
import { env } from "./env";
import { logger } from "./logger";

export interface OAuthProvider {
  /** Catalog slug this provider belongs to. */
  slug: string;
  authUrl: string;
  tokenUrl: string;
  /** Optional URL to fetch identity (verifies the token & fills accountLabel). */
  userInfoUrl?: string;
  scope: string;
  clientId(): string | undefined;
  clientSecret(): string | undefined;
  /** Whether to send credentials in body vs. Basic header for token exchange. */
  authStyle?: "header" | "body";
  /** Extra params to add to the authorize URL. */
  extraAuthParams?: Record<string, string>;
  /** Extract a label like "@alice" from the userInfo response. */
  pickLabel?: (userInfo: any) => string | undefined;
  pickAccountId?: (userInfo: any) => string | undefined;
  /** Use PKCE flow. Default: true. */
  usePkce?: boolean;
}

export const OAUTH_PROVIDERS: Record<string, OAuthProvider> = {
  github: {
    slug: "github",
    authUrl: "https://github.com/login/oauth/authorize",
    tokenUrl: "https://github.com/login/oauth/access_token",
    userInfoUrl: "https://api.github.com/user",
    scope: "repo read:user",
    clientId: () => env.GITHUB_OAUTH_CLIENT_ID,
    clientSecret: () => env.GITHUB_OAUTH_CLIENT_SECRET,
    authStyle: "body",
    pickLabel: (u) => u?.login ? `@${u.login}` : undefined,
    pickAccountId: (u) => u?.id?.toString(),
    usePkce: false, // GitHub does not require PKCE for confidential clients
  },
  slack: {
    slug: "slack",
    authUrl: "https://slack.com/oauth/v2/authorize",
    tokenUrl: "https://slack.com/api/oauth.v2.access",
    scope: "chat:write,channels:read,users:read",
    clientId: () => env.SLACK_OAUTH_CLIENT_ID,
    clientSecret: () => env.SLACK_OAUTH_CLIENT_SECRET,
    authStyle: "body",
    pickLabel: (u) => u?.team?.name ? `Slack: ${u.team.name}` : u?.authed_user?.id,
    pickAccountId: (u) => u?.team?.id || u?.authed_user?.id,
    usePkce: false,
  },
  google: {
    slug: "google",
    authUrl: "https://accounts.google.com/o/oauth2/v2/auth",
    tokenUrl: "https://oauth2.googleapis.com/token",
    userInfoUrl: "https://www.googleapis.com/oauth2/v3/userinfo",
    scope: [
      "openid", "email", "profile",
      "https://www.googleapis.com/auth/calendar.readonly",
      "https://www.googleapis.com/auth/gmail.send",
    ].join(" "),
    clientId: () => env.GOOGLE_OAUTH_CLIENT_ID,
    clientSecret: () => env.GOOGLE_OAUTH_CLIENT_SECRET,
    authStyle: "body",
    extraAuthParams: { access_type: "offline", prompt: "consent" },
    pickLabel: (u) => u?.email,
    pickAccountId: (u) => u?.sub,
    usePkce: true,
  },
  notion: {
    slug: "notion",
    authUrl: "https://api.notion.com/v1/oauth/authorize",
    tokenUrl: "https://api.notion.com/v1/oauth/token",
    scope: "",                       // Notion uses workspace selection, not scope strings
    clientId: () => env.NOTION_OAUTH_CLIENT_ID,
    clientSecret: () => env.NOTION_OAUTH_CLIENT_SECRET,
    authStyle: "header",             // Notion REQUIRES Basic auth on token exchange
    extraAuthParams: { owner: "user" },
    pickLabel: (tok) => tok?.workspace_name ? `Notion: ${tok.workspace_name}` : tok?.owner?.user?.name,
    pickAccountId: (tok) => tok?.bot_id || tok?.workspace_id,
    usePkce: false,
  },
  linear: {
    slug: "linear",
    authUrl: "https://linear.app/oauth/authorize",
    tokenUrl: "https://api.linear.app/oauth/token",
    userInfoUrl: "https://api.linear.app/graphql",  // we POST a small viewer query in completeAuth
    scope: "read,write",
    clientId: () => env.LINEAR_OAUTH_CLIENT_ID,
    clientSecret: () => env.LINEAR_OAUTH_CLIENT_SECRET,
    authStyle: "body",
    extraAuthParams: { prompt: "consent" },
    pickLabel: (u) => u?.viewer?.email || u?.viewer?.name,
    pickAccountId: (u) => u?.viewer?.id,
    usePkce: false,
  },
  spotify: {
    slug: "spotify",
    authUrl: "https://accounts.spotify.com/authorize",
    tokenUrl: "https://accounts.spotify.com/api/token",
    userInfoUrl: "https://api.spotify.com/v1/me",
    scope: "user-read-email user-read-private user-read-playback-state user-modify-playback-state playlist-read-private",
    clientId: () => env.SPOTIFY_OAUTH_CLIENT_ID,
    clientSecret: () => env.SPOTIFY_OAUTH_CLIENT_SECRET,
    authStyle: "header",
    pickLabel: (u) => u?.display_name ? `Spotify: ${u.display_name}` : u?.email,
    pickAccountId: (u) => u?.id,
    usePkce: true,
  },
};

export function isOAuthConfigured(slug: string): boolean {
  const p = OAUTH_PROVIDERS[slug];
  return !!(p && p.clientId() && p.clientSecret());
}

export function listConfiguredOAuthSlugs(): string[] {
  return Object.keys(OAUTH_PROVIDERS).filter(isOAuthConfigured);
}

function base64url(buf: Buffer): string {
  return buf.toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

/** Build the redirect URI from the incoming request. */
export function redirectUri(req: Request, slug: string): string {
  if (env.PUBLIC_URL) return `${env.PUBLIC_URL.replace(/\/$/, "")}/api/oauth/${slug}/callback`;
  const url = new URL(req.url);
  return `${url.origin}/api/oauth/${slug}/callback`;
}

/** Begin the OAuth authorize flow. Sets a signed state cookie + (optional) PKCE verifier. */
export async function beginAuth(req: Request, slug: string, userId: string): Promise<string> {
  const provider = OAUTH_PROVIDERS[slug];
  if (!provider) throw new Error(`Unknown OAuth provider: ${slug}`);
  const clientId = provider.clientId();
  if (!clientId) throw new Error(`OAuth not configured for ${slug}`);

  const state = base64url(crypto.randomBytes(24));
  const verifier = provider.usePkce !== false ? base64url(crypto.randomBytes(32)) : "";
  const challenge = verifier
    ? base64url(crypto.createHash("sha256").update(verifier).digest())
    : "";

  // Persist state in a short-lived cookie containing { state, userId, slug, verifier }
  const payload = JSON.stringify({ state, userId, slug, verifier, ts: Date.now() });
  cookies().set("na_oauth", encrypt(payload), {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    path: "/",
    maxAge: 600, // 10 minutes
  });

  const params = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri(req, slug),
    response_type: "code",
    scope: provider.scope,
    state,
    ...(provider.extraAuthParams || {}),
  });
  if (verifier) {
    params.set("code_challenge", challenge);
    params.set("code_challenge_method", "S256");
  }
  return `${provider.authUrl}?${params.toString()}`;
}

interface CallbackContext { state: string; userId: string; slug: string; verifier: string; }

export function readOAuthCookie(): CallbackContext | null {
  const raw = cookies().get("na_oauth")?.value;
  if (!raw) return null;
  const dec = safeDecrypt(raw);
  if (!dec) return null;
  try {
    const j = JSON.parse(dec);
    if (Date.now() - j.ts > 10 * 60 * 1000) return null;
    return j;
  } catch { return null; }
}

export function clearOAuthCookie() {
  cookies().delete("na_oauth");
}

/** Exchange a code for tokens, persist, fetch user info, return the saved row. */
export async function completeAuth(req: Request, slug: string, code: string, ctx: CallbackContext) {
  const provider = OAUTH_PROVIDERS[slug];
  if (!provider) throw new Error(`Unknown OAuth provider: ${slug}`);
  const clientId = provider.clientId();
  const clientSecret = provider.clientSecret();
  if (!clientId || !clientSecret) throw new Error(`OAuth not configured for ${slug}`);

  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri(req, slug),
  });
  const headers: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
    accept: "application/json",
  };
  if (provider.authStyle === "header") {
    headers.authorization = "Basic " + Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
  } else {
    body.set("client_id", clientId);
    body.set("client_secret", clientSecret);
  }
  if (ctx.verifier) body.set("code_verifier", ctx.verifier);

  const res = await fetch(provider.tokenUrl, { method: "POST", headers, body });
  const text = await res.text();
  let tok: any;
  try { tok = JSON.parse(text); } catch { throw new Error(`Token exchange returned non-JSON: ${text.slice(0, 200)}`); }
  if (!res.ok || tok.error) {
    throw new Error(`Token exchange failed: ${tok.error || res.status} ${tok.error_description || ""}`);
  }
  // Slack puts the user token under authed_user; the bot token is the top-level access_token.
  // For our send-as-user use case we prefer authed_user.access_token.
  const accessToken = tok.authed_user?.access_token || tok.access_token;
  if (!accessToken) throw new Error("No access_token in token response");

  let userInfo: any = null;
  if (provider.userInfoUrl) {
    try {
      // Linear's userInfo is a GraphQL POST, not a GET
      if (slug === "linear") {
        const r = await fetch(provider.userInfoUrl, {
          method: "POST",
          headers: { authorization: `Bearer ${accessToken}`, "content-type": "application/json", "user-agent": "NationAgent" },
          body: JSON.stringify({ query: "{ viewer { id email name } }" }),
        });
        if (r.ok) userInfo = (await r.json()).data;
      } else {
        const r = await fetch(provider.userInfoUrl, {
          headers: { authorization: `Bearer ${accessToken}`, "user-agent": "NationAgent" },
        });
        if (r.ok) userInfo = await r.json();
      }
    } catch (e) {
      logger.warn({ err: e, slug }, "Failed to fetch userInfo");
    }
  }
  // Slack + Notion don't need a separate userInfo endpoint; the token response itself carries it.
  if (!userInfo && (slug === "slack" || slug === "notion")) userInfo = tok;

  const expiresAt = tok.expires_in ? new Date(Date.now() + tok.expires_in * 1000) : null;
  const saved = await db.oAuthAccount.upsert({
    where: { userId_slug: { userId: ctx.userId, slug } },
    create: {
      userId: ctx.userId,
      slug,
      providerAccountId: provider.pickAccountId?.(userInfo) || null,
      accountLabel: provider.pickLabel?.(userInfo) || null,
      scope: tok.scope || provider.scope,
      accessTokenCipher: encrypt(accessToken),
      refreshTokenCipher: tok.refresh_token ? encrypt(tok.refresh_token) : "",
      expiresAt,
    },
    update: {
      providerAccountId: provider.pickAccountId?.(userInfo) || undefined,
      accountLabel: provider.pickLabel?.(userInfo) || undefined,
      scope: tok.scope || provider.scope,
      accessTokenCipher: encrypt(accessToken),
      refreshTokenCipher: tok.refresh_token ? encrypt(tok.refresh_token) : "",
      expiresAt,
    },
  });

  // Mark the connector as installed so it shows up in the App Store immediately
  const { getEntry } = await import("./catalog");
  const entry = getEntry(slug);
  if (entry) {
    await db.connectorInstall.upsert({
      where: { userId_slug: { userId: ctx.userId, slug } },
      create: { userId: ctx.userId, slug, kind: entry.kind, enabled: true, configCipher: "" },
      update: { enabled: true },
    });
  }
  logger.info({ userId: ctx.userId, slug, label: saved.accountLabel }, "OAuth connected");
  return saved;
}

/** Refresh an expired access token using the refresh_token if present. */
async function refreshIfNeeded(userId: string, slug: string) {
  const row = await db.oAuthAccount.findUnique({ where: { userId_slug: { userId, slug } } });
  if (!row) return null;
  const provider = OAUTH_PROVIDERS[slug];
  if (!provider) return row;
  const ttlMs = row.expiresAt ? row.expiresAt.getTime() - Date.now() : Infinity;
  if (ttlMs > 60_000) return row;
  if (!row.refreshTokenCipher) return row; // can't refresh, hope the token still works

  const refresh = safeDecrypt(row.refreshTokenCipher);
  if (!refresh) return row;
  const clientId = provider.clientId();
  const clientSecret = provider.clientSecret();
  if (!clientId || !clientSecret) return row;

  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refresh,
    client_id: clientId,
    client_secret: clientSecret,
  });
  try {
    const r = await fetch(provider.tokenUrl, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
      body,
    });
    const j = await r.json();
    if (!r.ok || j.error || !j.access_token) {
      logger.warn({ slug, err: j }, "Refresh failed");
      return row;
    }
    const expiresAt = j.expires_in ? new Date(Date.now() + j.expires_in * 1000) : null;
    return await db.oAuthAccount.update({
      where: { id: row.id },
      data: {
        accessTokenCipher: encrypt(j.access_token),
        refreshTokenCipher: j.refresh_token ? encrypt(j.refresh_token) : row.refreshTokenCipher,
        expiresAt,
      },
    });
  } catch (e) {
    logger.warn({ slug, err: e }, "Refresh threw");
    return row;
  }
}

/** Get a usable access token for (user, slug). Refreshes if near expiry. */
export async function getAccessToken(userId: string, slug: string): Promise<{ token: string; account: any } | null> {
  const row = await refreshIfNeeded(userId, slug);
  if (!row) return null;
  const token = safeDecrypt(row.accessTokenCipher);
  if (!token) return null;
  return { token, account: { providerAccountId: row.providerAccountId, label: row.accountLabel, scope: row.scope } };
}

export async function disconnect(userId: string, slug: string) {
  await db.oAuthAccount.deleteMany({ where: { userId, slug } });
}

/** Return public-safe summary used by the UI. */
export async function listForUser(userId: string) {
  const rows = await db.oAuthAccount.findMany({ where: { userId } });
  return rows.map((r) => ({
    slug: r.slug,
    label: r.accountLabel,
    providerAccountId: r.providerAccountId,
    scope: r.scope,
    expiresAt: r.expiresAt,
    connectedAt: r.createdAt,
  }));
}
