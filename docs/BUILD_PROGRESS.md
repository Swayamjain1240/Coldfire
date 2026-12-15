# Coldfire Build Progress

Rule: each phase gets 2-3 meaningful commits, pushed to `main`. Each phase ends with a short wrap-up: what is done, checks run, what could not be checked.

## Phase overview

| Phase | Goal | Status |
|---|---|---|
| 1 | Project setup, accounts list, domain plan | Done (accounts await user) |
| 2 | Database, app skeleton, auth | Done |
| 3 | Sender profile, campaign, import cleaner | Not started |
| 4 | Queue, worker, safety limits (test mode) | Not started |
| 5 | Live sending, webhook, dashboard | Not started |
| 6 | AI writing, checks, preview/approve | Not started |
| 7 | Reply detection, labels, follow-up | Not started |
| 8 | Hardening, DNS gate, warm-up, real test | Not started |

## Phase 1 wrap-up (2026-12-15)

**Done**
- Monorepo root with npm workspaces and scripts (`dev`, `build`, `start`, `worker`, `lint`, `test`, `secrets`).
- `apps/web`: Next.js 16 JavaScript app, Tailwind CSS 4, ESLint, Coldfire landing page.
- `apps/worker`: Node JavaScript placeholder entry.
- `packages/*`: `db`, `core`, `mailer`, `ai` workspace stubs.
- `docker-compose.yml`: local Postgres 16 + Redis 7 bound to `127.0.0.1`.
- `.env.example`: all env names, safe local defaults, no real secrets.
- `docs/PHASE_1_SETUP.md`: local setup steps and account/API key table.
- Security baseline docs and secret scan script.

**Checks**
- `npm install`: pass, 0 vulnerabilities.
- `npm run lint`: pass.
- `npm run build`: pass.
- `npm run dev`, HTTP GET `/`: `200`, title `Coldfire`, on `127.0.0.1:3000`.
- `npm run worker`: placeholder runs, exit 0.
- `docker compose config -q`: valid.
- `bash scripts/check-secrets.sh`: clean.

**Fixes after Phase 1** (found while starting Phase 2)
- Local Postgres container uses host port 5433. A native Postgres 18 already uses 5432 on this machine.
- `APP_URL` is `http://127.0.0.1:3000` so the origin matches the dev server host.

**Not checked / not done**
- Real external accounts (Resend, AI, S3, IMAP, managed DB/Redis) are not created. They need the user's keys and consent.
- No app screens, database tables or auth yet. Phase 2 starts next.

## Phase 2 wrap-up (2026-12-15)

**Done**
- Prisma schema + `init` migration applied to local Postgres.
- `packages/core`: constants, message state machine, zod validators, fixed API response helpers, unit tests.
- `apps/web` lib: env validation, Argon2id password hashing, hashed-token sessions with rotation, CSRF double submit, Redis rate limits (fail closed in prod), audit log writer, API route wrapper with JSON size cap.
- API routes: signup, signin, signout, me, health.
- `src/proxy.js`: protected route redirects, nonce CSP, csrf cookie, strict CORS allow list.
- Security headers in `next.config.mjs`, API CSP + `no-store`.
- Screens: landing page with auth links, sign up, sign in, protected app shell (sidebar + mobile top bar), dashboard with real DB counts.
- Tests: 21 unit tests, 37 auth/security smoke checks, secret scan.
- Docs: `docs/PHASE_2_AUTH.md`, this progress file, README updates.

**Checks**
- `npm run lint`: pass.
- `npm test`: 21 pass, 0 fail (core, env loader, argon2id).
- `npm run build`: pass. All routes dynamic (needed for CSP nonce).
- `npm run smoke:auth`: 37 pass, 0 fail.
- Database check: stored hash starts with `$argon2id$`; audit rows written for signup, signin ok/fail, signout.
- Page checks: `/signin` 200, `/signup` 200, `/dashboard` 200 with session; signed-out `/dashboard` → 303 `/signin`; signed-in `/signin` → 307 `/dashboard`; dashboard HTML has 19 script tags, all with nonce.
- `bash scripts/check-secrets.sh`: clean (fixed false positives for test fixtures and `.env.example`).

**Not checked / not done**
- No visual browser check of the screens on desktop, tablet or mobile. One-viewport fit is by CSS design only.
- Local Docker containers were started for tests. Redis rate limit keys were cleared after the tests.
- No external keys or external API calls yet.

## Commit log (main)

- Phase 0 (repo baseline): `1c40ed0` docs, `b1c8f4f` README+gitignore, `4f5c89c` standards+ADR, `7923e0b` secret scan.
- Phase 1: `3706ecb` workspace+web scaffold, `29c3fe8` setup docs+progress.
- Phase 2: `125fa31` schema+core, `da3b768` secret scan fix, `4905f4e` auth+security, final commit: app screens + Phase 2 docs.
