#!/usr/bin/env bash
# Phase 6 smoke test: AI draft queue, mail checks, preview/edit/approve, approved send.
# Usage: bash scripts/smoke-phase6.sh
# Needs: dev server on http://127.0.0.1:3000 and the worker running (npm run worker).
# Needs AI_API_KEY empty in .env, so the worker uses the offline writer. No external API is called.
# Uses the local dev database, Redis and capture outbox only.
set -u

BASE="${APP_URL:-http://127.0.0.1:3000}"
ORIGIN="$BASE"
JAR="$(mktemp)"
JAR2="$(mktemp)"
trap 'rm -rf "$JAR" "$JAR2"' EXIT

pass=0
failn=0
check() {
  if [ "$2" = "$3" ]; then
    echo "ok   $1 ($2)"
    pass=$((pass + 1))
  else
    echo "FAIL $1: got [$2] want [$3]"
    failn=$((failn + 1))
  fi
}
cookie_val() { grep -E "$2" "$1" | awk '{print $7}' | tail -1; }
status_of() { curl -s -o /dev/null -w "%{http_code}" "$@"; }
json_str() { printf '%s' "$1" | grep -c "$2"; }
env_val() { grep -E "^$1=" .env 2>/dev/null | tail -1 | cut -d= -f2- | tr -d '\r' | tr -d '"'; }
psql_q() { docker compose exec -T postgres psql -U coldfire -d coldfire -tAc "$1" | tr -d '\r'; }
post() { curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "$2" "$BASE$1"; }
patch() { curl -s -X PATCH -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "$2" "$BASE$1"; }
msg_id() { psql_q "SELECT m.id FROM \"Message\" m JOIN \"Contact\" c ON c.id=m.\"contactId\" WHERE m.\"campaignId\"='$1' AND c.email='$2'"; }
status_of_email() { psql_q "SELECT COALESCE((SELECT m.status::text FROM \"Message\" m JOIN \"Contact\" c ON c.id=m.\"contactId\" WHERE m.\"campaignId\"='$1' AND c.email='$2'),'')"; }
error_of_email() { psql_q "SELECT COALESCE((SELECT m.\"lastError\" FROM \"Message\" m JOIN \"Contact\" c ON c.id=m.\"contactId\" WHERE m.\"campaignId\"='$1' AND c.email='$2'),'')"; }

TEST_INBOX="$(env_val TEST_INBOX | tr 'A-Z' 'a-z')"
OUTBOX="$(env_val MAIL_OUTBOX_DIR)"
OUTBOX="${OUTBOX:-.data/outbox}"
AI_KEY="$(env_val AI_API_KEY)"

if [ -z "$TEST_INBOX" ]; then
  echo "FAIL: TEST_INBOX is empty in .env. Set it and start the worker."
  exit 1
fi
if [ -n "$AI_KEY" ]; then
  echo "FAIL: AI_API_KEY is set in .env. This smoke test uses the offline writer. Clear the key and restart the worker."
  exit 1
fi

STAMP="$(date +%s)"
EMAIL="p6a${STAMP}@example.com"
EMAIL2="p6b${STAMP}@example.com"
PASSWORD="goodpass${STAMP}"
OUTBOX_BEFORE="$(ls -1 "$OUTBOX" 2>/dev/null | wc -l | tr -d ' ')"

# Setup: two users and CSRF tokens.
curl -s -o /dev/null -c "$JAR" "$BASE/"
CSRF="$(cookie_val "$JAR" coldfire_csrf)"
curl -s -o /dev/null -c "$JAR2" "$BASE/"
CSRF2="$(cookie_val "$JAR2" coldfire_csrf)"

curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "{\"name\":\"P6 User\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup"
curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -c "$JAR2" -d "{\"name\":\"P6 Other\",\"email\":\"$EMAIL2\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup"

PROFILE_JSON='{"fullName":"Asha Rao","roleTitle":"Frontend Developer","company":"Freelance","introText":"I build fast web apps and care about clean UI.","postalAddress":"12 MG Road, Pune 411001","optOutLine":"Reply STOP to opt out."}'
curl -s -o /dev/null -X PUT -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "$PROFILE_JSON" "$BASE/api/profile"

