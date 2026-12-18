# Coldfire Build Progress

Rule: each phase gets 2-3 meaningful commits, pushed to `main`. Each phase ends with a short wrap-up: what is done, checks run, what could not be checked.

## Phase overview

| Phase | Goal | Status |
|---|---|---|
| 1 | Project setup, accounts list, domain plan | Done (accounts await user) |
| 2 | Database, app skeleton, auth | Done |
| 3 | Sender profile, campaign, import cleaner | Done |
| 4 | Queue, worker, safety limits (test mode) | Done |
| 5 | Live sending, webhook, dashboard | Done |
| 6 | AI writing, checks, preview/approve | Done |
| 7 | Reply detection, labels, follow-up | Done |
| 8 | Hardening, DNS gate, warm-up, real test | Done |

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

## Phase 3 wrap-up (2026-12-15)

**Done**
- `packages/core`: list cleaner (formats, invalid/duplicate/suppressed/role reasons, 5000 row cap, CSV export with formula guard), suppression file, profile/campaign/import zod schemas, unit tests.
- API: profile GET/PUT, resume POST/GET/DELETE (PDF magic bytes, MIME, 2 MB cap, private local storage, owner-only download), campaigns list/create/detail with cursor pagination and ownership checks, bulk import clean report, contacts pagination.
- Screens: `/profile` 2-step wizard, `/campaigns` list with pagination, `/campaigns/new` form, `/campaigns/[id]` tabs (Import / Contacts / Limits), sidebar + mobile nav links, dashboard step links.
- Smoke test `scripts/smoke-phase3.sh` (59 checks), `npm run smoke:phase3`.
- Docs: `docs/PHASE_3_CAMPAIGNS.md`, README, setup guide, progress, standards audit log.

**Checks**
- `npm run lint`: pass.
- `npm test`: 31 pass, 0 fail (21 old + 10 new cleaner/schema tests).
- `npm run smoke:auth`: 37 pass, 0 fail (rerun for Phase 1/2 regression).
- `npm run build`: pass (checked after the Phase 3 screens).
- `npm run smoke:phase3`: 59 pass, 0 fail against the dev server; covers auth, CSRF, validation, 413 oversize, owner isolation, clean report counts, re-import duplicates, 5000 row cap, page 200/303 and audit rows.
- `bash scripts/check-secrets.sh`: clean.
- Phase 1 checks rerun: compose config valid, containers healthy, dev server HTTP 200.

**Fixes during tests**
- Smoke script: native curl on Windows cannot open MSYS `/tmp` paths inside `-F`; script now uses `cygpath -m`.
- Smoke script: contact count used `grep -c` (lines) instead of occurrence count; fixed.

**Not checked / not done**
- No visual browser check on desktop, tablet or mobile. One-viewport fit is by CSS design only.
- S3/R2 resume storage not built: needs the user's keys. Local dev storage is used.
- No suppression screen, campaign edit or delete yet.
- No external API calls yet. No mail is sent.

## Phase 4 wrap-up (2026-12-16)

**Done**
- `packages/core/src/safety.js`: daily cap (25, warm-up 10), hourly cap (30 per mailbox), random gap 120-300 s, 1 mail per domain per 60 s, bounce >2% / complaint >0.1% pause rule, retry backoff 5 min / 30 min / 2 h, test-mode rewrite helpers.
- `packages/mailer`: `prepareMail`, capture transport (private local outbox `.data/outbox`), Resend adapter (not called while `RESEND_API_KEY` is empty).
- `apps/worker`: worker on BullMQ queue `q-send`, atomic `QUEUED -> SENDING` claim, suppression check, safety gate, retry with backoff, campaign health check + auto-pause, JSON logs, clean shutdown.
- Web: `POST /api/campaigns/[id]/test-send`, BullMQ producer, Limits tab test-send button + latest messages table, test-mode notice.
- Tests: `packages/core/test/safety.test.js`, `packages/mailer/test/mailer.test.js`, `apps/worker/test/env.test.js`; `scripts/smoke-worker.mjs` (38 checks); `scripts/smoke-phase4.sh`.
- Docs: `docs/PHASE_4_WORKER.md`, README, setup guide, this file, standards audit log.

