# Coldfire threat model

Short notes kept in sync with the phase audits (rule 27). Assets: user accounts and sessions, sender profile and resume, contact lists, mail content, provider keys, IMAP passwords, suppression list, campaign state.

| Area | Asset | Attacker | Attack path | Control |
|---|---|---|---|---|
| Auth | Accounts, sessions | Anonymous internet | Credential stuffing, session theft | Argon2id, hashed opaque session token, HttpOnly + SameSite cookie, rate limits on signup/signin, CSRF double submit + Origin check |
| Access control | Campaigns, contacts, messages, replies, domain checks | Signed-in other user | Guessing ids or passing another user id | Every query filters by session user id; other-owner rows return 404; zod input with `.strict()` |
| Mail abuse | Provider key, recipient inboxes | Signed-in user | Mass send to bypass limits | Test mode by default (every recipient becomes `TEST_INBOX`), daily/hourly/domain/gap limits, suppression check, live DNS gate, 10/min send route limit, warm-up ramp, bounce/complaint auto-pause |
| Injection | Database, mail headers | User input | SQL/header injection, CRLF | Prisma parameterized queries only; zod schemas block CRLF in subject; no shell exec with user input |
| XSS / CSRF | Session, UI | Malicious page or input | Stolen cookie, cross-site POST | Nonce CSP, React escaping, no `dangerouslySetInnerHTML`, CSRF token + Origin allow list |
| Webhook | Message status, suppression | Anyone with URL | Forged events, replay | Svix HMAC signature, 5 min timestamp window, 64 KB body cap, replay guard, 600/min IP limit |
| AI | Prompt injection, cost | Contact data | Instructions hidden in contact fields | Prompt marks contact data as data, fixed provider URL, JSON validation, no tools, token cap, checks before approve; key in worker only |
| IMAP replies | Mailbox password, reply text | Network or logs | Password leak, duplicate replies | Read-only `EXAMINE INBOX`, TLS, worker-only env, no password/email/body in logs or audit, unique `externalKey` |
| DNS gate | Correct records | Misconfigured domain | Free mail domain or missing SPF/DKIM/DMARC used for live mail | Domain validation, free-mail block, TXT/CNAME checks with timeout, live send blocked on fail; lookup is server-only and only for validated domains |
| File upload | Resume PDF | Malicious upload | Oversize or fake file, path traversal | PDF magic bytes + MIME, 2 MB cap, random key, private folder, owner-only download |
| Secrets | API keys, DB URL | Repo reader | Key committed or logged | `.env` gitignored, `.env.example` names only, secret scan in pre-push and CI, errors carry names only, no keys in client code |
| Abuse / DoS | API, queue, DB | Signed-in user or internet | Flood requests, huge bodies | Redis per-user/per-IP limits (fail closed in prod), JSON size caps, pagination caps, request timeout on DNS and AI |
| Supply chain | Dependencies | Compromised package | Vulnerable dependency | Pinned lockfile, `npm ci`, `npm audit --audit-level=high` in CI, overrides for Prisma tooling (ADR 0002) |
| Data privacy | Contacts, replies, resumes | Account deletion, leak | Old data stays | Cascade deletes on user/campaign, private local storage, minimal fields; account delete needs password + typed DELETE, removes resume files, adds all user addresses to the global do-not-contact list (audit row kept with no user id) |
| Account delete | Account, data, send target | Signed-in user or CSRF attacker | Accidental or forced delete | Auth + CSRF + 5/min limit, exact `DELETE` confirm text, password check, refused attempts audited, only the session user can be deleted; do-not-contact rows never expose emails in audit meta |

## Open items

- No admin panel yet (RBAC `ADMIN` role exists in schema, no `/api/admin/*` routes).
- Local resume storage is a private folder; S3/R2 driver waits for the user's keys.
- Real domain DNS pass and live Resend/IMAP/OpenAI calls were not run (keys empty).
