// Short-lived single-use tokens for email verification + password reset.
// The raw token is generated at random and never stored. We persist only
// SHA-256(token) so a database leak can't be used to forge actions.
import crypto from "crypto";
import { db } from "./db";

export type TokenPurpose = "verify_email" | "reset_password";

function hashToken(raw: string): string {
  return crypto.createHash("sha256").update(raw).digest("hex");
}

function newRaw(): string {
  // 32 random bytes, base64url — opaque to the recipient
  return crypto.randomBytes(32).toString("base64").replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_");
}

const TTL_MS: Record<TokenPurpose, number> = {
  verify_email: 24 * 60 * 60 * 1000,   // 24h
  reset_password: 60 * 60 * 1000,      //  1h
};

/** Issue a fresh token. Invalidates any prior unused token for the same (user, purpose). */
export async function issueToken(userId: string, purpose: TokenPurpose): Promise<string> {
  // Burn previous unused tokens of the same purpose so old links can't race
  await db.authToken.deleteMany({ where: { userId, purpose, usedAt: null } });
  const raw = newRaw();
  await db.authToken.create({
    data: {
      userId,
      purpose,
      tokenHash: hashToken(raw),
      expiresAt: new Date(Date.now() + TTL_MS[purpose]),
    },
  });
  return raw;
}

/** Validate + consume a token. Returns the userId if the token is fresh, unused, and matches. */
export async function consumeToken(raw: string, purpose: TokenPurpose): Promise<string | null> {
  if (!raw || typeof raw !== "string") return null;
  const tokenHash = hashToken(raw);
  const row = await db.authToken.findUnique({ where: { tokenHash } });
  if (!row) return null;
  if (row.purpose !== purpose) return null;
  if (row.usedAt) return null;
  if (row.expiresAt.getTime() < Date.now()) return null;
  // Mark as used (single-use)
  await db.authToken.update({ where: { id: row.id }, data: { usedAt: new Date() } });
  return row.userId;
}

/** Periodically drop expired/used rows. Called from the scheduler. */
export async function purgeStaleTokens(): Promise<number> {
  const r = await db.authToken.deleteMany({
    where: { OR: [{ expiresAt: { lt: new Date() } }, { usedAt: { not: null } }] },
  });
  return r.count;
}