**Checks**
- `npm run lint`: pass.
- `npm test`: 61 pass, 0 fail.
- `npm run build`: pass.
- `npm run smoke:worker`: 38 pass, 0 fail.
- `npm run smoke:phase4`: 34 pass, 0 fail (dev server + worker running). Covers auth/CSRF/owner checks, zod limits, queue + worker send, `TEST_INBOX` rewrite in the capture outbox, `[TEST]` subject, gap delay on the second mail, audit rows, paused campaign refusal and the campaign page.
- `npm run smoke:auth`: 37 pass, 0 fail. `npm run smoke:phase3`: 59 pass, 0 fail.
- `bash scripts/check-secrets.sh`: clean.

**Fixes during tests**
- Smoke script: the first imported contact can be either address (same `createdAt`), so it reads the sent address from the DB.
- Test-send route now accepts a `COMPLETED` campaign in test mode, so a second test mail can run after the first one completes the campaign. Paused and stopped campaigns are still refused.

**Not checked / not done**
- No visual browser check of the updated Limits tab.
- No live send and no external API call. Resend is planned for Phase 5 (`RESEND_API_KEY`, `MAIL_FROM`, worker only; capture transport used now).
- Webhook, dashboard send stats and AI writing are not built yet.

## Phase 5 wrap-up (2026-12-17)

**Done**
- `packages/core`: Svix webhook signature check + timestamp window, Resend event mapping (`webhook.js`), shared campaign health checker (`campaign-health.js`), dashboard send stats (`stats.js`), `sendSchema`, `buildIntroMail` alias for live mail.
- Web: `POST /api/campaigns/[id]/send` batch send API (auth, CSRF, owner, 10/min, limit 1..500, unique key per contact, rollback on Redis failure, audit with live flag), Limits tab send button with live confirm, `POST /api/webhooks/mail` (signature check, size cap, rate limit, replay guard, delivered/opened/bounced/complained handling, suppression, auto-pause), dashboard send stats with mode notice.
- Worker: uses the shared campaign health checker. Live mode uses Resend with `MAIL_TEST_MODE=false` + `RESEND_API_KEY`; test mode still rewrites every recipient to `TEST_INBOX`.
- Tests: `packages/core/test/webhook.test.js`, `stats.test.js`, `apps/web/src/lib/mail-events.test.js`, live-mode checks in `scripts/smoke-worker.mjs`, `scripts/smoke-phase5.sh` (49 checks).
- Docs: `docs/PHASE_5_LIVE_SEND.md`, README, setup guide, this file, standards audit log.

**Checks**
- `npm run lint`: pass.
- `npm test`: 78 pass, 0 fail.
- `npm run build`: pass.
- `npm run smoke:worker`: 44 pass, 0 fail.
- `npm run smoke:phase5`: 49 pass, 0 fail (dev server + worker + local `EMAIL_WEBHOOK_SECRET`). Covers send guards, batch queue, test-inbox rewrite, gap delay, webhook 401/400 guards, delivered/opened/bounce/complaint events, replay guard, suppression, auto-pause, dashboard stats.
- `npm run smoke:phase4`: 34 pass, 0 fail. `npm run smoke:auth`: 37 pass, 0 fail.
- `bash scripts/check-secrets.sh`: clean.

**Not checked / not done**
- No live send with a real Resend key and no real Resend webhook delivery. No external API was called. Live mode checked with a stub mailer; webhook checked with locally signed requests.
- No visual browser check of the dashboard or the Limits tab.
- AI writing, preview/approve arrive in Phase 6.

## Phase 6 wrap-up (2026-12-17)

