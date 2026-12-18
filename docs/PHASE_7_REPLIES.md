# Phase 7: Reply detection, labels and follow-up

Phase 7 goal: read replies from the sender mailbox, match them to sent mail, label every reply, stop pending follow-ups on a human reply, and send at most one short follow-up after 4 days. Safety limits and test mode do not change.

## External API notice (rule 22)

| Item | Value |
|---|---|
| Provider | The user's mailbox IMAP server (for example Gmail with an app password) |
| Purpose | Read replies read-only, label them, match them to sent mail and stop or queue follow-ups |
| Key name | Mailbox app password (not the main account password) |
| Env vars | `IMAP_HOST`, `IMAP_PORT`, `IMAP_USER`, `IMAP_PASSWORD` |
| Location | Worker only (`apps/worker/src/imap.js`, `reply-poller.js`). The web app never reads IMAP. |

**No IMAP connection is made while these vars are empty.** The worker logs `imap_disabled` and runs the other queues. The poller opens `INBOX` read-only (`EXAMINE`), never changes flags and never moves mail. The password is not logged, not returned in API responses and not stored in the database.

The owner of the mailbox is the user with a `Mailbox` row for `IMAP_USER`, or the user account with that email. Sign in with the mailbox address for local use.

## What is in place

### Data model (migration `20261218120000_phase7_replies`)

- `ReplyLabel` enum: `INTERESTED`, `NOT_NOW`, `NO`, `AUTO_REPLY`, `UNCLEAR`.
- `Reply`: one row per incoming reply. `externalKey` is unique (IMAP mailbox + UID validity + UID), so a poll never adds the same reply twice. Stores sender, subject, text up to 4000 chars, label, `isOptOut`, `receivedAt`.
- `Message` new fields: `replyLabel`, `replyAt`, `repliedAt`, `followUpDueAt`, `followUpSentAt`, `followUpDisabled`, `isFollowUp`.
- New event types: `REPLY_LABELED`, `FOLLOWUP_QUEUED`, `FOLLOWUP_CANCELLED`, `FOLLOWUP_DISABLED`.

### Pure reply rules (`packages/core/src/replies.js`)

- `detectAutoReply`: checks `Auto-Submitted: auto-replied`, `X-Autoreply`, `Precedence: auto_reply` and common auto-reply text (out of office, automatic reply, on vacation, limited access to email).
- `detectOptOut`: STOP, unsubscribe, remove me, do not contact, take me off, opt out, no more emails, stop emailing.
- `classifyReply`: auto reply first, then hard no (`not interested`, `no, thank you`, `position filled`, `not hiring`, `regret to inform`, ...), then not now (`not right now`, `next quarter`, `future openings`, `keep my resume`, ...), then interested (`interested`, `schedule a call`, `tell me more`, `please send`, `interview`, ...), else `UNCLEAR`.
- `buildFollowUpMail`: short plain-text follow-up with greeting, company line when known, name, postal address and opt-out line. The body passes `runMailChecks`.
- `canSendFollowUp`: stops on reply, opt-out/suppression, paused/stopped campaign, disabled follow-up, max two mails and a follow-up that already exists.
- `followUpIdempotencyKey`: `followup:<campaignId>:<contactId>`. One follow-up per contact, ever.

### Worker: reply poller (`apps/worker/src/reply-poller.js`)

- Queue/worker loop: runs on worker start and then every 3 minutes (`IMAP` only when configured; an IMAP error logs `imap_poll_failed` and retries next round).
- Fetches recent INBOX mail (last 30 days, up to 100), ignores unknown senders and the sender's own address.
- Matches the From address to a contact of a message with `sentAt` set and status `SENT`, `DELIVERED`, `OPENED` or `REPLIED`.
- Stores a `Reply` row, then:
  - `AUTO_REPLY`: stores label and `REPLY_LABELED` event. Status stays the same. Pending follow-up stays queued.
  - Human reply (`INTERESTED`, `NOT_NOW`, `NO`, `UNCLEAR`): message becomes `REPLIED`, `repliedAt` is set, events `REPLIED` and `REPLY_LABELED` are written. Pending follow-up mail for that contact becomes `STOPPED` and `FOLLOWUP_CANCELLED` is written on the message.
  - `NO` or an opt-out word: adds a `SuppressionEntry` (`UNSUBSCRIBED` for opt-out words, `MANUAL` for a no), writes audit `SUPPRESSION_ADDED`, and stops other approved/queued mail for that address.
