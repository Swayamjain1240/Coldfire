# Coldfire

Coldfire is a bulk personalized outreach app. You paste 1000+ email addresses and upload your resume. The agent writes one personal mail per contact and sends them slowly and safely. A dashboard shows sent, delivered, opened, replied and bounced mail.

**Status:** Phase 1 done (monorepo scaffold runs locally). Phase 2 (database, app skeleton, auth) starts next. No mail is sent.

## Design docs

- [Architecture and System Design (PDF)](docs/Coldfire_Architecture_and_System_Design.pdf)
- [Workflow diagram](docs/coldfire_workflow.png)
- [Architecture diagram](docs/coldfire_architecture.png)
- [Engineering and security standards](docs/ENGINEERING_STANDARDS.md)
- [ADR 0001: Security and quality baseline](docs/adr/0001-security-and-quality-baseline.md)
- [Phase 1 setup guide and account checklist](docs/PHASE_1_SETUP.md)
- [Build progress](docs/BUILD_PROGRESS.md)

## Local setup

Needs Node 22+, npm 10+ and Docker Desktop.

```bash
npm install
cp .env.example .env     # fill values in .env
docker compose up -d     # local Postgres + Redis
npm run dev              # http://127.0.0.1:3000
npm run worker           # in a second terminal
```

Checks: `npm run lint`, `npm run build`, `npm test`, `npm run secrets`.

Env var names and the account list are in [docs/PHASE_1_SETUP.md](docs/PHASE_1_SETUP.md) and `.env.example`. Never commit `.env`.

## Regenerate the design docs

```bash
python scripts/make_diagrams.py
python scripts/make_pdf.py
```

## Before each push

```bash
bash scripts/check-secrets.sh
```

This scans tracked files and full git history for secret patterns and private file names.

## Repo layout

```
apps/web          Next.js 16 (JavaScript) + Tailwind CSS 4
apps/worker       Node.js worker (queues arrive in Phase 4)
packages/db       Prisma schema + client (Phase 2)
packages/core     shared pure rules: states, limits, cleaner, validators
packages/mailer   provider adapter with test-mode wrapper (Phase 5)
packages/ai       AI writer, prompts, checker (Phase 6)
scripts/          design doc builders and secret scan
docs/             design PDF, standards, ADRs, progress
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
7. Reply detection, labels and follow-up
8. Hardening, DNS gate screen, warm-up and real test

## Safety rules

- All test mail goes to your own test inbox. Never to a real HR.
- Default limits: 25 mails per day, random 120-300s gap, 1 mail per domain per 60s.
- Warm-up mode starts at 10 mails per day.
- Auto-pause if bounce is over 2% or complaint is over 0.1%.
