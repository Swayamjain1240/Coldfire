import crypto from "node:crypto";
import { AppError, CSRF_COOKIE, CSRF_HEADER, ERROR_CODES } from "@coldfire/core";

// CSRF protection for cookie-based auth:
// 1. Origin header (when present) must match APP_URL.
// 2. X-CSRF-Token header must equal the coldfire_csrf cookie (double submit).

function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function verifyCsrf(request, env) {
  const origin = request.headers.get("origin");
  if (origin && origin !== env.appOrigin) {
    throw new AppError(ERROR_CODES.CSRF_FAILED, "Security check failed. Reload the page and try again.");
  }
  const headerToken = request.headers.get(CSRF_HEADER);
  const cookieToken = request.cookies.get(CSRF_COOKIE)?.value;
  if (!headerToken || !cookieToken || !safeEqual(headerToken, cookieToken)) {
    throw new AppError(ERROR_CODES.CSRF_FAILED, "Security check failed. Reload the page and try again.");
  }
}

export function generateCsrfToken() {
  return crypto.randomBytes(32).toString("base64url");
}