**Done**
- `packages/core`: `checks.js` (12 check codes: footer, numbers, banned claims, links, placeholders, greeting, used facts, similarity key), `NEEDS_REVIEW` status + transitions, `generateSchema` (limit 1..200) and `messageEditSchema`, `GENERATE_QUEUE_NAME = "q-generate"`.
- `packages/ai`: prompt with prompt-injection guard, validation of JSON output and facts, offline writer (default when `AI_API_KEY` is empty, no network), OpenAI chat writer (JSON output, temperature 0.4, token cap, 20 s timeout, no redirects, retryable vs hard errors), `createWriterFromConfig`.
- Migration `20261217143000_phase6_ai_drafts`: `MessageStatus.NEEDS_REVIEW`, events `GENERATED`, `CHECK_FAILED`, `APPROVED`.
- Worker: `q-generate` worker (concurrency 2) with retry once, one repair pass with the issue list, `DRAFT` or `NEEDS_REVIEW`, template fallback on writer error, similarity guard against all campaign mail, idempotency key `ai:<campaignId>:<contactId>`. Worker env adds `AI_PROVIDER`, `AI_API_KEY`, `AI_MODEL` (names only in errors).
- Web APIs: generate, edit, approve, regenerate, approve-all, and `send` queues approved drafts first (falls back to Phase 5 template send when no approved mail exists). All with auth, CSRF, owner check, rate limits and audit rows. Approve re-runs the checks against all other campaign mail, drafts included.
- UI: Preview tab (generate batch, approve all that pass, draft cards with status badge, issue labels, subject/body edit, Save/Approve/Regenerate, read-only when approved).
- Tests: `packages/core/test/checks.test.js`, `packages/ai/test/writer.test.js`, new env tests, 19 new draft checks in `scripts/smoke-worker.mjs`, `scripts/smoke-phase6.sh` (84 checks, `npm run smoke:phase6`).
- Docs: `docs/PHASE_6_AI.md` (with OpenAI rule 22 notice), README, setup guide, this file, standards audit log.

**Checks**
- `npm run lint`: pass.
- `npm test`: 96 pass, 0 fail.
- `npm run build`: pass.
- `npm run smoke:worker`: 63 pass, 0 fail.
- `npm run smoke:phase6`: 84 pass, 0 fail (dev server + worker, offline writer, `AI_API_KEY` empty). Covers generate guards, drafts + events, edit/approve/regenerate guards, footer failure, similar draft -> NEEDS_REVIEW, edit fix -> approve, approve-all, approved send in test mode, page Preview tab.
- `npm run smoke:auth` 37, `smoke:phase3` 59, `smoke:phase4` 34, `smoke:phase5` 49: all pass.
- `bash scripts/check-secrets.sh`: clean. `npm audit`: 0 vulnerabilities.

**Fixes during tests**
- Approve check now compares against all other campaign mail (drafts too), so two similar drafts cannot both be approved. Approve-all excludes the drafts being approved from the base key list and adds each as it passes.
- Generate rate limit set to 10/min per user (smoke test guards plus two batches fit under it).

**Not checked / not done**
- No real OpenAI call: `AI_API_KEY` is empty. Request shape, JSON parsing and error handling are checked with a stub fetch in unit tests.
- No visual browser check of the Preview tab. One-viewport fit is by CSS design only (the draft list scrolls inside the panel).
- Offline writer makes at most two distinct bodies per campaign; other contacts hit `SIMILAR` and need an edit, regenerate or a real AI key.

## Dependency fix (2026-12-17)

- Fixed the 4 high `npm audit` issues in the Prisma CLI tooling without a Prisma major upgrade: root npm overrides pin `deepmerge-ts` 8.0.2 and `effect` 3.22.6 while Prisma stays at 6.19.3. Lockfile regenerated and installed with `npm ci`. See `docs/adr/0002-prisma-tooling-dependency-overrides.md`.
- `apps/web/next.config.mjs` now loads the monorepo root `.env` with `process.loadEnvFile` (existing env vars win), so the web app keeps one env file with the worker after a clean install.
- Checks: `npm audit` and `npm audit --omit=dev` 0 vulnerabilities; `prisma generate`, `validate`, `migrate status` pass; `npm run lint`, `npm test` (78), `npm run build` pass; all smoke suites pass (37/59/44/34/49); secret scan clean.

