// Double-submit cookie CSRF protection.
import crypto from "crypto";
import { cookies } from "next/headers";
import { ForbiddenError } from "./errors";

const COOKIE = "na_csrf";

export function getOrCreateCsrfToken(): string {
  const store = cookies();
  const existing = store.get(COOKIE)?.value;
  if (existing && /^[a-f0-9]{64}$/.test(existing)) return existing;
  const token = crypto.randomBytes(32).toString("hex");
  store.set(COOKIE, token, {
    httpOnly: false, // readable by client so it can echo in header
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 30,
  });
  return token;
}

export function verifyCsrf(req: Request): void {
  // Only enforce for state-changing methods
  const method = req.method.toUpperCase();
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(method)) return;

  const cookieHeader = req.headers.get("cookie") || "";
  const match = cookieHeader.match(new RegExp(`${COOKIE}=([a-f0-9]{64})`));
  const cookieToken = match?.[1];
  const headerToken = req.headers.get("x-csrf-token");

  if (!cookieToken || !headerToken) {
    throw new ForbiddenError("Missing CSRF token");
  }
  // Constant-time compare
  if (
    cookieToken.length !== headerToken.length ||
    !crypto.timingSafeEqual(Buffer.from(cookieToken), Buffer.from(headerToken))
  ) {
    throw new ForbiddenError("Invalid CSRF token");
  }
}
