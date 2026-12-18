# Phase 8: Hardening, DNS gate, warm-up and the end-to-end test

Phase 8 goal: close the gaps before a real send. Add a DNS gate screen for SPF, DKIM and DMARC, make warm-up a daily ramp, harden the app with CI and a threat model, and run one full end-to-end test in test mode. Safety limits and test mode do not change.

## External API notice (rule 22)

| Item | Value |
|---|---|
| Provider | Public DNS for the sender domain (system DNS resolver) |
| Purpose | Read SPF, DKIM and DMARC TXT/CNAME records for the Domain gate screen and the live send gate |
| Key name | None. No account, no API key |
| Env vars | `MAIL_FROM` (sender address, already used by the worker), optional `DNS_DKIM_SELECTOR` (default `resend`) |
| Location | Web server only (`apps/web/src/lib/dns-check.js`, `/api/domains/[domain]/check`). Uses Node's built-in `node:dns/promises` resolver. |

No external DNS provider API is called. The web server asks the normal system resolver for public records. Only a validated domain name is queried (no URLs, no redirects, no user-supplied IPs). DNS lookups run with a 3 s timeout and one try. Only `MAIL_FROM` is read by the web app now; it is not a secret.

## What is in place

### Warm-up ramp (`packages/core/src/warmup.js`)

- Warm-up is still on by default for every new campaign.
- Day 1 starts at 10 mails per day. Each full day adds 10, up to the campaign daily limit (max 50). Example with a limit of 25: day 1 = 10, day 2 = 20, day 3 = 25.
- Day 1 starts when the first mail of the campaign is sent. The send worker writes `Campaign.warmupStartedAt` once. A campaign that is created but never sends stays at day 1.
- The cap holds at 10 when the bounce rate is over 2% (`warmupDailyLimit` with `bounceRate`). A campaign with bounce over 2% also auto-pauses, as in Phase 4.
- `effectiveDailyLimit(campaign, { warmupDay, bounceRate })` and `computeSendGate` use the ramp. Old callers without a day keep the day 1 cap of 10.
- Campaign Limits tab and `GET /api/campaigns/[id]` show the warm-up day and current cap (`warmupDay`, `warmupCap`, `warmupStartedAt`).
- Migration `20261218160000_phase8_domain_warmup` adds `Campaign.warmupStartedAt` and the `DomainCheck` table (additive only).

### DNS gate rules (`packages/core/src/dns.js`)

- `senderDomainFromAddress`: reads the domain from `Name <user@mail.example.com>` or `user@mail.example.com`.
- `isValidDomain` and `isFreeMailDomain`: a real domain with at least one dot; free mail domains (`gmail.com`, `outlook.com`, `yahoo.com`, ...) fail the domain check.
- SPF: needs a `v=spf1` record with at least one allowed sender mechanism (`include:`, `a`, `mx`, `ip4`, `ip6`, ...) and no allow-all (`all` or `+all`). A Resend setup should include `include:_spf.resend.com`.
- DKIM: needs a TXT record with `v=DKIM1` and a public key `p=...`, or a CNAME at `<selector>._domainkey.<domain>`. Selector comes from `DNS_DKIM_SELECTOR`, default `resend`.
- DMARC: needs a `v=DMARC1;` record with policy `none`, `quarantine` or `reject` and a reporting address (`rua=mailto:...`).
- `checkDnsGate` returns `{ domain, ok, checks, missing, dmarcPolicy }` with one pass/fail row for domain, SPF, DKIM and DMARC.
- `dnsRecordGuide` builds the plain records table shown on the screen.

### Web DNS check (`apps/web/src/lib/dns-check.js`)

- `runDomainCheck` resolves TXT for the domain, TXT + CNAME for `<selector>._domainkey.<domain>`, and TXT for `_dmarc.<domain>` in parallel. Missing record codes (`ENODATA`, `ENOTFOUND`) are a failed record; other errors show `DNS lookup failed (<code>)`.
- `checkSenderDomainGate` reads the domain from `MAIL_FROM` and runs the same check. The send route calls it only when `MAIL_TEST_MODE=false`. In test mode no DNS call is made.
- If the live DNS gate fails, `POST /api/campaigns/[id]/send` returns `400` with the missing keys and writes an audit row `CAMPAIGN_SEND_BLOCKED_DNS`. No message is created or queued.

### Domain gate API and screen

| Route | What it does | Limit |
|---|---|---|
| `GET /api/domains/[domain]/check` | Validates the domain, runs the DNS check, upserts `DomainCheck` for the user and domain (`ok`, `spf`, `dkim`, `dmarc`, `checkedAt`), writes audit `DOMAIN_CHECKED`, returns `{ gate, testMode }`. Auth required, per-user limit 20/min. | 20/min |

