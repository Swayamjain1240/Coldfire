# Account delete with confirm step and do-not-contact list

Goal: let a signed-in user delete their account. The delete needs a confirm step, removes all user data, removes resume files, adds every address tied to the user to a global do-not-contact list, and writes audit rows. Test mode and all safety rules stay the same.

## Endpoint

`DELETE /api/account`

| Guard | Detail |
|---|---|
| Auth | Session required. Signed-out requests are refused (CSRF check runs first, so a signed-out write gets `403`). |
| CSRF | Double-submit token + `Origin` check. |
| Rate limit | 5 requests per minute per user. |
| Body | Strict JSON: `{ "confirm": "DELETE", "password": "<current password>" }`. Unknown fields fail. `confirm` must be exactly `DELETE` (case-sensitive). |
| Password | Checked with Argon2id against the stored hash. Wrong password returns `400` with a `password` field error. |
| Response | `{ deleted: true, addresses, doNotContactAdded, counts: { campaigns, contacts, messages, replies, suppressions, domainChecks, mailboxes } }`. |

Wrong confirm text, missing password, unknown fields or a wrong password do not delete anything. Each refused attempt writes an audit row `ACCOUNT_DELETE_REFUSED` with the reason (`INVALID_CONFIRM` or `BAD_PASSWORD`). The route never takes a user id from the client: only the signed-in user can be deleted.

## What the delete does

Service: `apps/web/src/lib/account.js`.

1. **Collect addresses** (`collectUserAddresses`): all contact emails from the user's campaigns, all suppression entries, all reply sender addresses, and the account email. Emails are trimmed, lowercased and deduplicated.
2. **Add to the do-not-contact list:** insert into `DoNotContact` with reason `ACCOUNT_DELETED` and `skipDuplicates: true`. An address already on the list keeps its old reason (for example `MANUAL`). The list is global and has no user foreign key, so it survives the delete.
3. **Audit row:** `AuditLog` with `userId = null`, action `ACCOUNT_DELETED`, meta `{ deletedUserId, addresses, doNotContactAdded, counts }`. No email address or mail body is in the meta.
4. **Delete the user row:** `User` delete cascades sessions, sender profile, campaigns, contacts, messages, events, replies, suppressions, mailboxes and domain checks. Existing audit rows stay with `userId` set to `null` (FK `onDelete: SetNull`).
5. **Remove resume files:** `deleteUserResumes(userId)` removes the user's private folder under `.data/resumes/<userId>` after the transaction.
6. **Clear the session cookie:** the response clears `coldfire_session`. The old session row is already gone with the cascade.

All steps run inside one database transaction for the do-not-contact insert, audit row and user delete. If the transaction fails, nothing is deleted.

### Data model (migration `20261218180000_account_delete`)

- New table `DoNotContact`: `id`, `email` unique, `reason` (default `ACCOUNT_DELETED`), `createdAt`, index on `createdAt`. Additive only.
- No other schema changes. No new env vars.

## Safety rule: do-not-contact is enforced

- **Import cleaner** (`POST /api/campaigns/[id]/import`): reads the global `DoNotContact` list with the user's suppression list and marks matching rows as `SUPPRESSED`. They are never added as contacts.
- **Send worker** (`apps/worker/src/processor.js`): before any send (test mode or live, first mail or follow-up), checks `DoNotContact` for the recipient email. Match: the message becomes `STOPPED` with `lastError: "Do-not-contact address."` and event `STOPPED` with `{ reason: "DO_NOT_CONTACT" }`. No provider call and no capture file is made. This runs after the per-user suppression check and before the safety gate, atomic claim and test-mode rewrite.
- Existing limits, warm-up ramp, random gap, domain lock, hourly cap, bounce/complaint pause, retries, idempotency and test-mode rewrite to `TEST_INBOX` do not change.

## Account screen (`/account`)

- Protected page (`src/proxy.js`), **Account** link in the sidebar and mobile nav. The mobile nav wraps on narrow screens.
- Shows data counts (campaigns, contacts, messages, replies) and a **Delete account** danger zone.
- Confirm step: enter the current password and type `DELETE`. The **Delete account permanently** button stays off until both are filled and the confirm text is exactly `DELETE`.
- On success the app navigates to `/` with the session gone. Errors show inline.

## Tests

- Unit: `packages/core/test/validators.test.js` (confirm/password/strict body), `apps/web/src/lib/account.test.js` (address dedupe + include account email; delete service adds do-not-contact rows, writes audit with no user id, deletes the user, removes resumes).
- Worker: `scripts/smoke-worker.mjs` section 5b adds a do-not-contact address and checks `STOPPED` / `DO_NOT_CONTACT` with no new outbox mail.
- API + page: `scripts/smoke-account.sh` (51 checks, `npm run smoke:account`). Covers auth/CSRF/body guards, wrong confirm, wrong password, unknown field, refused audit rows, import cleaner suppression, `/account` page and nav, successful delete (5 addresses, 4 new because one pre-existed, old reason kept), every user table emptied, resume folder removed, audit rows preserved with no user id, session cleared, old login fails, other user data untouched, second user delete.

## Run

```bash
docker compose up -d
npm run db:migrate       # applies 20261218180000_account_delete
npm run dev              # terminal 1
npm run smoke:account    # dev server only (51 checks)
npm run smoke:worker     # worker stopped (107 checks, includes do-not-contact stop)
```

## Notes and limits

- Checked `/account` in the local browser at 1440x1000, 390x844 and 360x740: no horizontal overflow, the delete card fits its content, and the mobile nav wraps cleanly to two rows with the Account link active. On short screens the main area scrolls.
- Test mode stays on and no real mail is sent by any test. Deleted test users leave audit rows with `userId = null` (by design) and any test do-not-contact rows are cleaned up by the smoke script.
- Active BullMQ jobs for deleted messages finish as skipped (`MESSAGE_NOT_FOUND`). Any remaining Redis limit keys expire on their own.
- The account email itself is added to the do-not-contact list, along with all contact, suppression and reply addresses.
