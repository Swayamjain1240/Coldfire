# Coldfire

Coldfire is a bulk personalized outreach app. You paste 1000+ email addresses and upload your resume. The agent writes one personal mail per contact and sends them slowly and safely. A dashboard shows sent, delivered, opened, replied and bounced mail.

**Status:** Phase 8 done (hardening, DNS gate screen, warm-up ramp and a full end-to-end test in test mode). Account delete with confirm step and do-not-contact list added after Phase 8. Test mode stays on by default: every mail goes to your `TEST_INBOX` until you set `MAIL_TEST_MODE=false` and add `RESEND_API_KEY`. With `MAIL_TEST_MODE=false`, live sending needs a passing DNS gate on `/domain`. With `AI_API_KEY` empty, the worker uses the local offline writer and no external AI API is called. With `IMAP_*` empty, reply polling is off and no mailbox is read.

## Design docs

- [Architecture and System Design (PDF)](docs/Coldfire_Architecture_and_System_Design.pdf)
- [Workflow diagram](docs/coldfire_workflow.png)
- [Architecture diagram](docs/coldfire_architecture.png)
- [Engineering and security standards](docs/ENGINEERING_STANDARDS.md)
- [ADR 0001: Security and quality baseline](docs/adr/0001-security-and-quality-baseline.md)
- [Phase 1 setup guide and account checklist](docs/PHASE_1_SETUP.md)
- [Phase 2 auth and security design](docs/PHASE_2_AUTH.md)
- [Phase 3 profile, campaign and import cleaner](docs/PHASE_3_CAMPAIGNS.md)
- [Phase 4 queue, worker and safety limits](docs/PHASE_4_WORKER.md)
- [Phase 5 live sending, webhook and dashboard](docs/PHASE_5_LIVE_SEND.md)
- [Phase 6 AI writing, checks and preview/approve](docs/PHASE_6_AI.md)
- [Phase 7 reply detection, labels and follow-up](docs/PHASE_7_REPLIES.md)
- [Phase 8 hardening, DNS gate, warm-up and real test](docs/PHASE_8_HARDENING.md)
- [Account delete and do-not-contact list](docs/ACCOUNT_DELETE.md)
- [Threat model](docs/threat-model.md)
- [ADR 0003: Warm-up ramp and DNS gate](docs/adr/0003-warmup-ramp-and-dns-gate.md)
- [Build progress](docs/BUILD_PROGRESS.md)

## Local setup

Needs Node 22+, npm 10+ and Docker Desktop (running). Local Postgres uses host port 5433, so it does not clash with a native Postgres on 5432.

```bash
npm install
cp .env.example .env     # fill values in .env (SESSION_SECRET, ENCRYPTION_KEY)
npm start                # starts Docker, migrations, web and worker; open http://127.0.0.1:3000
```

`npm start` does all start steps in one command: it starts local Postgres (5433) and Redis (6379) with Docker, applies database migrations, generates the Prisma client, starts the web app at http://127.0.0.1:3000 and starts the worker. It prints `Coldfire is ready at http://127.0.0.1:3000` when the app answers. Press Ctrl+C to stop both. Needs Docker Desktop running and a filled `.env`.

To run the parts by hand: `docker compose up -d`, `npm run db:migrate`, then `npm run dev` (web) and `npm run worker` in a second terminal.

Checks:

```bash
npm run lint
npm test                 # unit tests
npm run build
npm run smoke:auth       # 37 auth/security checks against the dev server
npm run smoke:phase3     # 59 profile/campaign/import checks
npm run smoke:worker     # 107 queue/worker/safety/draft/reply/follow-up/warm-up/do-not-contact checks (worker stopped)
npm run smoke:phase4     # test-send API + worker + outbox (server and worker running)
npm run smoke:phase5     # send API + signed webhook + dashboard (server and worker running)
npm run smoke:phase6     # drafts, checks, edit, approve, approved send (server + worker, empty AI_API_KEY)
npm run smoke:phase7     # reply list, labels, suppression, follow-up stop, /replies page (server)
npm run smoke:phase8     # full end-to-end test in test mode: DNS gate, drafts, send, webhook, reply, dashboard
npm run smoke:account    # account delete confirm step, full data removal, do-not-contact list, /account page
npm run secrets          # scan tree + git history for secrets
```

Env var names and the account list are in [docs/PHASE_1_SETUP.md](docs/PHASE_1_SETUP.md) and `.env.example`. Never commit `.env`.

## Regenerate the design docs

```bash
python scripts/make_diagrams.py
python scripts/make_pdf.py
```

## Repo layout

```
apps/web          Next.js 16 (JavaScript) + Tailwind CSS 4
  src/app         screens: /, /signin, /signup, /dashboard, /profile, /campaigns, /replies, /domain, /account + API routes + /api/webhooks/mail
  src/proxy.js    route guard, nonce CSP, CSRF cookie, CORS allow list
  src/lib         env, session, csrf, rate limit, password, audit, api helper, storage
apps/worker       Node.js BullMQ worker (queues q-send, q-generate and q-followup, IMAP reply poller, safety limits, test mode)
packages/db       Prisma schema + client + migrations
packages/core     shared pure rules: states, limits, validators, cleaner, checks, reply rules, warm-up ramp, DNS gate, http helpers
packages/mailer   mailer adapter: test-mode wrapper, capture outbox, Resend live send
packages/ai       AI writer (offline + OpenAI), prompts; checks live in packages/core/src/checks.js
scripts/          design doc builders, secret scan, smoke tests (auth, phase 3, worker, phase 4, phase 5, phase 6, phase 7, phase 8, account)
docs/             design PDF, standards, ADRs, phase docs, progress
```

## Stack (JavaScript only)

- Next.js (App Router) + Tailwind CSS
- Node.js worker + BullMQ queue
- Postgres (Prisma) + Redis
- Mailer adapter (Resend first, then Postmark or Amazon SES)
- IMAP reply poller (`imapflow`)
- One AI chat API for writing mail

## Build plan (8 phases)

1. Project setup, accounts and domain
2. Database, app skeleton and auth
3. Sender profile, campaign and import cleaner
4. Queue, worker and safety limits (test mode)
5. Live sending, webhook and dashboard
6. AI writing, checks and preview/approve
7. Reply detection, labels and follow-up (done)
8. Hardening, DNS gate screen, warm-up and real test (done)

## Safety rules

- All test mail goes to your own test inbox. Never to a real HR.
- Default limits: 25 mails per day, random 120-300s gap, 1 mail per domain per 60s.
- Warm-up mode starts at 10 mails per day, then adds 10 per day up to the campaign limit. Bounce over 2% holds the cap at 10.
- Live sending needs SPF, DKIM and DMARC on the sender domain (DNS gate screen at `/domain`).
- Account delete on `/account` needs the password and typed `DELETE`. It removes all data and adds the addresses to a global do-not-contact list that the import cleaner and send worker enforce.
- Auto-pause if bounce is over 2% or complaint is over 0.1%.
