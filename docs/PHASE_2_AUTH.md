# Phase 2: Database, app skeleton and auth

Phase 2 goal: real accounts, protected screens, safe database schema, and the security baseline enforced in code.

## What is in place

- Postgres schema + first migration (`packages/db/prisma`): users, sessions, sender profiles, campaigns, contacts, messages, events, suppression list, mailboxes, audit logs.
- Shared core rules (`packages/core`): message state machine, constants, zod validators, fixed API response format.
- Auth API: signup, signin, signout, me, health.
- Screens: landing page, sign up, sign in, protected app shell with sidebar, dashboard.
- Security: Argon2id passwords, hashed session tokens, session rotation, CSRF double submit, Redis rate limits, strict CORS allow list, security headers, nonce CSP, audit logs.

## API endpoints

| Method | Path | Auth | CSRF | Limit | Purpose |
|---|---|---|---|---|---|
| POST | `/api/auth/signup` | none | yes | 5/hour per IP | Create account + session |
| POST | `/api/auth/signin` | none | yes | 10/15 min per IP + 5/15 min per email | Sign in, rotate session |
| POST | `/api/auth/signout` | optional | yes | none | Delete session, clear cookie |
| GET | `/api/auth/me` | required | n/a | 120/min per IP | Current user |
| GET | `/api/health` | none | n/a | 120/min per IP | Web + DB check |

Response shape (always):
- Success: `{ "ok": true, "data": ... }`
- Error: `{ "ok": false, "error": { "code": "...", "message": "...", "fields"?: {...} } }`

Error codes: `VALIDATION_FAILED` 400, `UNAUTHENTICATED` 401, `FORBIDDEN`/`CSRF_FAILED`/`CORS_BLOCKED` 403, `NOT_FOUND` 404, `CONFLICT` 409, `PAYLOAD_TOO_LARGE` 413, `RATE_LIMITED` 429, `INTERNAL` 500, `SERVICE_UNAVAILABLE` 503. Unknown errors return a generic message. Stack traces never reach the client.

## Auth design

- **Password:** Argon2id (19 MiB, 2 passes, 1 lane) via `@node-rs/argon2`. 8-128 chars, must include a letter and a number. Never logged, never returned.
- **Session cookie:** `coldfire_session`. HttpOnly, SameSite=Lax, Secure in production, 7 days, path `/`. Value is a random 32-byte token. Only its SHA-256 hash is stored in `Session.tokenHash`.
- **Rotation:** sign in deletes the old session for this browser and creates a new token. Sign out deletes the row and clears the cookie. Expired sessions are deleted on use and on sign in.
- **Timing:** unknown email runs a dummy Argon2id verify, so response time does not reveal registered emails. Sign in errors are always "Email or password is incorrect."
- **CSRF:** state-changing API routes need `X-CSRF-Token` equal to the `coldfire_csrf` cookie (double submit). If an `Origin` header is present, it must equal `APP_URL`. The csrf cookie is set by the proxy and read by client JS. The session cookie stays HttpOnly.
- **Route protection:** `src/proxy.js` (Next 16 proxy, old middleware) redirects signed-out visitors of `/dashboard`, `/profile`, `/campaigns`, `/replies` to `/signin`. This is only an optimistic cookie check. The real check is `requireUser()` in the `(app)` layout and in each API route.
- **Access control:** every user-scoped query filters by the session user id. Request bodies cannot set `role` (strict zod schema).

## Rate limiting

Fixed window in Redis (`REDIS_URL`), key pattern `rl:<scope>:<hash>:<bucket>`. Per-IP key hashes the IP; per-email key hashes the email (raw values are not stored in Redis).
- Redis down: development uses an in-memory map; production fails closed with 503.
- 429 responses include `Retry-After`, `X-RateLimit-Limit`, `X-RateLimit-Remaining`.

## Headers, CSP and CORS

- `next.config.mjs`: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`, `Cross-Origin-Opener-Policy`, HSTS in production. `X-Powered-By` off.
- API routes: CSP `default-src 'none'; frame-ancestors 'none'; base-uri 'none'` and `Cache-Control: no-store`.
- Pages: nonce-based CSP from `src/proxy.js` (`script-src 'self' 'nonce-...' 'strict-dynamic'`, `style-src` nonce in production, `object-src 'none'`, `frame-ancestors 'none'`). All pages are dynamic (`await connection()` in the root layout) so the nonce is applied to every script.
- CORS: only the `APP_URL` origin is allowed. Any other `Origin` on `/api/*` gets 403 `CORS_BLOCKED`. Preflight `OPTIONS` handled in the proxy.

## Env vars (web)

Validated in `apps/web/src/lib/env.js` at request time. Errors name the bad vars, never print values.
- Required: `APP_URL` (https in production), `DATABASE_URL` (postgres only), `SESSION_SECRET` (32+ random chars, placeholder rejected).
- Required in production: `REDIS_URL` (also validated when set).

## Screens and one-viewport rule

- `/` landing page: marketing page, may scroll.
- `/signup`, `/signin`: centered card, fits one viewport (`h-dvh`).
- `/dashboard`: protected. App shell is `h-dvh overflow-hidden`; sidebar on desktop, compact top bar on mobile. Dashboard content uses compact cards so it fits one viewport; long content later uses tabs, pagination or separate routes.

## Tests

```bash
npm test                 # 21 unit tests: core states/validators/http, env loader, password hashing
npm run smoke:auth       # 37 checks against http://127.0.0.1:3000 (dev server + docker compose up)
```

`smoke:auth` creates test users in the local dev database. Rate limit counters live in Redis for the window duration. To reset them in dev: `docker compose exec redis redis-cli --scan --pattern 'rl:*' | xargs -r docker compose exec redis redis-cli del`.

## Not done in Phase 2

- No sender profile, campaign, cleaner, queue, mailer or AI yet (Phases 3-7).
- Screens were checked by HTTP status and HTML content only. No visual browser check on desktop, tablet or mobile.
- No admin panel yet. The `ADMIN` role exists in the schema only.
