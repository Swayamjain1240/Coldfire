// One response format for all API routes.
// Success: { ok: true, data }
// Error:   { ok: false, error: { code, message, fields? } }

export const ERROR_CODES = Object.freeze({
  VALIDATION_FAILED: "VALIDATION_FAILED",
  UNAUTHENTICATED: "UNAUTHENTICATED",
  FORBIDDEN: "FORBIDDEN",
  NOT_FOUND: "NOT_FOUND",
  CONFLICT: "CONFLICT",
  CSRF_FAILED: "CSRF_FAILED",
  CORS_BLOCKED: "CORS_BLOCKED",
  RATE_LIMITED: "RATE_LIMITED",
  PAYLOAD_TOO_LARGE: "PAYLOAD_TOO_LARGE",
  INTERNAL: "INTERNAL",
  SERVICE_UNAVAILABLE: "SERVICE_UNAVAILABLE",
});

const STATUS_BY_CODE = Object.freeze({
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  CSRF_FAILED: 403,
  CORS_BLOCKED: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  PAYLOAD_TOO_LARGE: 413,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  SERVICE_UNAVAILABLE: 503,
});

export function statusForCode(code) {
  return STATUS_BY_CODE[code] ?? 500;
}

export class AppError extends Error {
  constructor(code, message, { fields, headers } = {}) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.fields = fields;
    this.headers = headers ?? {};
  }
}

export function ok(data, init = {}) {
  return Response.json({ ok: true, data }, { status: 200, ...init });
}

export function created(data, init = {}) {
  return Response.json({ ok: true, data }, { status: 201, ...init });
}

export function fail(code, message, { fields, headers } = {}) {
  const error = { code, message };
  if (fields) error.fields = fields;
  return Response.json(
    { ok: false, error },
    { status: statusForCode(code), headers: headers ?? {} },
  );
}

// Convert one zod error into { field: message }.
export function fieldsFromZod(error) {
  const fields = {};
  for (const issue of error.issues ?? []) {
    const key = Array.isArray(issue.path) ? issue.path.join(".") : "";
    if (key && !fields[key]) fields[key] = issue.message;
  }
  return fields;
}
