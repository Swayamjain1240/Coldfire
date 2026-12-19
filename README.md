# Coldfire

Coldfire is a bulk personalized outreach app. You paste a list of contacts and upload your resume. The app writes one personal mail per contact, checks each mail, and sends it slowly and safely in test mode by default. A dashboard shows sent, delivered, opened, replied and bounced mail. Replies are read over IMAP, labeled, and can stop follow-ups. Account delete removes all user data and adds every address to a do-not-contact list.

All code is JavaScript (Node 22, Next.js, React). There is no TypeScript. Test mode is on by default: every mail goes to your own `TEST_INBOX` until you set `MAIL_TEST_MODE=false` and add a real provider key and a passing DNS gate.

## Quick start

Needs Node 22+, npm 10+, and Docker Desktop running.

```bash
npm install
cp .env.example .env     # fill SESSION_SECRET and ENCRYPTION_KEY
npm start                # starts everything; open http://127.0.0.1:3000
```

`npm start` runs `scripts/start.mjs`. It does all start steps in one command:

1. Starts local Postgres (port 5433) and Redis (port 6379) with Docker and waits until both are healthy.
2. Applies database migrations and generates the Prisma client.
3. Starts the web app at `http://127.0.0.1:3000` and the background worker.
4. Prints `Coldfire is ready at http://127.0.0.1:3000` when the app answers.
5. Stops both on Ctrl+C.

It stops with a clear message if `.env` is missing, Docker is not running, or port 3000 is in use.

To run the parts by hand:

```bash
docker compose up -d     # local Postgres + Redis
npm run db:migrate       # create tables
npm run dev              # web app on http://127.0.0.1:3000
npm run worker           # in a second terminal
```

## What the app does

| Area | What you get |
|---|---|
| Account and auth | Sign up, sign in, sign out. Passwords use Argon2id. Sessions use an HTTP-only cookie. CSRF token and `Origin` check on every write. Rate limits on auth routes. |
| Sender profile | Full name, role, company, intro text, postal address, opt-out line, and a resume PDF upload (private local folder `.data/resumes`). |
| Campaigns | Create a campaign, paste contacts (`email, name` per line), clean the list, set daily limits, and track status. |
| Import cleaner | Rejects bad emails, duplicates, role addresses, suppressed addresses, and global do-not-contact addresses. Marks each row valid, duplicate, suppressed, or blocked. |
| AI writing | One personal mail and a subject per contact. Uses OpenAI when `AI_API_KEY` is set. With no key, a local offline writer makes drafts and no external API is called. |
| Mail checks | Shared rules check subject, body, links, placeholders, length, and required opt-out text before a draft can be approved. |
| Preview and approve | Edit drafts, regenerate one draft, approve one, or approve all. Send queues only approved drafts first. |
| Safe sending | Queue (BullMQ) and worker with daily limit, random gap, per-domain gap, warm-up ramp, DNS gate, bounce and complaint pause, retries, and idempotent jobs. |
| Test mode | Rewrites every recipient to `TEST_INBOX`. Without a provider key, mail is written to `.data/outbox` as JSON files. No real mail leaves your machine. |
| Live sending | Resend adapter. Needs `MAIL_TEST_MODE=false`, `RESEND_API_KEY`, a verified `MAIL_FROM`, and a passing DNS gate on `/domain`. |
| Webhook | Signed `/api/webhooks/mail` updates delivered, opened, clicked, bounced, and complained events. Auto-pause on high bounce or complaint rate. |
| Dashboard | Counts for sent, delivered, opened, replied, bounced, and campaign progress. |
| Replies | IMAP reply poller (read-only inbox), labels (`INTERESTED`, `NOT_NOW`, `NO`, `AUTO_REPLY`, `UNCLEAR`), opt-out handling, and suppression. |
| Follow-ups | One delayed check 4 days after the first mail sends. Sends at most one short follow-up. A human reply cancels it. |
| DNS gate | `/domain` checks SPF, DKIM, and DMARC for the sender domain. Live send is blocked until all three pass. Test mode skips this check. |
| Account delete | `/account` needs your password and the typed word `DELETE`. Removes all user data and resume files, adds all user addresses to the global do-not-contact list, and writes audit rows. |

## Safety rules

- **Test mode is default.** All mail goes to your own `TEST_INBOX`. Never send test mail to a real person.
- **Live sending is gated.** Live mode needs a real provider key, a verified sender domain, and SPF + DKIM + DMARC pass on `/domain`.
- **Default limits:** 25 mails per day per campaign, 30 mails per hour, random 120-300 second gap, and 1 mail per recipient domain per 60 seconds.
- **Warm-up ramp:** starts at 10 mails per day on the first sent mail, adds 10 per day up to the campaign limit. Bounce over 2% holds the cap at 10.
- **Auto-pause:** bounce over 2% or complaint over 0.1% pauses the campaign.
- **Do-not-contact:** the import cleaner skips these addresses. The worker stops matching mail with reason `DO_NOT_CONTACT` before any send.
- **Audit and secrets:** key actions write audit rows with no mail bodies or addresses. Secrets stay in `.env` and are never committed.

