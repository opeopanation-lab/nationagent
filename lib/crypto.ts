// AES-256-GCM at-rest encryption for secrets. Key derived from AUTH_SECRET via HKDF.
import crypto from "crypto";
import { env } from "./env";

const KEY = crypto
  .createHash("sha256")
  .update("nationagent.v1." + env.AUTH_SECRET)
  .digest();

export function encrypt(plain: string): string {
  if (typeof plain !== "string") throw new Error("encrypt: input must be string");
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", KEY, iv);
  const enc = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, enc]).toString("base64");
}

export function decrypt(b64: string): string {
  if (!b64) return "";
  const buf = Buffer.from(b64, "base64");
  if (buf.length < 28) throw new Error("decrypt: ciphertext too short");
  const iv = buf.subarray(0, 12);
  const tag = buf.subarray(12, 28);
  const data = buf.subarray(28);
  const decipher = crypto.createDecipheriv("aes-256-gcm", KEY, iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8");
}

export function safeDecrypt(b64: string): string | null {
  try { return decrypt(b64); } catch { return null; }
}
