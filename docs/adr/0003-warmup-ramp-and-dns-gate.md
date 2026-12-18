# ADR 0003: Warm-up ramp and DNS gate

Date: 2026-12-18
Status: Accepted

## Context

Phase 4 added a simple warm-up switch: when `campaign.warmup` is true, the daily limit is capped at 10. The design (section 3.8 and 3.5) asks for a ramp: day 1 starts at 10 mails and the daily cap rises only when bounce is under 2%, up to the campaign target. The design also asks for launch gates: SPF, DKIM and DMARC must pass before live mail, and the Launch button stays off until they do.

## Decision

### Warm-up ramp

- Add `Campaign.warmupStartedAt` (nullable). The send worker sets it once, on the first sent mail of a warm-up campaign. A created campaign that never sends stays at day 1.
- Day number = `floor((now - warmupStartedAt) / 24h) + 1`, capped at 5.
- Daily cap = `min(campaign.dailyLimit, 10 + 10 * (day - 1))`, capped at 50. If the bounce rate is over 2%, the cap holds at 10.
- `effectiveDailyLimit(campaign, { warmupDay, bounceRate })` takes the day as an option. Callers without it keep the old day 1 cap of 10, so old tests and code do not change. The worker counts campaign mail statuses to get the bounce rate only when warm-up is on and has started.
- No new queue or job. The existing send gate uses the ramp value.

### DNS gate

- Pure checks live in `packages/core/src/dns.js`: domain (real, not free mail), SPF (v=spf1, provider mechanism, no allow-all), DKIM (v=DKIM1 with `p=`, or CNAME at `<selector>._domainkey`), DMARC (v=DMARC1, policy none/quarantine/reject, `rua=`).
- The web server reads public DNS with Node's built-in `node:dns/promises` resolver. No new external API, account or key. Timeout 3 s, one try, parallel lookups, only validated domain names.
- `GET /api/domains/[domain]/check` runs the check, caches the result per user and domain in `DomainCheck`, and writes an audit row. The `/domain` screen shows the results and the records to add.
- `POST /api/campaigns/[id]/send` calls `checkSenderDomainGate` only when `MAIL_TEST_MODE=false` and refuses with `400` (audit `CAMPAIGN_SEND_BLOCKED_DNS`) when the gate fails. **Test mode skips DNS on purpose:** every test mail is rewritten to `TEST_INBOX`, so a real domain is not needed to test the flow.

## Alternatives considered

- **Ramp from campaign `createdAt`:** rejected. A user can create a campaign and send a week later; warm-up must start with the first real send.
- **Separate `/api/campaigns/[id]/launch` route:** rejected for now. The existing send route is the launch action; gating it in live mode covers the requirement without a second state.
- **Third-party DNS API (for example a DNS-over-HTTPS service):** rejected. It adds a provider, a key and an external dependency for a simple TXT/CNAME lookup.
- **DKIM selector as a request parameter:** rejected. It comes from server env `DNS_DKIM_SELECTOR`, so a user cannot probe arbitrary names through the route.

## Consequences

- Live sending depends on public DNS being reachable from the web server. If DNS times out, live send is refused until the check passes. Test mode is not affected.
- A user with a new domain sees the exact missing record and can retry on `/domain`.
- The warm-up ramp means a warm-up campaign with a limit of 25 sends 10 on day 1, 20 on day 2, then 25. Bounce over 2% pauses the campaign and holds the cap at 10.
- The check API is a `GET` that writes a cache row and an audit row. It has no side effect on sending, so no CSRF token is required.