# Campaign A: one contact without company and one with company. The offline writer
# makes different bodies for them, so both pass the checks and the similarity guard.
CREATE="$(post /api/campaigns "{\"name\":\"P6 Drafts $STAMP\"}")"
CID="$(printf '%s' "$CREATE" | sed -E 's/.*"id":"([^"]+)".*/\1/')"
check "campaign created" "$(json_str "$CREATE" '"ok":true')" "1"
IMPORT="$(post "/api/campaigns/$CID/import" '{"text":"alice@acme.com, Alice Rao\nbob@beta.io, Bob Sen, Beta\n"}')"
check "import two contacts" "$(json_str "$IMPORT" '"accepted":2')" "1"
USER_ID="$(psql_q "SELECT id FROM \"User\" WHERE email='$EMAIL'")"

# Campaign B: two contacts without company. Queued one at a time, the second draft
# copies the first, so the similarity check sends it to NEEDS_REVIEW.
CREATE_B="$(post /api/campaigns "{\"name\":\"P6 Review $STAMP\"}")"
CIDB="$(printf '%s' "$CREATE_B" | sed -E 's/.*"id":"([^"]+)".*/\1/')"
IMPORT_B="$(post "/api/campaigns/$CIDB/import" '{"text":"carol@gamma.org, Carol Das\ndave@delta.com, Dave Iyer\n"}')"
check "import two review contacts" "$(json_str "$IMPORT_B" '"accepted":2')" "1"

# Other user: campaign without a sender profile.
CREATE2="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -d "{\"name\":\"P6 Other $STAMP\"}" "$BASE/api/campaigns")"
CID2="$(printf '%s' "$CREATE2" | sed -E 's/.*"id":"([^"]+)".*/\1/')"

# A paused campaign for the guard check.
CREATE_PAUSED="$(post /api/campaigns "{\"name\":\"P6 Paused $STAMP\"}")"
CIDP="$(printf '%s' "$CREATE_PAUSED" | sed -E 's/.*"id":"([^"]+)".*/\1/')"
psql_q "UPDATE \"Campaign\" SET status='PAUSED', \"pausedReason\"='MANUAL' WHERE id='$CIDP'" >/dev/null

# 1. Generate route guards (limit 10/min per user, so keep valid-CSRF calls under 10).
check "generate without session is blocked" "$(status_of -X POST -H 'Content-Type: application/json' -d '{"limit":5}' "$BASE/api/campaigns/$CID/generate")" "403"
check "generate needs CSRF" "$(status_of -X POST -H 'Content-Type: application/json' -b "$JAR" -d '{"limit":5}' "$BASE/api/campaigns/$CID/generate")" "403"
check "other user gets 404 on generate" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -d '{"limit":5}' "$BASE/api/campaigns/$CID/generate")" "404"
check "bad campaign id gets 404 on generate" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"limit":5}' "$BASE/api/campaigns/not-a-uuid/generate")" "404"
check "generate limit 0 rejected" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"limit":0}' "$BASE/api/campaigns/$CID/generate")" "400"
check "generate limit 201 rejected" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"limit":201}' "$BASE/api/campaigns/$CID/generate")" "400"
check "generate unknown field rejected" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"limit":5,"provider":"x"}' "$BASE/api/campaigns/$CID/generate")" "400"
check "paused campaign refuses generate" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"limit":5}' "$BASE/api/campaigns/$CIDP/generate")" "400"
NO_PROFILE="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -d '{"limit":5}' "$BASE/api/campaigns/$CID2/generate")"
check "generate needs a sender profile" "$(json_str "$NO_PROFILE" '"profile"')" "1"

# 2. Queue both drafts of campaign A. The worker (offline writer) writes them.
GEN_A="$(post "/api/campaigns/$CID/generate" '{"limit":10}')"
check "generate queues both drafts" "$(json_str "$GEN_A" '"queued":2')" "1"
check "generate reports 0 contacts left" "$(json_str "$GEN_A" '"remaining":0')" "1"

for _ in $(seq 1 30); do
  [ "$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"campaignId\"='$CID'")" = "2" ] && break
  sleep 1
done
check "worker writes both drafts" "$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"campaignId\"='$CID'")" "2"
check "generate with no contacts left is refused" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"limit":5}' "$BASE/api/campaigns/$CID/generate")" "400"

