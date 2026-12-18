import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { CSRF_COOKIE, SESSION_COOKIE } from "@coldfire/core";

// Next.js 16 Proxy (the old "middleware").
// Optimistic checks only: real session validation happens in layouts and API routes.

const PROTECTED_PREFIXES = ["/dashboard", "/profile", "/campaigns", "/replies", "/domain", "/account"];
const CSRF_TTL_SECONDS = 60 * 60 * 24 * 7;
const ALLOWED_METHODS = "GET, POST, PUT, PATCH, DELETE, OPTIONS";
const ALLOWED_HEADERS = "Content-Type, X-CSRF-Token";

function isProd() {
  return process.env.NODE_ENV === "production";
}

function appOrigin() {
  try {
    return new URL(process.env.APP_URL ?? "").origin;
  } catch {
    return null;
  }
}

function jsonError(code, message, status) {
  return NextResponse.json({ ok: false, error: { code, message } }, { status });
}

function handleApi(request) {
  const origin = request.headers.get("origin");
  const allowed = appOrigin();

  if (origin) {
    if (!allowed || origin !== allowed) {
      return jsonError("CORS_BLOCKED", "Origin not allowed.", 403);
    }
    const response =
      request.method === "OPTIONS"
        ? new NextResponse(null, { status: 204 })
        : NextResponse.next();
    response.headers.set("Access-Control-Allow-Origin", origin);
    response.headers.set("Vary", "Origin");
    response.headers.set("Access-Control-Allow-Credentials", "true");
    response.headers.set("Access-Control-Allow-Methods", ALLOWED_METHODS);
    response.headers.set("Access-Control-Allow-Headers", ALLOWED_HEADERS);
    response.headers.set("Access-Control-Max-Age", "600");
    return response;
  }

  return NextResponse.next();
}

function handlePage(request) {
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = !isProd();
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    `style-src 'self' ${dev ? "'unsafe-inline'" : `'nonce-${nonce}'`}`,
    "img-src 'self' blob: data:",
    "font-src 'self'",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  const { pathname } = request.nextUrl;
  const hasSession = Boolean(request.cookies.get(SESSION_COOKIE)?.value);
  const isProtected =
    PROTECTED_PREFIXES.some((prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)) ||
    pathname === "/";

  if (!hasSession && isProtected && pathname !== "/") {
    const url = request.nextUrl.clone();
    url.pathname = "/signin";
    url.search = "";
    const redirect = NextResponse.redirect(url, 303);
    redirect.headers.set("Content-Security-Policy", csp);
    return redirect;
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);

  if (!request.cookies.get(CSRF_COOKIE)?.value) {
    response.cookies.set(CSRF_COOKIE, crypto.randomBytes(32).toString("base64url"), {
      httpOnly: false,
      secure: isProd(),
      sameSite: "lax",
      path: "/",
      maxAge: CSRF_TTL_SECONDS,
    });
  }

  return response;
}

export function proxy(request) {
  if (request.nextUrl.pathname.startsWith("/api")) {
    return handleApi(request);
  }
  return handlePage(request);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
