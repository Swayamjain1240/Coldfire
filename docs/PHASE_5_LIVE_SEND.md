# Phase 5: Live sending, mail webhook and dashboard send stats

Phase 5 goal: send real mail with Resend when test mode is off, receive delivery events through a signed webhook, and show send stats on the dashboard. The safety limits and test-mode rules stay on.

## What is in place

### Live send with Resend

- **Worker adapter**: `packages/mailer` sends through Resend when the worker has `MAIL_TEST_MODE=false` and a `RESEND_API_KEY`. Request has `Idempotency-Key` = the message idempotency key. 429, 5xx and network errors retry at 5 min, 30 min, then 2 h. Other errors mark the message `FAILED` with a short error code only.
- **Test mode rule**: while `MAIL_TEST_MODE=true`, the worker rewrites every recipient to `TEST_INBOX`, adds `[TEST]` to the subject and keeps the real address in the body note. With a Resend key the test mail still goes only to `TEST_INBOX`. Without a key the capture outbox is used. Live mode refuses to start without `RESEND_API_KEY`.
- **Batch send route**: `POST /api/campaigns/[id]/send` (auth, CSRF, owner check, 10/min per user, body `{ limit: 1..500 }`, default 100).
  - Queues the next valid contacts with no message. One message per contact (`idempotencyKey = send:<campaignId>:<contactId>`).
  - Refuses `PAUSED`, `STOPPED` and `SENDING` campaigns, and needs a sender profile.
  - Sets the campaign to `SENDING`, clears `pausedReason`, adds jobs to the queue `q-send`. If Redis is down, it removes the new messages, restores the old status and returns 503.
  - Audit row `CAMPAIGN_SEND_QUEUED` with `{ campaignId, count, live }`, where `live = !MAIL_TEST_MODE`.
  - Works in test mode too: the worker still sends to `TEST_INBOX`. The response reports `live`.
  - Every queued message still goes through all Phase 4 safety rules: daily cap 25 (warm-up 10), hourly cap 30, random gap 120-300 s, 1 mail per domain per 60 s, suppression check, campaign state check.
- **Limits tab**: new button "Queue next 100 (test)" / "Send next 100 (live)". Live mode asks for a confirm first. The mode notice shows the current state.

### Mail webhook

- Route: `POST /api/webhooks/mail`. No session and no CSRF: the provider calls it.
- Security:
  - Svix signature check with `EMAIL_WEBHOOK_SECRET` (`whsec_` + base64 key): `svix-id`, `svix-timestamp`, `svix-signature`, HMAC-SHA256 over `id.timestamp.rawBody`, constant-time compare, 5 minute timestamp window.
  - Raw body size cap 64 KB.
  - Bad or missing signature or stale timestamp: 401. Bad body or event shape: 400. No secret set: 503.
  - Rate limit 600/min per IP.
  - Replay guard: the provider event id (`svix-id`) is stored in the event `meta.eventId`. A replay returns `duplicate: true` and writes no new event row.
  - No webhook body or email is written to logs.
- Event handling (`apps/web/src/lib/mail-events.js`):
  - `email.delivered`: `SENT -> DELIVERED`, event `DELIVERED`.
  - `email.opened` and `email.clicked`: `SENT|DELIVERED -> OPENED`, event `OPENED`.
  - `email.bounced`: `SENT|DELIVERED|OPENED -> BOUNCED`, event `BOUNCED`, adds a `BOUNCED` suppression entry, audit `SUPPRESSION_ADDED`, re-checks campaign health.
  - `email.complained`: event `COMPLAINED`, adds a `COMPLAINED` suppression entry, audit `SUPPRESSION_ADDED`, re-checks campaign health.
  - Other events and unknown message ids: 200 with `handled: false`, so the provider stops retrying.
  - Status only moves forward inside the allowed source states. A late event never moves a `BOUNCED` message back.