A_ID="$(msg_id "$CID" alice@acme.com)"
B_ID="$(msg_id "$CID" bob@beta.io)"
check "clean draft 1 is DRAFT" "$(status_of_email "$CID" alice@acme.com)" "DRAFT"
check "clean draft 2 is DRAFT" "$(status_of_email "$CID" bob@beta.io)" "DRAFT"
check "AI idempotency key written" "$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"campaignId\"='$CID' AND \"idempotencyKey\" LIKE 'ai:$CID:%'")" "2"
check "two GENERATED events written" "$(psql_q "SELECT count(*) FROM \"Event\" e JOIN \"Message\" m ON m.id=e.\"messageId\" WHERE m.\"campaignId\"='$CID' AND e.type='GENERATED'")" "2"
check "no CHECK_FAILED events yet" "$(psql_q "SELECT count(*) FROM \"Event\" e JOIN \"Message\" m ON m.id=e.\"messageId\" WHERE m.\"campaignId\"='$CID' AND e.type='CHECK_FAILED'")" "0"
check "offline draft has greeting, company line and footer" "$(psql_q "SELECT (body LIKE 'Hi Bob,%' AND body LIKE '%Beta%' AND body LIKE '%12 MG Road, Pune 411001%' AND body LIKE '%Reply STOP to opt out.%') FROM \"Message\" WHERE id='$B_ID'")" "t"

# 3. Edit guards.
check "edit without session is blocked" "$(status_of -X PATCH -H 'Content-Type: application/json' -d '{"subject":"Hi there","body":"x"}' "$BASE/api/messages/$B_ID")" "403"
check "edit needs CSRF" "$(status_of -X PATCH -H 'Content-Type: application/json' -b "$JAR" -d '{"subject":"Hi there","body":"x"}' "$BASE/api/messages/$B_ID")" "403"
check "other user gets 404 on edit" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -d '{"subject":"Hi there","body":"x"}' "$BASE/api/messages/$B_ID")" "404"
check "edit with newline in subject is rejected" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"subject":"Hi\nthere","body":"Body text"}' "$BASE/api/messages/$B_ID")" "400"
check "edit with unknown field is rejected" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"subject":"Hi there","body":"Body text","status":"APPROVED"}' "$BASE/api/messages/$B_ID")" "400"
check "edit with empty body is rejected" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"subject":"Hi there","body":""}' "$BASE/api/messages/$B_ID")" "400"

BOB_BODY="$(psql_q "SELECT body FROM \"Message\" WHERE id='$B_ID'")"
EDIT_B="$(patch "/api/messages/$B_ID" '{"subject":"Quick intro for Bob","body":"x"}')"
check "edit saves draft text" "$(json_str "$EDIT_B" '"ok":true')" "1"
check "edited subject is saved" "$(psql_q "SELECT subject FROM \"Message\" WHERE id='$B_ID'")" "Quick intro for Bob"
EDIT_B2="$(patch "/api/messages/$B_ID" "$(node -e 'console.log(JSON.stringify({subject:"Quick intro for Bob",body:process.argv[1]}))' "$BOB_BODY")")"
check "edit restores valid draft" "$(json_str "$EDIT_B2" '"ok":true')" "1"

# 4. Regenerate guards and regenerate of a DRAFT row.
check "regenerate without session is blocked" "$(status_of -X POST -H 'Content-Type: application/json' -d '{}' "$BASE/api/messages/$B_ID/regenerate")" "403"
check "regenerate needs CSRF" "$(status_of -X POST -H 'Content-Type: application/json' -b "$JAR" -d '{}' "$BASE/api/messages/$B_ID/regenerate")" "403"
check "other user gets 404 on regenerate" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -d '{}' "$BASE/api/messages/$B_ID/regenerate")" "404"
REGEN="$(post "/api/messages/$B_ID/regenerate" '{}')"
check "regenerate queues a new draft" "$(json_str "$REGEN" '"queued":true')" "1"
REGEN_EVENTS=0
for _ in $(seq 1 30); do
  REGEN_EVENTS="$(psql_q "SELECT count(*) FROM \"Event\" WHERE \"messageId\"='$B_ID' AND type='GENERATED'")"
  [ "$REGEN_EVENTS" = "2" ] && break
  sleep 1
