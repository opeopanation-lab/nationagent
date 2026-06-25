import { cookies } from "next/headers";
import { SignJWT, jwtVerify } from "jose";
import { db } from "./db";
import { env } from "./env";
import { UnauthorizedError } from "./errors";
import { setUser as setSentryUser } from "./observability";

const SECRET = new TextEncoder().encode(env.AUTH_SECRET);
const COOKIE = "na_session";
const SESSION_TTL_DAYS = 7;
const REFRESH_THRESHOLD_DAYS = 1; // refresh cookie when <1 day remains

export async function signSession(userId: string) {
  return await new SignJWT({ uid: userId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_DAYS}d`)
    .sign(SECRET);
}

export async function setSessionCookie(token: string) {
  cookies().set(COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * SESSION_TTL_DAYS,
  });
}

export async function clearSession() {
  cookies().delete(COOKIE);
}

export async function getCurrentUser() {
  const token = cookies().get(COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, SECRET);
    const uid = payload.uid as string;
    const exp = payload.exp as number | undefined;
    if (!uid) return null;
    const user = await db.user.findUnique({ where: { id: uid } });
    if (!user) return null;

    // Sliding refresh: if close to expiry, mint new token
    if (exp) {
      const secondsLeft = exp - Math.floor(Date.now() / 1000);
      if (secondsLeft < REFRESH_THRESHOLD_DAYS * 24 * 60 * 60) {
        const fresh = await signSession(user.id);
        await setSessionCookie(fresh);
      }
    }
    return user;
  } catch {
    return null;
  }
}

export async function requireUser() {
  const u = await getCurrentUser();
  if (!u) throw new UnauthorizedError();
  // Tag Sentry scope so unhandled errors carry user context (email never sent)
  setSentryUser({ id: u.id });
  return u;
}
