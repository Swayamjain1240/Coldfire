# ADR 0001: Security and Quality Baseline

- Status: accepted
- Date: 2026-12-15

## Context

Coldfire sends real mail to real people and holds personal data (names, email addresses, resumes, replies). The project is at the design stage. We need one baseline that every later phase follows.

## Decisions

1. **Auth:** cookie session with an opaque random token, stored hashed in the database. Cookie is `HttpOnly`, `Secure` in production, `SameSite=Lax`. Passwords use Argon2id.
2. **CSRF:** `SameSite` cookie plus a double-submit CSRF token and `Origin` check on state-changing routes.
3. **Access control:** every query filters by session user id. Roles: `user`, `admin`. Admin routes re-check the role on the server.
4. **API format:** success `{ ok: true, data }`; error `{ ok: false, error: { code, message, fields? } }`. No stack traces or provider errors in responses.
5. **CORS:** same-origin by default. Allow list is only `APP_URL`. No wildcard.
6. **Headers:** CSP, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`, HSTS in production.
7. **Input validation:** zod schemas shared by forms and routes. Uploads: PDF only, max 2 MB, private bucket.
8. **AI output:** plain text only. No HTML render. Output validated by schema and length checks. Prompt treats contact data as data, not instructions.
9. **Secrets:** server env only. `.env` never committed. New external APIs are announced before use.
10. **Tests and commits:** focused test per feature, then inspect diff, commit, push. One phase gets 2-3 commits.
11. **One-viewport rule:** authenticated screens never scroll the page. Long content uses wizards, pagination, tabs or separate routes.

## Alternatives considered

- **JWT in local storage:** rejected. It is exposed to XSS and hard to revoke. Server-side sessions are simple and easy to revoke.
- **NextAuth/Auth.js default:** possible later for Google login, but the core session model stays server-side.
- **Rich HTML mail from AI:** rejected for now. Plain text is safer and has better inbox placement.

## Consequences

- The web app needs one session lookup per request. Acceptable for this scale.
- Plain text mail limits styling. That is fine for cold outreach.
- Every new route must use the shared response helper, validator and guard. A reviewer can check the audit checklist.