done
check "worker rewrites the draft with the same row" "$REGEN_EVENTS" "2"
check "regenerated draft stays DRAFT and resets the subject" "$(psql_q "SELECT (subject='Quick intro' AND status='DRAFT')::text FROM \"Message\" WHERE id='$B_ID'")" "true"
check "regenerate keeps one message per contact" "$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"campaignId\"='$CID' AND \"contactId\"=(SELECT \"contactId\" FROM \"Message\" WHERE id='$B_ID')")" "1"
check "regenerate audit row written" "$(psql_q "SELECT count(*) FROM \"AuditLog\" WHERE \"userId\"='$USER_ID' AND action='MESSAGE_REGENERATE_QUEUED'")" "1"

# 5. Approve checks: a draft without the footer is refused; a clean draft approves.
BROKEN="$(node -e 'const b=process.argv[1].replace("Reply STOP to opt out.","");console.log(JSON.stringify({subject:"Quick intro for Bob",body:b}))' "$BOB_BODY")"
patch "/api/messages/$B_ID" "$BROKEN" >/dev/null
BAD_APPROVE="$(patch "/api/messages/$B_ID/approve" '{}')"
check "approve of a draft without footer is refused with FOOTER" "$(json_str "$BAD_APPROVE" '"FOOTER"')" "1"
check "refused draft stays DRAFT" "$(status_of_email "$CID" bob@beta.io)" "DRAFT"
patch "/api/messages/$B_ID" "$(node -e 'console.log(JSON.stringify({subject:"Quick intro for Bob",body:process.argv[1]}))' "$BOB_BODY")" >/dev/null

check "approve without session is blocked" "$(status_of -X PATCH -H 'Content-Type: application/json' -d '{}' "$BASE/api/messages/$A_ID/approve")" "403"
check "approve needs CSRF" "$(status_of -X PATCH -H 'Content-Type: application/json' -b "$JAR" -d '{}' "$BASE/api/messages/$A_ID/approve")" "403"
check "other user gets 404 on approve" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -d '{}' "$BASE/api/messages/$A_ID/approve")" "404"
OK_APPROVE="$(patch "/api/messages/$A_ID/approve" '{}')"
check "alice draft approves" "$(json_str "$OK_APPROVE" '"status":"APPROVED"')" "1"
check "alice message is APPROVED" "$(status_of_email "$CID" alice@acme.com)" "APPROVED"
check "approve writes an APPROVED event" "$(psql_q "SELECT count(*) FROM \"Event\" WHERE \"messageId\"='$A_ID' AND type='APPROVED'")" "1"
check "approve writes an audit row" "$(psql_q "SELECT count(*) FROM \"AuditLog\" WHERE \"userId\"='$USER_ID' AND action='MESSAGE_APPROVED'")" "1"
check "approved mail cannot be edited" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"subject":"Change","body":"x"}' "$BASE/api/messages/$A_ID")" "400"
check "approved mail cannot be regenerated" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{}' "$BASE/api/messages/$A_ID/regenerate")" "400"

# 6. Approve all: bob passes, then both are approved.
check "approve-all without session is blocked" "$(status_of -X POST -H 'Content-Type: application/json' -d '{}' "$BASE/api/campaigns/$CID/approve-all")" "403"
check "approve-all needs CSRF" "$(status_of -X POST -H 'Content-Type: application/json' -b "$JAR" -d '{}' "$BASE/api/campaigns/$CID/approve-all")" "403"
check "other user gets 404 on approve-all" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -d '{}' "$BASE/api/campaigns/$CID/approve-all")" "404"
APPROVE_ALL="$(post "/api/campaigns/$CID/approve-all" '{}')"
check "approve-all approves bob" "$(json_str "$APPROVE_ALL" '"approved":1,"skipped":0')" "1"
check "bob message is APPROVED" "$(status_of_email "$CID" bob@beta.io)" "APPROVED"
check "approve-all writes audit row" "$(psql_q "SELECT (meta->>'approved') || ':' || (meta->>'skipped') FROM \"AuditLog\" WHERE \"userId\"='$USER_ID' AND action='CAMPAIGN_APPROVED'")" "1:0"

