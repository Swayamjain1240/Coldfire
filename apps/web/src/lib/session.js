import crypto from "node:crypto";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { prisma } from "@coldfire/db";
import { SESSION_COOKIE, SESSION_TTL_SECONDS } from "@coldfire/core";

export const PUBLIC_USER_SELECT = Object.freeze({
  id: true,
  name: true,
  email: true,
  role: true,
  createdAt: true,
});

function isProd() {
  return process.env.NODE_ENV === "production";
}

function hashToken(token) {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function generateToken() {
  return crypto.randomBytes(32).toString("base64url");
}

function cookieOptions(maxAge) {
  return {
    httpOnly: true,
    secure: isProd(),
    sameSite: "lax",
    path: "/",
    maxAge,
  };
}

// Create a session row. Returns the raw token (cookie value). Only the hash is stored.
export async function createSession(userId, db = prisma) {
  const token = generateToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);
  await db.session.create({
    data: { userId, tokenHash: hashToken(token), expiresAt },
  });
  return { token, expiresAt };
}

// Validate a raw token. Returns the public user or null. Deletes expired sessions.
export async function getSessionUserByToken(token) {
  if (!token || typeof token !== "string" || token.length < 20 || token.length > 200) {
    return null;
  }
  const session = await prisma.session.findUnique({
    where: { tokenHash: hashToken(token) },
    select: {
      id: true,
      expiresAt: true,
      user: { select: PUBLIC_USER_SELECT },
    },
  });
  if (!session) return null;
  if (session.expiresAt.getTime() <= Date.now()) {
    await prisma.session.deleteMany({ where: { id: session.id } }).catch(() => {});
    return null;
  }
  return session.user;
}

export async function destroySessionByToken(token) {
  if (!token) return;
  await prisma.session.deleteMany({ where: { tokenHash: hashToken(token) } });
}

export async function setSessionCookie(token) {
  const store = await cookies();
  store.set(SESSION_COOKIE, token, cookieOptions(SESSION_TTL_SECONDS));
}

export async function clearSessionCookie() {
  const store = await cookies();
  store.set(SESSION_COOKIE, "", cookieOptions(0));
}

// For server components and pages.
export async function getCurrentUser() {
  const store = await cookies();
  return getSessionUserByToken(store.get(SESSION_COOKIE)?.value);
}

// Redirects to sign in when there is no valid session.
export async function requireUser() {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  return user;
}