## Phase 7 wrap-up (2026-12-18)

**Done**
- Schema/migration `20261218120000_phase7_replies`: `Reply` table, `ReplyLabel` enum, message reply/follow-up fields, event types `REPLY_LABELED`, `FOLLOWUP_QUEUED`, `FOLLOWUP_CANCELLED`, `FOLLOWUP_DISABLED`.
- `packages/core/src/replies.js`: auto-reply detection (headers + text), opt-out words, 5-label classifier (`INTERESTED`, `NOT_NOW`, `NO`, `AUTO_REPLY`, `UNCLEAR`), follow-up mail builder that passes mail checks, follow-up eligibility rule (max two mails), reply address parser; zod schemas for label update, reply list and follow-up stop; unit tests.
- Worker: read-only IMAP adapter (`imapflow` + `mailparser`, `IMAP_*` worker only), reply poller loop (3 min, off when `IMAP_*` empty), reply processor (dedupe by unique externalKey, unknown sender ignored, auto-reply keeps follow-up, human reply marks `REPLIED` + stops pending follow-ups, `NO`/opt-out suppresses address), follow-up processor and `q-followup` queue (4-day delayed check, one short follow-up through normal `q-send` safety limits, no third mail), send processor schedules the delayed check.
- Web: `GET /api/replies`, `PATCH /api/replies/[id]`, `PATCH /api/messages/[id]/follow-up`; `/replies` screen with Replies and Follow-ups tabs, label filter, label save, stop follow-up; Replies nav link. All APIs check auth, CSRF, owner, zod input, rate limit and write audit rows.
- Tests: `packages/core/test/replies.test.js` (8), 3 new worker env tests, Phase 7 section in `scripts/smoke-worker.mjs` (99 total checks), `scripts/smoke-phase7.sh` (49 checks, `npm run smoke:phase7`).
- Docs: `docs/PHASE_7_REPLIES.md` (with rule 22 IMAP notice), README, setup guide, this file, standards audit row, `.env.example` IMAP note.

**Checks**
- `npm run lint`: pass.
- `npm test`: 107 pass, 0 fail.
- `npm run build`: pass (new routes `/replies`, `/api/replies`, `/api/replies/[id]`, `/api/messages/[id]/follow-up`).
- `npm run smoke:worker`: 99 pass, 0 fail.
- `npm run smoke:phase7`: 49 pass, 0 fail (dev server). Covers list guards, label filter, pagination guards, owner isolation, page and nav, relabel to NO + suppression + follow-up stop, label save, stop follow-up guards and effect.
- `npm run smoke:auth` 37, `smoke:phase3` 59, `smoke:phase4` 34, `smoke:phase5` 49, `smoke:phase6` 84: all pass.
- `bash scripts/check-secrets.sh`: clean. `npm audit`: 0 vulnerabilities.

**Fixes during tests**
- Smoke script expected 403 for an unauthenticated GET; route returns 401. Test now expects 401.
- Smoke script relabel test cancels Riya's pending follow-up before the stop-route test; the pending follow-up is requeued to test the stop route directly.

**Not checked / not done**
- No real IMAP mailbox was connected: `IMAP_*` are empty. The real `imapflow` adapter was not run live; the poller logic, dedupe, classification, follow-up and send scheduling are checked with injected/fake IMAP messages against local Postgres.
- No visual browser check of the `/replies` screen. One-viewport fit is by CSS only (lists scroll inside the panel).
- Mailbox owner mapping uses a `Mailbox` row or user account with email = `IMAP_USER`. No mailbox connect UI yet.
- Reply labels use keyword rules, not AI. Unclear replies stay in `UNCLEAR` for human review.

## Phase 8 wrap-up (2026-12-18)