# 7. Send approved drafts first, in test mode.
check "send of approved drafts without session is blocked" "$(status_of -X POST -H 'Content-Type: application/json' -d '{"limit":10}' "$BASE/api/campaigns/$CID/send")" "403"
SEND="$(post "/api/campaigns/$CID/send" '{"limit":10}')"
check "send queues the two approved drafts" "$(json_str "$SEND" '"queued":2')" "1"
check "send reports no contacts left" "$(json_str "$SEND" '"remaining":0')" "1"
check "send reports test mode" "$(json_str "$SEND" '"live":false')" "1"
check "send audit marks the approved path" "$(psql_q "SELECT count(*) FROM \"AuditLog\" WHERE \"userId\"='$USER_ID' AND action='CAMPAIGN_SEND_QUEUED' AND (meta->>'approved')='true'")" "1"

FIRST_SENT=0
for _ in $(seq 1 30); do
  FIRST_SENT="$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"campaignId\"='$CID' AND status='SENT'")"
  [ "$FIRST_SENT" = "1" ] && break
  sleep 1
done
check "worker sends the first approved mail" "$FIRST_SENT" "1"
sleep 3
check "second approved mail waits for the gap" "$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"campaignId\"='$CID' AND status='QUEUED'")" "1"
check "campaign is SENDING" "$(psql_q "SELECT status FROM \"Campaign\" WHERE id='$CID'")" "SENDING"
check "one new outbox mail" "$(ls -1 "$OUTBOX"/*.json 2>/dev/null | wc -l | tr -d ' ')" "$((OUTBOX_BEFORE + 1))"

NEW_OUTBOX="$(ls -1t "$OUTBOX"/*.json 2>/dev/null | head -1)"
if [ -n "$NEW_OUTBOX" ]; then
  MAIL_JSON="$(cat "$NEW_OUTBOX")"
  FIRST_EMAIL="$(psql_q "SELECT c.email FROM \"Message\" m JOIN \"Contact\" c ON c.id=m.\"contactId\" WHERE m.\"campaignId\"='$CID' AND m.status='SENT' LIMIT 1")"
  check "test mode still sends approved mail to TEST_INBOX" "$(json_str "$MAIL_JSON" "\"to\": \"$TEST_INBOX\"")" "1"
  check "approved mail keeps the real recipient in the record" "$(json_str "$MAIL_JSON" "\"originalTo\": \"$FIRST_EMAIL\"")" "1"
  check "approved mail is the AI text, not the fallback template" "$(json_str "$MAIL_JSON" 'I build fast web apps and care about clean UI.')" "1"
fi

# 8. Campaign B: second copy draft goes to NEEDS_REVIEW with SIMILAR, then edit + approve.
GEN_B1="$(post "/api/campaigns/$CIDB/generate" '{"limit":1}')"
check "generate queues one review draft and reports one left" "$(json_str "$GEN_B1" '"queued":1,"remaining":1')" "1"
for _ in $(seq 1 30); do
  [ "$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"campaignId\"='$CIDB'")" = "1" ] && break
  sleep 1
done
GEN_B2="$(post "/api/campaigns/$CIDB/generate" '{"limit":1}')"
check "generate queues the second review draft" "$(json_str "$GEN_B2" '"queued":1,"remaining":0')" "1"
for _ in $(seq 1 30); do
  [ "$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"campaignId\"='$CIDB'")" = "2" ] && break
  sleep 1
done
check "first review draft is DRAFT" "$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"campaignId\"='$CIDB' AND status='DRAFT'")" "1"
check "second review draft is NEEDS_REVIEW" "$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"campaignId\"='$CIDB' AND status='NEEDS_REVIEW' AND \"lastError\"='SIMILAR'")" "1"
check "review campaign has one CHECK_FAILED event" "$(psql_q "SELECT count(*) FROM \"Event\" e JOIN \"Message\" m ON m.id=e.\"messageId\" WHERE m.\"campaignId\"='$CIDB' AND e.type='CHECK_FAILED'")" "1"