- Campaign health check is now shared in `packages/core/src/campaign-health.js` (worker and webhook use it). Bounce over 2% or complaint over 0.1% pauses a `SENDING` campaign with `pausedReason` and audit `CAMPAIGN_PAUSED`.

### Dashboard send stats

- Tiles: Campaigns, Sent, Delivered, Opened, Replied, Bounced, Queued, Failed.
- One line: open rate, bounce rate (pauses over 2%), complaint rate (pauses over 0.1%), complaints count.
- Header shows the current mode: "Test mode" or "Live sending".
- Stats come from one Prisma `groupBy` on message status plus one complaint event count. Pure logic in `packages/core/src/stats.js`.

## Env vars (Phase 5)

| Var | Where | Note |
|---|---|---|
| `RESEND_API_KEY` | worker only | Required when `MAIL_TEST_MODE=false`. Never in client code. |
| `MAIL_FROM` | worker only | Verified sender address in Resend. |
| `EMAIL_WEBHOOK_SECRET` | web only (webhook route) | From the Resend webhook settings. `whsec_...` value. |

## Run

```bash
docker compose up -d     # Postgres + Redis
npm run dev              # terminal 1: web on http://127.0.0.1:3000
npm run worker           # terminal 2: worker
npm run smoke:phase5     # needs server + worker + EMAIL_WEBHOOK_SECRET in .env
```

To turn on live sending: set `MAIL_TEST_MODE=false` in `.env`, put a real `RESEND_API_KEY` and a verified `MAIL_FROM` in `.env`, restart the worker and the dev server, then use "Send next 100 (live)" on the campaign Limits tab. Add a webhook in Resend for `https://<your-domain>/api/webhooks/mail` with events `email.delivered`, `email.opened`, `email.clicked`, `email.bounced` and `email.complained`, and put its signing secret in `EMAIL_WEBHOOK_SECRET`.

## Checks

- `npm run lint`: pass.
- `npm test`: 78 pass, 0 fail (new: webhook signature and parse tests, send stats tests, send schema and template tests, webhook event handler tests).
- `npm run build`: pass.
- `npm run smoke:worker`: 44 pass, 0 fail (new: live-mode send keeps the real recipient, no `[TEST]` prefix, idempotency key, provider id).
- `npm run smoke:phase5`: 49 pass, 0 fail. Covers send route guards, batch queue in test mode, worker send to `TEST_INBOX`, gap delay on the second mail, webhook 401/400 guards, delivered/opened/bounce/complaint events, replay guard, suppression entries, auto-pause with audit rows, dashboard stats.
- `npm run smoke:phase4`: 34 pass, 0 fail. `npm run smoke:auth`: 37 pass, 0 fail.
- `bash scripts/check-secrets.sh`: clean.

## Fixes during tests

- Send route rate limit raised from 5/min to 10/min so a batch flow and its checks fit in one window.
- Smoke script subject pattern fixed for the pretty-printed capture JSON.

## Not checked / not done

- No live send with a real Resend key. The key is still empty. No external API was called in Phase 5. Live mode was checked with a stub mailer in `smoke:worker`.
- No real Resend webhook delivery. The webhook was checked with locally signed Svix requests against the dev server.
- No browser visual check of the updated dashboard or Limits tab.
- The webhook needs a public HTTPS URL in production. Local checks use the dev server.
- AI writing and preview/approve arrive in Phase 6.

## External API notice (rule 22)

- Provider: Resend (also used for the webhook).
- Purpose: send campaign mail from your sender domain and report delivery events.
- Key name to create: Coldfire API key in Resend; and a webhook signing secret in Resend webhook settings.
- Env vars: `RESEND_API_KEY`, `MAIL_FROM`, `EMAIL_WEBHOOK_SECRET`.
- Location: worker only (`apps/worker`, `packages/mailer`) and the webhook route (`/api/webhooks/mail`). Never in client code.
- Current state: `RESEND_API_KEY` is empty, so the capture transport is used. No external API was called in Phase 5.