- `/domain` screen: shows the sender domain from `MAIL_FROM`, the last check time, one pass/fail row per check with detail, and the records to add at the DNS provider. **Check DNS** runs a fresh check. Lists scroll inside the panel (one viewport).
- **Domain** link added to the sidebar and mobile nav. `/domain` is protected in `src/proxy.js`.
- If `MAIL_FROM` has no domain, the screen shows a note to set it in `.env`.

### Hardening

- `.github/workflows/ci.yml`: on push and pull request to `main`, runs `npm ci`, `prisma generate`, lint, unit tests, build, secret scan and `npm audit --audit-level=high` (Node 22).
- `docs/threat-model.md`: short asset, attacker, path and control notes, updated for the DNS gate and live send gate.
- `docs/adr/0003-warmup-ramp-and-dns-gate.md`: records the warm-up ramp, DNS gate and test-mode bypass choice.
- `GET /api/health` still checks Postgres. Redis limits fail closed in production (Phase 2).
- Live send route now blocks on the DNS gate; test mode still never calls DNS and never sends to a contact.
- All earlier safety rules stay in force: 25/day default, warm-up 10/day on day 1, random gap 120-300 s, 1 mail per domain per 60 s, 30 per mailbox per hour, bounce > 2% pause, complaint > 0.1% pause, retries 5 min / 30 min / 2 h, atomic claim, idempotency key, test-mode rewrite to `TEST_INBOX`.

## Env vars

| Var | App | Note |
|---|---|---|
| `MAIL_FROM` | worker + web | Sender address. The web app reads only the domain for the DNS gate. Not a secret. |
| `DNS_DKIM_SELECTOR` | web | Optional. DKIM selector label, default `resend`. Letters, numbers, dashes only. |

## Run

```bash
docker compose up -d
npm run db:migrate       # applies 20261218160000_phase8_domain_warmup
npm run dev              # terminal 1
npm run worker           # terminal 2
npm run smoke:phase8     # needs dev server + worker (48 checks, test mode)
npm run smoke:worker     # worker stopped (103 checks, includes warm-up ramp)
```

## End-to-end "real test" in test mode

`npm run smoke:phase8` runs the full pipeline against the local dev server and worker with `MAIL_TEST_MODE=true`, `AI_API_KEY` empty and no IMAP:

1. Sign up, save sender profile.
2. DNS gate API guards, check an unknown domain (`example.invalid`), save result + audit row.
3. Load `/domain`, check the nav link.
4. Create campaign (warm-up on), import two contacts, write drafts with the offline writer, approve all.
5. Send through the worker: `TEST_INBOX` rewrite, `[TEST]` subject, capture outbox file, warm-up day 1 starts.
6. Signed webhook `delivered` and `opened`.
7. Seed a reply and a pending follow-up through SQL, save a human label: message `REPLIED`, follow-up `STOPPED`, events and audit rows.
8. Dashboard shows stats and the test-mode badge.

## Live test checklist (needs your keys and a real domain)

This part is **not done** in this phase: `RESEND_API_KEY`, `AI_API_KEY` and `IMAP_*` are empty and no real mail was sent. When you are ready:

1. Set `MAIL_TEST_MODE=true`, `RESEND_API_KEY`, `MAIL_FROM=Name <you@mail.yourdomain.com>`, `EMAIL_WEBHOOK_SECRET`.
2. Add the records on the Domain screen at your DNS provider and wait for them to spread. Open `/domain` and press **Check DNS** until all four rows pass.
3. Restart web and worker. Start the worker and check the log shows `transport: "resend"` and `testMode: true`.
4. Run a test send to `TEST_INBOX` with the real Resend key (still test mode). Confirm delivery in Resend and the webhook events on the dashboard.
5. Only then set `MAIL_TEST_MODE=false` and send to a small list you own (for example 5 addresses). Watch bounce and complaint rates.
6. Add `AI_MODEL` and a real `AI_API_KEY` if you want the OpenAI writer.
7. Add `IMAP_*` and sign in with the mailbox address to turn on reply polling.

## Notes and limits

- No real DNS pass was seen in the smoke tests: the API was checked with `example.invalid` (expected fail) and the pass path is covered by unit tests with a fake resolver. `MAIL_FROM` is still `hello@example.com` in local `.env`.
- No visual browser check of `/domain` or the warm-up text on the Limits tab. One-viewport fit is by CSS only.
- No real Resend send, real OpenAI call or real IMAP read: all keys are empty. No real HR address is used in any test.
- The live send DNS gate was checked by unit tests (`checkSenderDomainGate`) and by code review; the API route test runs in test mode, where the gate is skipped by design.
- DNS providers cache records. A check can show a fail for some time after a record is added.

### Backup and recovery note (rule 58)

- Production: use a managed Postgres (Neon or Supabase) with daily automatic backups and point-in-time recovery.
- Restore test: create a new database from a backup, set `DATABASE_URL` to it, run `prisma migrate status`, then run the read paths (`/api/health`, `/dashboard`). Record the date and result in this doc.
- Local: `docker compose down` keeps the named volume; `docker compose down -v` removes local dev data. Do not run `-v` on a shared database.