## Screens

| Path | Purpose |
|---|---|
| `/` | Public home page |
| `/signin`, `/signup` | Sign in and create account |
| `/dashboard` | Send and reply overview |
| `/profile` | Sender profile and resume upload |
| `/campaigns`, `/campaigns/new`, `/campaigns/[id]` | Campaign list, create, contacts, preview, limits, send |
| `/replies` | Replies, labels, suppression, follow-up stop |
| `/domain` | DNS gate screen (SPF, DKIM, DMARC) |
| `/account` | Data summary and delete account with confirm step |

All app screens need a session. The mobile header has a wrapping nav with all six links.

## Main API routes

- Auth: `POST /api/auth/signup`, `POST /api/auth/signin`, `POST /api/auth/signout`, `GET /api/auth/me`
- Profile: `GET/PUT /api/profile`, `GET/POST/DELETE /api/profile/resume`
- Campaigns: `GET/POST /api/campaigns`, `GET /api/campaigns/[id]`, `GET /api/campaigns/[id]/contacts`, `POST /api/campaigns/[id]/import`, `POST /api/campaigns/[id]/generate`, `POST /api/campaigns/[id]/approve-all`, `POST /api/campaigns/[id]/test-send`, `POST /api/campaigns/[id]/send`
- Messages: `PATCH /api/messages/[id]`, `PATCH /api/messages/[id]/approve`, `POST /api/messages/[id]/regenerate`, `PATCH /api/messages/[id]/follow-up`
- Replies: `GET /api/replies`, `PATCH /api/replies/[id]`
- Domain: `GET /api/domains/[domain]/check`
- Webhook: `POST /api/webhooks/mail` (signed with `EMAIL_WEBHOOK_SECRET`)
- Account: `DELETE /api/account` (needs `{ "confirm": "DELETE", "password": "..." }`)
- Health: `GET /api/health`

Every write route needs the CSRF header and a matching `Origin`. Only the signed-in user can reach their own data.

## Environment variables

Copy `.env.example` to `.env` and fill values. `.env` is gitignored. Never commit real keys.

| Variable | Needed by | Notes |
|---|---|---|
| `NODE_ENV` | both | `development` locally. |
| `APP_URL` | web | Public base URL, used for CORS and cookie origin. Local: `http://127.0.0.1:3000`. |
| `DATABASE_URL` | both | Postgres connection string. Local default matches Docker port 5433. |
| `REDIS_URL` | both | Redis URL for the BullMQ queues. |
| `SESSION_SECRET` | web | 64 random hex chars. Generate with `openssl rand -hex 32`. |
| `ENCRYPTION_KEY` | web + worker | 32 random bytes, base64. Encrypts stored provider and IMAP secrets. Generate with `openssl rand -base64 32`. |
| `MAIL_TEST_MODE` | worker | `true` sends every mail to `TEST_INBOX`. Keep `true` until live sending is ready. |
| `TEST_INBOX` | worker | Your own test inbox. Required while test mode is on. |
| `MAIL_FROM` | worker + web | Sender address, for example `Coldfire <hello@example.com>`. Web reads only the domain for the DNS gate. |
| `RESEND_API_KEY` | worker | Live mail provider key. Empty means the capture outbox is used. |
| `EMAIL_WEBHOOK_SECRET` | web | Signing secret for `/api/webhooks/mail`. |
| `DNS_DKIM_SELECTOR` | web | Optional DKIM selector for the DNS gate (default `resend`). |
| `MAIL_OUTBOX_DIR` | worker | Optional folder for capture mail files (default `.data/outbox`). |
| `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` | worker | AI writer settings. Empty `AI_API_KEY` uses the offline writer. `AI_MODEL` is required with a real key. |
| `IMAP_HOST`, `IMAP_PORT`, `IMAP_USER`, `IMAP_PASSWORD` | worker | Reply polling. Empty values mean polling is off and no mailbox is read. Use a mailbox app password. |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` | web | Reserved for remote resume storage. Local development uses `.data/resumes`. |

## Tests and checks

The unit tests and smoke tests never send real mail and never call an external AI or IMAP service when keys are empty.

```bash
npm run lint
npm test                 # 128 unit tests
npm run build
npm run secrets          # scans tracked files and git history for secret patterns
npm run smoke:worker     # 107 checks, worker stopped
```

Smoke tests need the local stack running (`npm start`) unless noted:

| Command | Checks | Needs |
|---|---|---|
| `npm run smoke:auth` | 37 | Web app |
| `npm run smoke:phase3` | 59 | Web app |
| `npm run smoke:worker` | 107 | Worker stopped |
| `npm run smoke:phase4` | 34 | Web app + worker |
| `npm run smoke:phase5` | 49 | Web app + worker |
| `npm run smoke:phase6` | 84 | Web app + worker, empty `AI_API_KEY` |
| `npm run smoke:phase7` | 49 | Web app |
| `npm run smoke:phase8` | 48 | Web app + worker, test mode |
| `npm run smoke:account` | 51 | Web app |

Latency and throughput check (web app running, no worker needed):

```bash
npm run bench            # real p50/p95/p99 and req/s for 3 routes; see docs/BENCHMARKS.md
```

The bench script creates one fake user with 200 fake contacts, then deletes it. It stays under the rate limits. It also runs on a production build; see [docs/BENCHMARKS.md](docs/BENCHMARKS.md).

Tip: clear Redis rate-limit keys (`rl:*`) before a smoke run if a previous run hit a limit. The smoke tests use the local development database only.

## Project layout

```
apps/web               Next.js 16 (App Router) + Tailwind CSS 4
  src/app              screens, API routes, /api/webhooks/mail
  src/proxy.js         route guard, nonce CSP, CSRF cookie, CORS allow list
  src/lib              env, session, CSRF, rate limit, password, audit, storage, API helper
