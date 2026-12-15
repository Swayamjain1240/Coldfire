import {
  AppError,
  ERROR_CODES,
  SESSION_COOKIE,
  fail,
} from "@coldfire/core";
import { getEnv } from "./env";
import { verifyCsrf } from "./csrf";
import { getSessionUserByToken } from "./session";
import { rateLimit, rateLimitHeaders } from "./rate-limit";

const MUTATION_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const MAX_JSON_BYTES = 16 * 1024;

// Wrap API route handlers: env check, CSRF, auth, rate limit, error format.
export function route(handler, options = {}) {
  const { auth = "none", csrf = false, rateLimits } = options;

  return async (request, context) => {
    try {
      const env = getEnv();

      if (csrf && MUTATION_METHODS.has(request.method)) {
        verifyCsrf(request, env);
      }

      let user = null;
      if (auth !== "none") {
        const token = request.cookies.get(SESSION_COOKIE)?.value;
        user = await getSessionUserByToken(token);
        if (!user && auth === "required") {
          throw new AppError(ERROR_CODES.UNAUTHENTICATED, "Sign in to continue.");
        }
      }

      if (rateLimits) {
        const specs =
          typeof rateLimits === "function" ? rateLimits(request, { user, env }) : rateLimits;
        for (const spec of specs) {
          const result = await rateLimit(spec);
          if (!result.allowed) {
            throw new AppError(
              ERROR_CODES.RATE_LIMITED,
              "Too many requests. Wait a moment and try again.",
              { headers: rateLimitHeaders(result) },
            );
          }
        }
      }

      return await handler(request, { user, env, ...(context ?? {}) });
    } catch (error) {
      if (error instanceof AppError) {
        return fail(error.code, error.message, {
          fields: error.fields,
          headers: error.headers,
        });
      }
      const code = error?.code ?? "unknown";
      if (process.env.NODE_ENV !== "production") {
        console.error("api_error", code, error?.message);
      } else {
        console.error("api_error", code);
      }
      return fail(ERROR_CODES.INTERNAL, "Something went wrong. Try again.");
    }
  };
}

// Read a JSON body with a content-type check and a size cap.
export async function readJson(request, { maxBytes = MAX_JSON_BYTES } = {}) {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();
  if (!contentType.startsWith("application/json")) {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Send a JSON request body.");
  }

  const declared = Number(request.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new AppError(ERROR_CODES.PAYLOAD_TOO_LARGE, "Request body is too large.");
  }

  const raw = await request.text();
  if (new TextEncoder().encode(raw).length > maxBytes) {
    throw new AppError(ERROR_CODES.PAYLOAD_TOO_LARGE, "Request body is too large.");
  }
  if (!raw) {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Request body is empty.");
  }

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Request body is not valid JSON.");
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new AppError(ERROR_CODES.VALIDATION_FAILED, "Request body must be a JSON object.");
  }
  return parsed;
}
