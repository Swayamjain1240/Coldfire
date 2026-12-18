# Phase 1: Setup guide

Phase 1 goal: one repo that runs locally, clear env names, local Postgres and Redis, and a list of accounts you must create.

## What is in place

- npm workspaces: `apps/web`, `apps/worker`, `packages/db`, `packages/core`, `packages/mailer`, `packages/ai`.
- `apps/web`: Next.js 16 (JavaScript), React 19, Tailwind CSS 4, ESLint. Runs on `http://127.0.0.1:3000`.
- `apps/worker`: Node 22 JavaScript entry point (placeholder until Phase 4).
- Packages: `@coldfire/core`, `@coldfire/db`, `@coldfire/mailer`, `@coldfire/ai` (placeholders, filled in later phases).
- `docker-compose.yml`: local Postgres 16 (host port 5433) and Redis 7 (host port 6379) on `127.0.0.1` only. Dev passwords only. Port 5433 avoids a clash with a native Postgres on 5432.
- `.env.example`: every env var name with safe local defaults. No real secrets.
- `package-lock.json`: pinned dependency versions.

## Local setup

Needs: Node 22+, npm 10+, Docker Desktop.

```bash
# 1. Install dependencies
npm install

# 2. Create your env file
cp .env.example .env

# 3. Fill values in .env
#    SESSION_SECRET: openssl rand -hex 32
#    ENCRYPTION_KEY: openssl rand -base64 32

# 4. Start local Postgres + Redis (Docker Desktop must be running)
docker compose up -d

# 5. Create the database tables
npm run db:migrate

# 6. Start the web app on http://127.0.0.1:3000
npm run dev

# 7. In another terminal: start the worker
npm run worker

# Checks
npm run lint
npm test
npm run build
npm run smoke:auth
npm run secrets
```

## Accounts and external APIs

No external API is called in Phase 1. Postgres and Redis run locally in Docker. Create the accounts below before the phase that needs them. Never paste keys into chat or commit them. Put them in `.env` only.

| Provider | Purpose | Key name to create | Env var(s) | Used in | Needed by |
|---|---|---|---|---|---|
| Resend | Send campaign mail | Coldfire API key | `RESEND_API_KEY`, `MAIL_FROM`, `EMAIL_WEBHOOK_SECRET` | worker (send), web (`/api/webhooks/mail`) | Phase 5 |
| OpenAI (or Gemini / Claude) | Write personal drafts | API key | `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` | worker only | Phase 6 |
| Domain + DNS | Sender domain, SPF, DKIM, DMARC | none (DNS records) | `MAIL_FROM`, optional `DNS_DKIM_SELECTOR` (web + worker) | DNS gate screen in web (`/domain`), mail auth | Phase 8 |
| Managed Postgres (Neon or Supabase) | Production database | DB connection string | `DATABASE_URL` | web + worker | before deploy |
| Managed Redis (Upstash or Railway) | Production queue | Redis URL | `REDIS_URL` | web + worker | before deploy |
| S3 storage (Cloudflare R2 or AWS S3) | Resume PDF storage | Access key + secret | `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | web only | Phase 3 |
| Mailbox with IMAP | Read replies (app password) | App password | `IMAP_HOST`, `IMAP_PORT`, `IMAP_USER`, `IMAP_PASSWORD` | worker only | Phase 7 |

Rules for keys:
- `SESSION_SECRET` and `ENCRYPTION_KEY` are random values you generate. Never reuse them across environments.
- Provider keys never go in `NEXT_PUBLIC_*` vars or in client code.
- `MAIL_TEST_MODE=true` stays on until a real domain is warm. With test mode on, all mail goes to `TEST_INBOX`.
- Provider keys are used only in the worker and the webhook route. The web app does not send mail.

## Update after Phase 2

- `APP_URL` is `http://127.0.0.1:3000` (matches the dev server host, so Origin checks pass).
- Auth, sessions and dashboard are live. Design and limits: [PHASE_2_AUTH.md](PHASE_2_AUTH.md).
- Run `npm run db:migrate` after pulling, to apply new migrations.

## Update after Phase 3

- Profile, resume upload, campaigns and import cleaner are live. Details: [PHASE_3_CAMPAIGNS.md](PHASE_3_CAMPAIGNS.md).
- Resume upload currently uses a private local folder (`.data/resumes`, gitignored) in development. The S3/R2 driver is still waiting for the user's `S3_*` keys. No external API is called yet.
- Run `npm run smoke:phase3` (dev server running) for 59 Phase 3 checks.

## Update after Phase 4

- The worker now runs BullMQ queue `q-send` and sends test mail through the safety rules. Details: [PHASE_4_WORKER.md](PHASE_4_WORKER.md).
- Set `TEST_INBOX` in `.env` to your own test inbox. The worker does not start without it while `MAIL_TEST_MODE=true`.
- In test mode without `RESEND_API_KEY`, the worker uses the capture transport: mail is written as JSON files in `.data/outbox` (gitignored). No external API is called. Resend is planned for live sending in Phase 5; the key goes in `RESEND_API_KEY` and is used only by the worker.
- `MAIL_OUTBOX_DIR` is an optional worker setting for the capture folder.
- Run `npm run worker` in a second terminal, then `npm run smoke:worker` (38 checks) and `npm run smoke:phase4` (server + worker running).

## Update after Phase 5

