# Phase 3: Sender profile, campaign and import cleaner

Phase 3 goal: save the sender profile and resume, create campaigns with safe limits, paste a big email list, and get a clean report before any mail is written or sent.

## What is in place

- **Core rules (`packages/core`):** `cleaner.js` (parse pasted text, validate, remove bad rows with a reason, CSV export), `suppression.js` (lowercase email sets), profile/campaign/import zod schemas.
- **Sender profile API:** GET and PUT `/api/profile`; upload, download and remove resume at `/api/profile/resume`.
- **Resume storage:** private local folder `.data/resumes` in development (gitignored). Files are stored under random keys, never under the user's file name. PDF check uses both MIME type and `%PDF-` magic bytes; max 2 MB.
- **Campaign API:** list (cursor pagination), create, detail, bulk import, contacts list. Every query filters by the session user id.
- **Screens:**
  - `/profile`: 2-step wizard (about you; intro, footer and resume).
  - `/campaigns`: paginated campaign list.
  - `/campaigns/new`: create form with safe default limits.
  - `/campaigns/[id]`: tabs for Import, Contacts (pagination) and Limits.
- **Navigation:** sidebar on desktop, compact link row on mobile. Dashboard next steps link to profile and campaigns.

## API endpoints (Phase 3)

| Method | Path | Auth | CSRF | Limit | Purpose |
|---|---|---|---|---|---|
| GET | `/api/profile` | yes | n/a | 120/min per IP | Read sender profile |
| PUT | `/api/profile` | yes | yes | 60/min per user | Save sender profile |
| GET | `/api/profile/resume` | yes | n/a | 60/min per user | Download own resume PDF |
| POST | `/api/profile/resume` | yes | yes | 20/hour per user | Upload PDF resume (multipart `resume`) |
| DELETE | `/api/profile/resume` | yes | yes | 20/hour per user | Remove resume |
| GET | `/api/campaigns` | yes | n/a | 120/min per IP | List own campaigns (`limit`, `cursor`) |
| POST | `/api/campaigns` | yes | yes | 30/min per user | Create campaign |
| GET | `/api/campaigns/[id]` | yes | n/a | none | One own campaign |
| POST | `/api/campaigns/[id]/import` | yes | yes | 10/min per user | Clean and import pasted list |
| GET | `/api/campaigns/[id]/contacts` | yes | n/a | none | Paginated contacts (`limit`, `cursor`) |

A bad id and another user's campaign both return 404 `NOT_FOUND`, so ids cannot be probed.

## Profile rules

- `fullName` 1-80 chars, `introText` 10-2000 chars, `postalAddress` 5-300 chars, `optOutLine` 5-120 chars (default `Reply STOP to opt out.`), `roleTitle` and `company` optional up to 80 chars.
- The storage key is never returned to the client. Resume download is only for the owner.
- The profile must be saved before a resume can be uploaded.

## Campaign limits

Safe defaults: 25 mails/day, random gap 120-300 s, same domain gap 60 s, warm-up on.
Allowed range in the form and schema:

| Field | Min | Max | Default |
|---|---|---|---|
| `dailyLimit` | 1 | 50 | 25 |
| `gapMinSeconds` | 60 | 900 | 120 |
| `gapMaxSeconds` | 60 | 1800 | 300 |
| `perDomainGapSeconds` | 30 | 900 | 60 |

`gapMaxSeconds` must be at least `gapMinSeconds`.

## Import cleaner

Paste one row per line. Accepted formats:

- `email`
- `email, name, company` (also `;`, `|`, tab)
- `email` in any cell position; the other cells fill name, then company
- `Name <email>`

Removed rows get one reason each:

| Reason | Meaning |
|---|---|
| `INVALID` | Not a valid email address (bad syntax, no TLD, `..`, too long) |
| `DUPLICATE` | Already in the paste or already in this campaign |
| `SUPPRESSED` | On the user's suppression list (opt-out, bounce, complaint) |
| `ROLE_ADDRESS` | General inbox such as `info@`, `support@`, `sales@`, `noreply@` |

HR and hiring inboxes (`hr@`, `careers@`, `jobs@`, `recruiting@`) are allowed: they are the target.

Other limits:
- Max 5000 rows per paste. Over the limit returns 400 before any insert.
- JSON body cap for import is 700 KB (larger than the normal 16 KB cap).
- Imported contacts are stored as `VALID` with names and companies.
- Bad rows are returned in the report (first 500) with line number, reason and raw row. The UI can download them as CSV. CSV cells are quoted and cells that start with `= + - @` get a leading `'` to block spreadsheet formulas.
- Suppression list is read from `SuppressionEntry` for the user; there is no suppression screen yet.
- Audit log actions: `PROFILE_SAVED`, `RESUME_UPLOADED`, `RESUME_REMOVED`, `CAMPAIGN_CREATED`, `CAMPAIGN_IMPORT`.

## Screens and one-viewport rule

- App shell is `h-dvh overflow-hidden`; sidebar on desktop, compact top bar plus link row on mobile.
- `/profile`: wizard with two short steps so the form stays in one viewport.
- `/campaigns`: 6 campaigns per page with Back/Next.
- `/campaigns/new`: one short form with defaults filled in.
- `/campaigns/[id]`: tabs (Import, Contacts, Limits). Import textarea and tables scroll inside their panel, not the page. Contacts: 10 per page.

Visual fit on real desktop, tablet and mobile screens was not checked in a browser (no browser tool here). It is by CSS design only.

## Storage note (rule 22)

- Provider planned for production: S3-compatible storage (Cloudflare R2 or AWS S3). Purpose: private resume storage. Key names: `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`. Location: web app only (server side).
- These keys are not created yet. No external API is called in Phase 3. Development uses private local disk storage in `.data/resumes`. The storage module (`apps/web/src/lib/storage.js`) is the single place to add the S3 driver when keys are ready.

## Tests

```bash
npm test                 # 31 unit tests (adds cleaner + campaign/profile schema tests)
npm run smoke:auth       # 37 auth/security checks
npm run smoke:phase3     # 59 Phase 3 checks: profile, resume, campaigns, import, pages
```

`smoke:phase3` creates test users, a campaign, a suppression row and uploaded test files in the local dev DB only. Clear Redis keys between runs if a rate limit hits:
`docker compose exec redis redis-cli --scan --pattern 'rl:*' | xargs -r docker compose exec redis redis-cli del`

## Not done in Phase 3

- No S3/R2 driver yet (needs the user's keys). Local storage only.
- No suppression list screen yet.
- No campaign edit or delete yet.
- No queue, worker, mailer or AI yet (Phases 4-7). No mail is sent.