**Done**
- Schema/migration `20261218160000_phase8_domain_warmup`: `Campaign.warmupStartedAt`, `DomainCheck` table; additive only.
- `packages/core/src/warmup.js`: day 1 = 10/day, +10/day up to the campaign limit (max 50), cap holds at 10 when bounce is over 2%. `effectiveDailyLimit` and `computeSendGate` take `warmupDay` and `bounceRate`; old callers unchanged.
- `packages/core/src/dns.js`: domain check (real domain, no free mail), SPF check (provider mechanism, no allow-all), DKIM check (TXT public key or CNAME), DMARC check (policy + `rua`), `checkDnsGate`, `dnsRecordGuide`.
- Web: `apps/web/src/lib/dns-check.js` reads public TXT/CNAME with Node's built-in resolver (no new external API or key, 3 s timeout, one try, validated domain only); `GET /api/domains/[domain]/check` (auth, 20/min per user, per-user cache, audit `DOMAIN_CHECKED`); `/domain` screen and nav link; live send route calls the DNS gate when `MAIL_TEST_MODE=false` and returns 400 with audit `CAMPAIGN_SEND_BLOCKED_DNS`; test mode skips DNS.
- Worker: warm-up day from `warmupStartedAt`, sets it on the first sent mail, passes day and bounce rate into the send gate; logs `warmupDay` on delay.
- Campaign Limits tab and `GET /api/campaigns/[id]` show warm-up day and cap; form hint updated.
- Hardening: `.github/workflows/ci.yml` (lint, tests, build, secret scan, audit), `docs/threat-model.md`, ADR 0003; `.env.example` adds `DNS_DKIM_SELECTOR`; web env reads `MAIL_FROM` and `DNS_DKIM_SELECTOR`.
- Tests: `packages/core/test/warmup.test.js` (5), `packages/core/test/dns.test.js` (6), `apps/web/src/lib/dns-check.test.js` (6); `scripts/smoke-worker.mjs` warm-up ramp section (103 total); `scripts/smoke-phase8.sh` end-to-end test in test mode (48 checks, `npm run smoke:phase8`).
- Docs: `docs/PHASE_8_HARDENING.md` (with rule 22 DNS notice and live test checklist), threat model, ADR 0003, README, setup guide, Phase 4 warm-up line, standards audit row, this file.

**Checks**
- `npm run lint`: pass.
- `npm test`: 124 pass, 0 fail.
- `npm run build`: pass (new routes `/domain`, `/api/domains/[domain]/check`).
- `npm run smoke:worker`: 103 pass, 0 fail (worker stopped).
- `npm run smoke:phase8`: 48 pass, 0 fail (dev server + worker, test mode, offline writer, capture transport). Covers DNS gate API guards and `example.invalid` fail, domain page and nav, campaign warm-up start/cap, drafts + approve-all, approved send to `TEST_INBOX`, signed delivered/opened webhook, reply label + follow-up stop, dashboard.
- Regressions: `smoke:auth` 37, `smoke:phase3` 59, `smoke:phase4` 34, `smoke:phase5` 49, `smoke:phase6` 84, `smoke:phase7` 49: all pass.
- `bash scripts/check-secrets.sh`: clean. `npm audit`: 0 vulnerabilities.

**Not checked / not done**
- No real DNS pass: local `MAIL_FROM` is `hello@example.com`; pass path checked with a fake resolver in unit tests. The check API was tested with `example.invalid` (expected fail).
- No real Resend send, OpenAI call or IMAP read: keys are empty. No real HR address was used. The live DNS block was tested by unit tests (`checkSenderDomainGate`), not against a live-mode server.
- No browser visual check of `/domain` or the warm-up text on the Limits tab. One-viewport fit is by CSS only.
- Admin panel is still an open item (see threat model). Account delete was added after this phase (see below).

## Account delete wrap-up (2026-12-18)