- Live sending, batch send API, signed mail webhook and dashboard send stats are in place. Details: [PHASE_5_LIVE_SEND.md](PHASE_5_LIVE_SEND.md).
- `POST /api/campaigns/[id]/send` queues up to 500 contacts per request. In test mode the worker still sends only to `TEST_INBOX`. For live sending set `MAIL_TEST_MODE=false` in `.env` and add a real `RESEND_API_KEY` and verified `MAIL_FROM`. The key is used by the worker only.
- The webhook route `/api/webhooks/mail` needs `EMAIL_WEBHOOK_SECRET` (the Resend `whsec_...` signing secret). Add the public webhook URL in Resend and pick events `email.delivered`, `email.opened`, `email.clicked`, `email.bounced`, `email.complained`.
- Run `npm run smoke:phase5` (49 checks, server + worker + local `EMAIL_WEBHOOK_SECRET`). No external API is called while `RESEND_API_KEY` is empty.

## Update after Phase 6

- AI writing, mail checks and preview/approve are live. Details: [PHASE_6_AI.md](PHASE_6_AI.md).
- Worker adds `AI_PROVIDER` (default `openai`), `AI_API_KEY` and `AI_MODEL` (worker only). While `AI_API_KEY` is empty the worker uses the local offline writer and no external API is called. With a real key, `AI_MODEL` is required. The web app never calls the AI provider.
- New queue `q-generate` in the worker. New campaign **Preview** tab: write drafts, edit, approve, regenerate. Send on the Limits tab queues approved drafts first.
- Run `npm run smoke:phase6` (84 checks, server + worker running, `AI_API_KEY` empty).

## Update after Phase 7

- Reply detection, labels, opt-out handling and follow-ups are live. Details: [PHASE_7_REPLIES.md](PHASE_7_REPLIES.md).
- Worker-only IMAP vars: `IMAP_HOST`, `IMAP_PORT` (default 993), `IMAP_USER`, `IMAP_PASSWORD` (mailbox app password). Empty vars mean reply polling is off and no mailbox is read. The poller opens INBOX read-only and never marks mail read.
- New queue `q-followup`: one delayed check 4 days after a first mail sends. One short follow-up at most. Human replies cancel it; `AUTO_REPLY` does not. `NO` or an opt-out reply suppresses the address.
- New `/replies` screen and APIs `GET /api/replies`, `PATCH /api/replies/[id]`, `PATCH /api/messages/[id]/follow-up`. No external IMAP call was made in tests.
- Run `npm run smoke:phase7` (49 checks, dev server running) and `npm run smoke:worker` (99 checks, worker stopped).

## Update after Phase 8

- Hardening, DNS gate screen, warm-up ramp and the end-to-end test are live. Details: [PHASE_8_HARDENING.md](PHASE_8_HARDENING.md).
- New `/domain` screen and `GET /api/domains/[domain]/check`: checks SPF, DKIM and DMARC with Node's built-in DNS resolver. No new external API or key. Web reads `MAIL_FROM` (domain only) and optional `DNS_DKIM_SELECTOR` (default `resend`).
- Warm-up is now a ramp: day 1 = 10/day, then +10/day up to the campaign daily limit; bounce over 2% holds at 10/day. Starts at the first sent mail.
- Live send route blocks when the DNS gate fails. Test mode skips DNS and still rewrites every recipient to `TEST_INBOX`.
- CI workflow `.github/workflows/ci.yml`: lint, tests, build, secret scan, audit. Threat model: `docs/threat-model.md`. ADR 0003: warm-up ramp and DNS gate.
- Run `npm run smoke:phase8` (48 checks, dev server + worker, test mode) and `npm run smoke:worker` (103 checks, worker stopped).
- Not done: real DNS pass, real Resend/OpenAI/IMAP calls (keys empty), browser visual check of `/domain`.

## Update after account delete

- Account delete with a confirm step is live on `/account` and `DELETE /api/account`. Details: [ACCOUNT_DELETE.md](ACCOUNT_DELETE.md).
- The delete needs the current password and the typed word `DELETE`. It removes all user data and resume files, adds all user addresses to a global do-not-contact list, and keeps one `ACCOUNT_DELETED` audit row with no user id.
- The import cleaner and the send worker both enforce the do-not-contact list (worker stops the message with reason `DO_NOT_CONTACT`). Test mode and safety rules are unchanged.
- Run `npm run db:migrate` for migration `20261218180000_account_delete`, then `npm run smoke:account` (dev server only, 51 checks) and `npm run smoke:worker` (107 checks).

## Phase 1 verification

| Check | Result |
|---|---|
| `npm install` | Pass. 0 vulnerabilities. |
| `npm run lint` | Pass. |
| `npm run build` | Pass. Routes: `/`, `/_not-found`. |
| `npm run dev` + HTTP GET `/` | Pass. `200`, title `Coldfire`, on `127.0.0.1:3000`. |
| `npm run worker` | Pass. Prints placeholder line and exits 0. |
| `docker compose config -q` | Pass. Compose file is valid. |
| `bash scripts/check-secrets.sh` | Pass. Clean. |

## Not done in Phase 1 (needs you)

- Create the accounts and put real keys in `.env` (only `.env.example` is committed).
- Buy or pick the sender domain and add DNS records. Start warm-up early.
- Run `docker compose up -d` for the first time (needs Docker Desktop running).
