import { describe, it, expect } from "vitest";
import { encrypt, decrypt, safeDecrypt } from "@/lib/crypto";

describe("crypto", () => {
  it("round-trips a plain string", () => {
    const plain = "hello world";
    const enc = encrypt(plain);
    expect(enc).not.toBe(plain);
    expect(decrypt(enc)).toBe(plain);
  });

  it("produces a different ciphertext each time (unique IV)", () => {
    expect(encrypt("same")).not.toBe(encrypt("same"));
  });

  it("handles unicode", () => {
    const s = "🚀 Lagos Ω naïve résumé";
    expect(decrypt(encrypt(s))).toBe(s);
  });

  it("handles empty string", () => {
    expect(decrypt(encrypt(""))).toBe("");
  });

  it("handles long payload", () => {
    const s = "x".repeat(50_000);
    expect(decrypt(encrypt(s))).toBe(s);
  });

  it("throws on tampered ciphertext", () => {
    const enc = encrypt("secret");
    // Flip bytes inside the payload (after IV + tag)
    const buf = Buffer.from(enc, "base64");
    buf[buf.length - 1] = buf[buf.length - 1] ^ 0xff;
    expect(() => decrypt(buf.toString("base64"))).toThrow();
  });

  it("throws on too-short input", () => {
    expect(() => decrypt("YWI=")).toThrow();
  });

  it("safeDecrypt returns null on bad input instead of throwing", () => {
    expect(safeDecrypt("not-real-base64-data!!!")).toBeNull();
    expect(safeDecrypt("")).toBe("");
  });

  it("rejects non-string input to encrypt", () => {
    expect(() => encrypt(undefined as any)).toThrow();
    expect(() => encrypt(null as any)).toThrow();
    expect(() => encrypt(123 as any)).toThrow();
  });
});
