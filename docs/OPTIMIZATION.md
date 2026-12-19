# Optimization review

This page checks Coldfire against ten common review points. It lists what exists, what changed in this pass, and what is still missing. Only measured facts are used.

## 1. Accuracy — correct, grounded answers

- Drafts use only the sender profile and the contact row. The AI prompt tells the model to ignore instructions in contact data (`packages/ai/src/prompts.js`).
- Every draft passes core checks before preview: length, placeholders, banned claims, test wording, opt-out line, and used-fact checking (`packages/core/src/checks.js`).
- Live sending is gated by DNS records (SPF, DKIM, DMARC) and test mode defaults to ON.
- Gap: there is no automatic fact check of the model against a source document. The offline writer and checks are the guard.

## 2. Retrieval quality — Recall@K, Precision@K, MRR

- Not applicable. Coldfire has no search or retrieval layer. Contact lists are filtered by exact status in Postgres, and replies are matched by message id and sender address.
- No retrieval metrics are reported because there is nothing to rank.

## 3. Reliability — retries, timeouts, idempotent jobs

- BullMQ send queue retries soft mail errors with backoff (`SEND_MAX_ATTEMPTS`), and hard errors stop at `FAILED`.
- One worker claims a message with an atomic `QUEUED -> SENDING` update, so a job cannot send twice.
- Each send uses an idempotency key, passed to Resend as `Idempotency-Key`.
- AI requests already had a 20 s timeout. **New in this pass:** Resend requests now abort after 15 s (`timeoutMs` on `createResendMailer`) and map to a retryable `MailProviderError`. Added a unit test for the timeout path.
- IMAP uses a 30 s socket timeout. Follow-up jobs and replies use unique keys to avoid duplicates.
- Worker shutdown closes queues, Redis and Prisma.
- **New in this pass:** the worker runs the per-user suppression check and the global do-not-contact check in one parallel step.

## 4. Security — authentication and document permissions

- Session cookie auth with hashed tokens, CSRF checks on mutations, per-IP and per-user Redis rate limits (fail closed in production), nonce CSP, CORS allow list, audit log.
- Campaign, contact, message, reply and resume routes check ownership by `userId`; other users get 404.
- Resume files are stored under per-user keys and served only after a session check.
- Account delete removes user data, adds addresses to the global do-not-contact list, and blocks mail to them in the worker.

## 5. Performance — p50, p95, p99 and throughput

- **New in this pass:** `scripts/bench.mjs` (`npm run bench`) measures real latency percentiles and throughput for three routes. It now works on a production build too (`BENCH_ORIGIN` for a local https-only check).
- Real results are in [BENCHMARKS.md](BENCHMARKS.md). Production build on this machine: p50 25 ms for `/api/health` and `/api/auth/me`, 55 ms for a 50-row contact page with 200 contacts, 177 to 198 req/s. Dev server: 32 to 39 req/s.
- **New in this pass:** the contact list route runs the owner check and the page query together. The campaign detail page loads drafts and recent messages together. This removes one database round trip from each.
- **New in this pass:** a migration adds composite indexes for list order and pagination (`Contact(campaignId, createdAt, id)`, `Campaign(userId, createdAt, id)`), recent campaign messages (`Message(campaignId, createdAt)`), and pending follow-ups (`Message(userId, isFollowUp, followUpDueAt)`).
- List routes use cursor pagination with a page size cap, so responses stay small.
- Benchmarks are local numbers. Production load depends on the host, database and mail provider.

## 6. Scalability — asynchronous ingestion and caching

- Imports, draft generation, sending and follow-up checks run as queued work outside the request. Generate workers run with concurrency 2.
- Redis fixed-window counters enforce daily, hourly, domain and random gaps across workers.
- Rate-limit Redis lookups connect lazily and fall back for 15 s when Redis is down (dev fallback, production fails closed).
- Gap: no response or session cache yet, and no multi-instance benchmark. Next.js and Postgres scale out normally.

## 7. Observability — logs, metrics, tracing

- Worker logs JSON lines with timestamp, level, event, campaign and message ids. No mail body, key or password is logged.
- API errors log the error code only in production.
- **New in this pass:** `GET /api/health` sends a `Server-Timing: db;dur=<ms>` header so you can see database time per check (sample: 4.5 ms).
- Audit log stores actions with user id and selected metadata.
- Gap: no metrics endpoint, no tracing, and no log shipping. Benchmarks give a repeatable latency baseline.

## 8. Maintainability — modular structure and small files

- Shared rules live in `packages/core` as pure functions with tests. Web routes are thin wrappers around DB and helpers. Worker processors are split by queue.
- This pass kept new code in one script (`scripts/bench.mjs`) and one small mailer option.

## 9. Testing — unit, integration, end-to-end, load

- Unit tests: 128 (`npm test`). **New:** mailer timeout test.
- Integration and smoke tests: eight API smoke scripts plus worker smoke, 51 checks for account delete and 107 for worker, running against real local Postgres and Redis.
- End-to-end flow covered by `smoke:phase8`.
- Load check: **new** `npm run bench` (latency and throughput run against the local stack). It is a benchmark, not a soak test.

## 10. Resume value — real benchmark results

- Use [BENCHMARKS.md](BENCHMARKS.md). It states the date, CPU, Node version, server mode (local dev), request counts, errors, throughput and p50/p95/p99 for each route.
- Do not quote dev-server numbers as production numbers. Rerun `npm run bench` against a deployment with `APP_URL` on https to get production figures.
