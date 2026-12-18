# Phase 4: Queue, worker and safety limits (test mode)

Phase 4 goal: the worker sends queued mail through the safety rules, in test mode only. Every test mail goes to your own test inbox. No real mail is sent.

## What is in place

- **BullMQ queue** named `q-send` on Redis. Queue names cannot hold `:` in BullMQ 6, so Redis keys are `bull:q-send:*`. The web app only adds jobs. It never sends mail.
- **Worker** (`apps/worker`): one job = one queued message. It runs on its own (`npm run worker`). It loads the root `.env`, logs JSON lines and stops cleanly on SIGINT/SIGTERM.
- **Safety rules** live in `packages/core/src/safety.js` and run before every send:
  - Daily limit per campaign: 25 by default. Warm-up starts at 10/day on day 1 and adds 10/day up to the campaign limit (Phase 8); bounce over 2% holds it at 10.
  - Hourly cap per mailbox: 30 mails.
  - Random gap between mails in a campaign: 120-300 s.
  - One mail per recipient domain per 60 s.
  - Suppression check: opted-out addresses are marked `STOPPED` and never sent.
  - Campaign state check: paused or stopped campaigns do not send. The test-send route also accepts a completed campaign, so you can run more test mail. A campaign moves to `COMPLETED` when no queued mail is left.
  - Bounce over 2% or complaint over 0.1%: the campaign pauses (`PAUSED`) with a reason and an audit row.
- **No double send**: the worker claims a message with an atomic `QUEUED -> SENDING` update. Only one worker can claim it. Each message has an idempotency key that is sent to the provider. The BullMQ job id is the message id, so one message = one job.
- **Retries**: soft provider errors (429, 5xx, network) retry with backoff at 5 min, 30 min, then 2 h. Hard errors mark the message `FAILED`. `lastError` holds a short code only, never the provider body or a key.
- **Test mode** (`MAIL_TEST_MODE=true`): the worker rewrites the recipient to `TEST_INBOX` before the provider call. The subject gets a `[TEST]` prefix. The original recipient is kept in `originalTo` for the capture file only.
- **Transport**:
  - No `RESEND_API_KEY` (current state): **capture transport**. Mail is written as JSON files in `.data/outbox` (gitignored, private permissions). Nothing leaves your machine.
  - With `RESEND_API_KEY`: Resend adapter. In test mode it still sends only to `TEST_INBOX`. Live sending arrives in Phase 5.
- **Web routes**:
  - `POST /api/campaigns/[id]/test-send` (auth, CSRF, 10/min per user, body `{ count: 1..5 }`). Builds a test mail for the next contacts with no message, creates `QUEUED` messages, sets the campaign to `SENDING`, adds jobs to the queue and writes an audit row `CAMPAIGN_TEST_QUEUED`. If Redis is down, the messages roll back and the API returns 503. Paused and stopped campaigns are refused. The route works only with `MAIL_TEST_MODE=true`; live sending arrives in Phase 5.
  - Campaign Limits tab: "Queue test mail" button, test-mode notice, and a table of the latest 6 messages (status, contact, subject, last error).
- **Worker env** (`apps/worker/src/env.js`): needs `DATABASE_URL`, `REDIS_URL`, `MAIL_FROM`, and `TEST_INBOX` while `MAIL_TEST_MODE=true`. Test mode is ON when `MAIL_TEST_MODE` is missing. Live mode needs `RESEND_API_KEY`. `MAIL_OUTBOX_DIR` is optional (default `.data/outbox`).

## Run

```bash
docker compose up -d     # Postgres + Redis
npm run dev              # terminal 1: web on http://127.0.0.1:3000
npm run worker           # terminal 2: worker
npm run smoke:worker     # worker checks in test mode (no server needed)
npm run smoke:phase4     # API + worker + outbox checks (server + worker running)
```

Set `TEST_INBOX` in `.env` to your own test inbox. The worker does not start without it.

## Checks

- `npm test`: 61 pass, 0 fail.
- `npm run smoke:worker`: 38 pass, 0 fail. Covers atomic claim double-send guard, test-mode rewrite, capture outbox, random gap, domain lock, warm-up cap, hourly cap, suppression stop, paused campaign, bounce auto-pause with audit row, completion, and a real BullMQ queue + worker run with a delayed job.
- `npm run smoke:phase4`: API + worker + capture outbox checks against the dev server.

## Not checked / not done

- No visual browser check of the updated Limits tab.
- No live provider send. Resend is not called; the capture transport is used.
- Webhook, open/click/bounce events and dashboard send stats arrive in Phase 5.
- AI writing arrives in Phase 6.

## External API notice (rule 22)

Resend is planned for live sending in Phase 5.

- Provider: Resend.
- Purpose: send campaign mail from your sender domain.
- Key name to create: Coldfire API key.
- Env var: `RESEND_API_KEY` (plus `MAIL_FROM`, `EMAIL_WEBHOOK_SECRET` in Phase 5).
- Location: worker only (`apps/worker`, `packages/mailer`) and the webhook route in Phase 5. Never in client code.
- Current state: the adapter exists but is not called because `RESEND_API_KEY` is empty. No external API was called in Phase 4.
