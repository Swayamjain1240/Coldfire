# Coldfire Build Progress

Rule: each phase gets 2-3 meaningful commits, pushed to `main`. Each phase ends with a short wrap-up: what is done, checks run, what could not be checked.

## Phase overview

| Phase | Goal | Status |
|---|---|---|
| 1 | Project setup, accounts list, domain plan | Done (accounts await user) |
| 2 | Database, app skeleton, auth | Not started |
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
- Security baseline docs and secret scan script from earlier commits.

**Checks**
- `npm install`: pass, 0 vulnerabilities.
- `npm run lint`: pass.
- `npm run build`: pass.
- `npm run dev`, HTTP GET `/`: `200`, title `Coldfire`, on `127.0.0.1:3000`.
- `npm run worker`: placeholder runs, exit 0.
- `docker compose config -q`: valid.
- `bash scripts/check-secrets.sh`: clean.

**Not checked / not done**
- Real external accounts (Resend, AI, S3, IMAP, managed DB/Redis) are not created. They need the user's keys and consent.
- `docker compose up -d` was not run. Only the compose file syntax was checked.
- No app screens, database tables or auth yet. Phase 2 starts next.