NR_ID="$(psql_q "SELECT id FROM \"Message\" WHERE \"campaignId\"='$CIDB' AND status='NEEDS_REVIEW' LIMIT 1")"
NR_EMAIL="$(psql_q "SELECT c.email FROM \"Message\" m JOIN \"Contact\" c ON c.id=m.\"contactId\" WHERE m.id='$NR_ID'")"
check "approve of a similar draft is refused with SIMILAR" "$(json_str "$(patch "/api/messages/$NR_ID/approve" '{}')" '"SIMILAR"')" "1"
check "refused similar draft stays NEEDS_REVIEW" "$(psql_q "SELECT status FROM \"Message\" WHERE id='$NR_ID'")" "NEEDS_REVIEW"

NR_BODY="$(psql_q "SELECT body FROM \"Message\" WHERE id='$NR_ID'")"
NR_FIXED="$(node -e 'const b=process.argv[1].replace("I build fast web apps and care about clean UI.","I make web pages load fast and keep the design simple.");console.log(JSON.stringify({subject:"A personal note",body:b}))' "$NR_BODY")"
check "edit fixes the similar draft" "$(json_str "$(patch "/api/messages/$NR_ID" "$NR_FIXED")" '"ok":true')" "1"
check "edit keeps the review status until approve" "$(psql_q "SELECT status FROM \"Message\" WHERE id='$NR_ID'")" "NEEDS_REVIEW"
check "edited review draft approves" "$(json_str "$(patch "/api/messages/$NR_ID/approve" '{}')" '"status":"APPROVED"')" "1"
check "approved review draft has no last error" "$(psql_q "SELECT status || ':' || COALESCE(\"lastError\",'none') FROM \"Message\" WHERE id='$NR_ID'")" "APPROVED:none"

# 9. Campaign page shows the Preview tab and the pending draft.
CREATE_C="$(post /api/campaigns "{\"name\":\"P6 Page $STAMP\"}")"
CIDC="$(printf '%s' "$CREATE_C" | sed -E 's/.*"id":"([^"]+)".*/\1/')"
post "/api/campaigns/$CIDC/import" '{"text":"erin@epsilon.io, Erin Rao\n"}' >/dev/null
post "/api/campaigns/$CIDC/generate" '{"limit":1}' >/dev/null
for _ in $(seq 1 30); do
  [ "$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"campaignId\"='$CIDC'")" = "1" ] && break
  sleep 1
done
PAGE_HTML="$(curl -s -b "$JAR" "$BASE/campaigns/$CIDC")"
check "campaign page loads" "$(status_of -b "$JAR" "$BASE/campaigns/$CIDC")" "200"
check "campaign page has the Preview tab" "$(json_str "$PAGE_HTML" 'Preview')" "1"
check "campaign page shows the campaign name" "$([ "$(json_str "$PAGE_HTML" 'P6 Page')" -ge 1 ] && echo yes || echo no)" "yes"
check "campaign page carries the draft data for preview" "$([ "$(json_str "$PAGE_HTML" 'erin@epsilon.io')" -ge 1 ] && echo yes || echo no)" "yes"
check "other user cannot open the campaign page" "$(status_of -b "$JAR2" "$BASE/campaigns/$CIDC")" "404"

# Clean up: stop queued messages so delayed jobs do no work, clear gap and domain keys.
docker compose exec -T redis redis-cli del "rl:gap:$CID" "rl:domain:beta.io" "rl:domain:acme.com" "rl:domain:gamma.org" "rl:domain:delta.com" >/dev/null
psql_q "UPDATE \"Message\" SET status='STOPPED' WHERE \"campaignId\"='$CID' AND status='QUEUED'" >/dev/null

echo "----"
echo "PASS=$pass FAIL=$failn (user: $EMAIL, campaign: $CID)"
[ "$failn" -eq 0 ]