apps/worker            Node.js BullMQ worker: q-send, q-generate, q-followup, IMAP poller
packages/db            Prisma schema, client, migrations
packages/core          shared pure rules: states, limits, validators, cleaner, checks, replies, warm-up, DNS gate
packages/mailer        mailer adapter: test-mode wrapper, capture outbox, Resend live send
packages/ai            AI writer (offline + OpenAI) and prompts
scripts                start script, secret scan, smoke tests, design doc builders
docs                   design PDF, diagrams, standards, ADRs, phase docs, threat model, progress
```

Data folders under `.data/` (gitignored): `.data/outbox` for capture mail, `.data/resumes/<userId>` for resume PDFs.

## Stack

- Next.js 16 (App Router), React 19, Tailwind CSS 4, JavaScript only
- Node.js 22 worker with BullMQ and Redis
- Postgres 16 with Prisma
- Resend for live mail; capture outbox in test mode
- IMAP reply polling with `imapflow` and `mailparser`
- OpenAI for AI writing; local offline writer when no key is set

## Docs

- [Architecture and System Design (PDF)](docs/Coldfire_Architecture_and_System_Design.pdf)
- [Workflow diagram](docs/coldfire_workflow.png) and [Architecture diagram](docs/coldfire_architecture.png)
- [Engineering and security standards](docs/ENGINEERING_STANDARDS.md)
- [Threat model](docs/threat-model.md)
- [Phase 1 setup guide and account checklist](docs/PHASE_1_SETUP.md)
- [Phase 2 auth and security](docs/PHASE_2_AUTH.md)
- [Phase 3 profile, campaign and import cleaner](docs/PHASE_3_CAMPAIGNS.md)
- [Phase 4 queue, worker and safety limits](docs/PHASE_4_WORKER.md)
- [Phase 5 live sending, webhook and dashboard](docs/PHASE_5_LIVE_SEND.md)
- [Phase 6 AI writing, checks and preview/approve](docs/PHASE_6_AI.md)
- [Phase 7 reply detection, labels and follow-up](docs/PHASE_7_REPLIES.md)
- [Phase 8 hardening, DNS gate, warm-up and end-to-end test](docs/PHASE_8_HARDENING.md)
- [Account delete and do-not-contact list](docs/ACCOUNT_DELETE.md)
- [Measured benchmarks](docs/BENCHMARKS.md) and [optimization review](docs/OPTIMIZATION.md)
- ADRs: [0001 Security and quality baseline](docs/adr/0001-security-and-quality-baseline.md), [0002 Prisma tooling overrides](docs/adr/0002-prisma-tooling-dependency-overrides.md), [0003 Warm-up ramp and DNS gate](docs/adr/0003-warmup-ramp-and-dns-gate.md)
- [Build progress and commit log](docs/BUILD_PROGRESS.md)

Regenerate the design diagrams and PDF:

```bash
python scripts/make_diagrams.py
python scripts/make_pdf.py
```

## Build plan

1. Project setup, accounts, env names, local Postgres and Redis (done)
2. Database, app skeleton and auth (done)
3. Sender profile, campaign and import cleaner (done)
4. Queue, worker and safety limits in test mode (done)
5. Live sending, signed webhook and dashboard (done)
6. AI writing, mail checks and preview/approve (done)
7. Reply detection, labels, opt-out and follow-up (done)
8. Hardening, DNS gate, warm-up ramp and end-to-end test (done)
9. Account delete with confirm step and do-not-contact list (done)

## Not done yet

- Real live calls were never made in this repo because the provider keys are empty: no real Resend send, no real OpenAI call, no real IMAP read, no real DNS pass.
- Remote resume storage (S3/R2) is not wired; local development uses `.data/resumes`.
- Deployment, domain purchase, and DNS records are manual steps for you. See [docs/PHASE_1_SETUP.md](docs/PHASE_1_SETUP.md).
- The admin panel in the threat model is still an open item.