**Done**
- Migration `20261218180000_account_delete`: global `DoNotContact` table (`email` unique, `reason`, `createdAt`), additive only.
- `DELETE /api/account` (auth, CSRF, 5/min per user, strict body `{ confirm: "DELETE", password }`): password checked with Argon2id, refused attempts audited, one transaction adds all user addresses to the do-not-contact list (`skipDuplicates`), writes `ACCOUNT_DELETED` audit row with no user id and no emails, deletes the user (cascade all data). Resume folder removed. Session cookie cleared.
- Addresses added: contact emails of the user's campaigns, suppression entries, reply sender addresses and the account email (lowercased, deduped).
- Safety: import cleaner marks global do-not-contact addresses `SUPPRESSED`; send worker stops a matching message as `STOPPED` / `DO_NOT_CONTACT` before claim or provider call (test mode and live).
- Web: `/account` page with data counts and danger zone (current password + typed `DELETE` required), Account nav link, `/account` protected in proxy.
- Tests: core validator test, `apps/web/src/lib/account.test.js` (2), worker DNC stop checks in `smoke:worker` (107 total), `scripts/smoke-account.sh` (51 checks, `npm run smoke:account`).
- Docs: `docs/ACCOUNT_DELETE.md`, README, setup guide, threat model, standards audit row, this file.

**Checks**
- `npm run lint`: pass. `npm run build`: pass.
- `npm test`: 127 pass, 0 fail.
- `npm run smoke:worker`: 107 pass, 0 fail.
- `npm run smoke:account`: 51 pass, 0 fail (dev server).
- Regressions: `smoke:auth` 37, `smoke:phase3` 59, `smoke:phase4` 34, `smoke:phase5` 49, `smoke:phase6` 84, `smoke:phase7` 49, `smoke:phase8` 48: all pass.
- `bash scripts/check-secrets.sh`: clean. `npm audit`: 0 vulnerabilities.

**Not checked / not done**
- Visual check done in local Chromium: `/account` and the mobile nav at 1440x1000, 390x844 and 360x740. The delete card stretched to full height before; it now fits its content.
- No real mail or external API call (test mode, keys empty).

## Commit log (main)

- Phase 0 (repo baseline): `1c40ed0` docs, `b1c8f4f` README+gitignore, `4f5c89c` standards+ADR, `7923e0b` secret scan.
- Phase 1: `3706ecb` workspace+web scaffold, `29c3fe8` setup docs+progress.
- Phase 2: `125fa31` schema+core, `da3b768` secret scan fix, `4905f4e` auth+security, `9ce76e3` app screens + Phase 2 docs.
- Phase 3: `606f91e` cleaner+suppression+schemas, `0bfbbc6` profile/resume/campaign/import APIs, `40835d7` screens, smoke test + Phase 3 docs.
- Phase 4: `4756cfd` safety rules+template+mailer adapters, `6ef030d` BullMQ queue+worker+test-send API, `2db174c` Limits tab UI, smoke-phase4 + Phase 4 docs.
- Phase 5: `8e2d03d` signed mail webhook + event handling + shared health check, `492754a` batch send API + Limits tab send button + live-mode worker checks, final commit: dashboard send stats, smoke-phase5 + Phase 5 docs.
- Audit fix: `f85e323` override vulnerable Prisma tooling deps and load root env in web.
- Phase 6: `5d4f233` AI writer package + mail checks + draft states, `a4e7d28` draft generation worker + review APIs + approved send path, final commit: Preview tab, smoke-phase6 + Phase 6 docs.
- Phase 7: `cd15dec` reply labels/model + follow-up core rules, `b0adaf9` IMAP reply poller + follow-up worker + smoke-worker checks, final commit: Replies screen, reply/follow-up APIs, smoke-phase7 + Phase 7 docs.
- Phase 8: `4e1c9a3` warm-up ramp + DNS gate rules + migration, `c9e220a` domain gate screen/API + live send gate + worker warm-up + CI, final commit: smoke-phase8 + worker warm-up checks + Phase 8 docs.
- Account delete: feature commit: schema/migration + delete service + endpoint + `/account` screen + DNC enforcement; final commit: smoke-account + worker DNC checks + docs.
