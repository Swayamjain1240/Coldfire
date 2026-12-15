import { CSRF_COOKIE, CSRF_HEADER } from "@coldfire/core/constants";

// Readable CSRF cookie (double submit). The session cookie stays HttpOnly.
function readCookie(name) {
  const prefix = `${name}=`;
  const found = document.cookie
    .split("; ")
    .find((part) => part.startsWith(prefix));
  return found ? decodeURIComponent(found.slice(prefix.length)) : "";
}

function csrfHeaders() {
  const headers = { Accept: "application/json" };
  const token = readCookie(CSRF_COOKIE);
  if (token) headers[CSRF_HEADER] = token;
  return headers;
}

async function parseResponse(response) {
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (payload && typeof payload === "object" && typeof payload.ok === "boolean") {
    return payload;
  }
  return {
    ok: false,
    error: { code: "UNEXPECTED", message: "Unexpected server response. Try again." },
  };
}

const NETWORK_ERROR = {
  ok: false,
  error: { code: "NETWORK", message: "Network error. Check your connection and try again." },
};

// One fetch helper for client forms. Same-origin only, JSON only, CSRF header on writes.
export async function apiRequest(path, { method = "GET", body } = {}) {
  const headers = csrfHeaders();
  if (body !== undefined) headers["Content-Type"] = "application/json";

  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      credentials: "same-origin",
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch {
    return NETWORK_ERROR;
  }
  return parseResponse(response);
}

// Multipart upload (for the resume PDF). CSRF header only; the browser sets the content type.
export async function apiUpload(path, formData, method = "POST") {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: csrfHeaders(),
      credentials: "same-origin",
      body: formData,
    });
  } catch {
    return NETWORK_ERROR;
  }
  return parseResponse(response);
}