- No email address, reply text or IMAP password in logs. Audit rows have ids and labels only.

### Worker: follow-up (`apps/worker/src/followup-processor.js`, queue `q-followup`)

- When the send worker marks a first mail `SENT`, it sets `followUpDueAt = now + 4 days` and adds a delayed job `followup-<messageId>` to `q-followup`. A follow-up mail never schedules another job.
- At the due time, the worker checks the message:
  - Sends nothing if the message is a follow-up, replied, disabled, suppressed, already has a follow-up, or the campaign is `PAUSED`/`STOPPED`.
  - Otherwise creates one short follow-up message (`isFollowUp = true`, status `QUEUED`, idempotency key `followup:<campaignId>:<contactId>`), sets `followUpSentAt`, writes `FOLLOWUP_QUEUED`, and adds a normal `q-send` job.
  - If the campaign was `COMPLETED`, it moves back to `SENDING` for the follow-up. All safety limits, random gap, domain lock, test-mode rewrite and suppression checks still apply in the send worker.
- At most two mails per contact: one first mail and one follow-up.

### Web APIs (auth + CSRF + owner check + rate limit + audit)

| Route | What it does | Limit |
|---|---|---|
| `GET /api/replies` | List replies for the signed-in user. Query `limit` 1..100 (default 20), `cursor`, `label`. Returns `{ items, nextCursor }`. | 60/min |
| `PATCH /api/replies/[id]` | Save `{ label }`. Human label marks the mail `REPLIED` and stops pending follow-ups. `NO` or an opt-out reply adds a suppression entry. Writes `REPLY_LABELED` audit row and `SUPPRESSION_ADDED` when needed. | 60/min |
| `PATCH /api/messages/[id]/follow-up` | Body `{ stop: true }`. Turns follow-ups off for that contact (`followUpDisabled = true`, `followUpDueAt = null`), stops pending follow-up mail, writes `FOLLOWUP_DISABLED` event and audit row. | 60/min |

All queries filter by the session user id. Other users get `404`.

### Replies screen (`/replies`)

- **Replies** tab: label filter chips (All, Interested, Not now, No, Auto reply, Needs review), reply cards with sender, contact, campaign, date, subject, text snippet, opt-out badge, label badge, label select and **Save label** button. Latest 30 replies.
- **Follow-ups** tab: pending follow-ups with due date and **Stop follow-up** button, plus recent sent follow-ups with status. Maximum two mails per contact.
- Sidebar and mobile nav get a **Replies** link. The screen fits one viewport; lists scroll inside the panel.

## Env vars (Phase 7, worker only)

| Var | Note |
|---|---|
| `IMAP_HOST` | Example `imap.gmail.com`. Empty means polling is off. |
| `IMAP_PORT` | Default `993`. Port 993 uses TLS. |
| `IMAP_USER` | Mailbox address. Used to find the owner and as dedupe mailbox id. |
| `IMAP_PASSWORD` | Mailbox app password. Never logged. |

If only some IMAP vars are set, the worker fails fast and names the missing vars. It does not print values.

## Run

```bash
docker compose up -d
npm run dev              # terminal 1
npm run worker           # terminal 2 (logs imap: "disabled" while IMAP_* is empty)
npm run smoke:phase7     # needs the dev server (49 checks)
npm run smoke:worker     # worker stopped (99 checks, includes reply and follow-up flows)
```

To turn on reply polling: set all four `IMAP_*` vars in `.env` and restart the worker. Use a mailbox app password, not the account password. The worker log shows `imap: "enabled"`. The poller runs once at start and then every 3 minutes. No spam or mass IMAP read is done: it reads recent INBOX mail only.

## Notes and limits

- Reply labels are keyword rules, not an AI call. Unclear replies stay in `UNCLEAR` and show under **Needs review** for a human decision.
- `AUTO_REPLY` does not cancel a follow-up. All other labels do.
- A `NO` or an opt-out reply adds the address to the suppression list for all campaigns.
- Two known limits: no real IMAP mailbox was connected in this phase (credentials are empty), and the Replies screen was not viewed in a browser. One-viewport fit is by CSS only.
- The IMAP adapter is read-only and does not mark mail as read. It fetches INBOX mail from the last 30 days each round and relies on the unique `externalKey` for dedupe.
