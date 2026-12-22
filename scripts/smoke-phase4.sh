#!/usr/bin/env bash
# Phase 4 smoke test: test-send queue + worker safety limits in test mode.
# Usage: bash scripts/smoke-phase4.sh
# Needs: dev server on http://127.0.0.1:3000 and the worker running (npm run worker).
# Uses the local dev database, Redis and capture outbox only. No real mail.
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

TEST_INBOX="$(env_val TEST_INBOX)"
TEST_INBOX="${TEST_INBOX:-${TEST_INBOX_ENV:-}}"
TEST_INBOX="$(printf '%s' "$TEST_INBOX" | tr 'A-Z' 'a-z')"
OUTBOX="$(env_val MAIL_OUTBOX_DIR)"
OUTBOX="${OUTBOX:-.data/outbox}"

if [ -z "$TEST_INBOX" ]; then
  echo "FAIL: TEST_INBOX is empty in .env. Set it and start the worker."
  exit 1
fi

STAMP="$(date +%s)"
EMAIL="p4a${STAMP}@example.com"
EMAIL2="p4b${STAMP}@example.com"
PASSWORD="goodpass${STAMP}"
OUTBOX_BEFORE="$(ls -1 "$OUTBOX" 2>/dev/null | wc -l | tr -d ' ')"

# Setup: two users and CSRF tokens.
curl -s -o /dev/null -c "$JAR" "$BASE/"
CSRF="$(cookie_val "$JAR" coldfire_csrf)"
curl -s -o /dev/null -c "$JAR2" "$BASE/"
CSRF2="$(cookie_val "$JAR2" coldfire_csrf)"

curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "{\"name\":\"P4 User\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup"
curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -c "$JAR2" -d "{\"name\":\"P4 Other\",\"email\":\"$EMAIL2\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup"

# Sender profile is required before a test send.
PROFILE_JSON='{"fullName":"Asha Rao","roleTitle":"Frontend Developer","company":"Freelance","introText":"I build fast web apps and care about clean UI.","postalAddress":"12 MG Road, Pune 411001","optOutLine":"Reply STOP to opt out."}'
curl -s -o /dev/null -X PUT -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "$PROFILE_JSON" "$BASE/api/profile"

# Campaign with default limits (25/day, 120-300s gap).
CREATE="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "{\"name\":\"P4 Test $STAMP\"}" "$BASE/api/campaigns")"
CID="$(printf '%s' "$CREATE" | sed -E 's/.*"id":"([^"]+)".*/\1/')"
check "campaign created" "$(json_str "$CREATE" '"ok":true')" "1"

# Import two contacts.
IMPORT="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "{\"text\":\"alice@acme.com, Alice, Acme\\nbob@beta.io, Bob, Beta\\n\"}" "$BASE/api/campaigns/$CID/import")"
check "import two contacts" "$(json_str "$IMPORT" '"accepted":2')" "1"

# 1. Auth, CSRF, ownership, validation.
check "test-send without session is blocked" "$(status_of -X POST -H 'Content-Type: application/json' -d '{"count":1}' "$BASE/api/campaigns/$CID/test-send")" "403"
check "test-send needs CSRF" "$(status_of -X POST -H 'Content-Type: application/json' -b "$JAR" -d '{"count":1}' "$BASE/api/campaigns/$CID/test-send")" "403"
check "other user gets 404" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -d '{"count":1}' "$BASE/api/campaigns/$CID/test-send")" "404"
check "bad campaign id gets 404" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"count":1}' "$BASE/api/campaigns/not-a-uuid/test-send")" "404"
check "count 0 rejected" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"count":0}' "$BASE/api/campaigns/$CID/test-send")" "400"
check "count 6 rejected" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"count":6}' "$BASE/api/campaigns/$CID/test-send")" "400"
check "unknown field rejected" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"count":1,"to":"hr@corp.com"}' "$BASE/api/campaigns/$CID/test-send")" "400"

# 2. Queue one test mail. The worker must send it to TEST_INBOX only.
SEND1="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"count":1}' "$BASE/api/campaigns/$CID/test-send")"
check "test-send queues one mail" "$(json_str "$SEND1" '"queued":1')" "1"

SENT_STATUS=""
for _ in $(seq 1 30); do
  SENT_STATUS="$(psql_q "SELECT status FROM \"Message\" WHERE \"campaignId\"='$CID' ORDER BY \"createdAt\" ASC LIMIT 1")"
  [ "$SENT_STATUS" = "SENT" ] && break
  sleep 1
done
check "worker marks first mail SENT" "$SENT_STATUS" "SENT"

MSG1="$(psql_q "SELECT \"idempotencyKey\" FROM \"Message\" WHERE \"campaignId\"='$CID' ORDER BY \"createdAt\" ASC LIMIT 1")"
check "message has test idempotency key" "$(printf '%s' "$MSG1" | grep -c "^test:$CID:")" "1"
FIRST_EMAIL="$(psql_q "SELECT c.email FROM \"Message\" m JOIN \"Contact\" c ON c.id=m.\"contactId\" WHERE m.\"campaignId\"='$CID' ORDER BY m.\"createdAt\" ASC LIMIT 1")"
FIRST_DOMAIN="${FIRST_EMAIL#*@}"
check "send event written" "$(psql_q "SELECT count(*) FROM \"Event\" e JOIN \"Message\" m ON m.id=e.\"messageId\" WHERE m.\"campaignId\"='$CID' AND e.type='SENT'")" "1"
CAMP_STATUS=""
for _ in $(seq 1 30); do
  CAMP_STATUS="$(psql_q "SELECT status FROM \"Campaign\" WHERE id='$CID'")"
  [ "$CAMP_STATUS" = "COMPLETED" ] && break
  sleep 1
done
check "empty queue completes campaign" "$CAMP_STATUS" "COMPLETED"
check "gap key set for campaign" "$(docker compose exec -T redis redis-cli --scan --pattern "rl:gap:$CID" | wc -l | tr -d ' ')" "1"
check "domain key set for first contact domain" "$(docker compose exec -T redis redis-cli exists "rl:domain:$FIRST_DOMAIN" | tr -d '\r')" "1"
check "no real recipient key" "$(docker compose exec -T redis redis-cli exists "rl:domain:$TEST_INBOX" | tr -d '\r')" "0"

# Capture outbox: new file holds TEST_INBOX and a [TEST] subject.
NEW_OUTBOX="$(ls -1t "$OUTBOX"/*.json 2>/dev/null | head -1)"
check "outbox file written" "$([ -n "$NEW_OUTBOX" ] && echo yes || echo no)" "yes"
if [ -n "$NEW_OUTBOX" ]; then
  MAIL_JSON="$(cat "$NEW_OUTBOX")"
  check "outbox recipient is TEST_INBOX" "$(json_str "$MAIL_JSON" "\"to\": \"$TEST_INBOX\"")" "1"
  check "outbox marks redirect" "$(json_str "$MAIL_JSON" '"redirected": true')" "1"
  check "outbox keeps original recipient" "$(json_str "$MAIL_JSON" "\"originalTo\": \"$FIRST_EMAIL\"")" "1"
  check "outbox subject has [TEST]" "$(json_str "$MAIL_JSON" '"subject": "\[TEST\]')" "1"
  check "outbox body has opt-out line" "$(json_str "$MAIL_JSON" 'Reply STOP to opt out')" "1"
  check "outbox body has postal address" "$(json_str "$MAIL_JSON" '12 MG Road')" "1"
fi

# 3. Second test mail must wait behind the random gap.
SEND2="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"count":1}' "$BASE/api/campaigns/$CID/test-send")"
check "test-send queues second mail" "$(json_str "$SEND2" '"queued":1')" "1"
sleep 4
SECOND_STATUS="$(psql_q "SELECT status FROM \"Message\" WHERE \"campaignId\"='$CID' ORDER BY \"createdAt\" ASC OFFSET 1 LIMIT 1")"
check "second mail waits for gap" "$SECOND_STATUS" "QUEUED"
check "campaign back to SENDING for second mail" "$(psql_q "SELECT status FROM \"Campaign\" WHERE id='$CID'")" "SENDING"
check "still one SENT mail" "$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"campaignId\"='$CID' AND status='SENT'")" "1"
check "no second outbox file" "$(ls -1 "$OUTBOX"/*.json 2>/dev/null | wc -l | tr -d ' ')" "$((OUTBOX_BEFORE + 1))"

# 4. No contacts left to test.
SEND3="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"count":1}' "$BASE/api/campaigns/$CID/test-send")"
check "third test-send returns 400" "$(json_str "$SEND3" '"VALIDATION_FAILED"')" "1"

# 5. Audit row written.
AUDIT_COUNT="$(psql_q "SELECT count(*) FROM \"AuditLog\" a JOIN \"User\" u ON u.id=a.\"userId\" WHERE u.email='$EMAIL' AND a.action='CAMPAIGN_TEST_QUEUED'")"
check "test-send audit rows" "${AUDIT_COUNT:-0}" "2"

# 6. Paused campaign refuses a test send.
CREATE2="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "{\"name\":\"P4 Paused $STAMP\"}" "$BASE/api/campaigns")"
CID2="$(printf '%s' "$CREATE2" | sed -E 's/.*"id":"([^"]+)".*/\1/')"
curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"text":"carol@gamma.org, Carol, Gamma\n"}' "$BASE/api/campaigns/$CID2/import"
psql_q "UPDATE \"Campaign\" SET status='PAUSED', \"pausedReason\"='BOUNCE_RATE' WHERE id='$CID2'" >/dev/null
PAUSED_RES="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"count":1}' "$BASE/api/campaigns/$CID2/test-send")"
check "paused campaign refuses test-send" "$(json_str "$PAUSED_RES" '"VALIDATION_FAILED"')" "1"

# 7. Campaign page loads with the persisted message table.
check "campaign page loads" "$(status_of -b "$JAR" "$BASE/campaigns/$CID")" "200"
PAGE_HTML="$(curl -s -b "$JAR" "$BASE/campaigns/$CID")"
check "page shows campaign name" "$([ "$(json_str "$PAGE_HTML" 'P4 Test')" -ge 1 ] && echo yes || echo no)" "yes"

# Clean up: stop queued messages so their delayed jobs do no work.
docker compose exec -T redis redis-cli del "rl:gap:$CID" >/dev/null
psql_q "UPDATE \"Message\" SET status='STOPPED' WHERE \"campaignId\" IN ('$CID','$CID2') AND status='QUEUED'" >/dev/null

echo "----"
echo "PASS=$pass FAIL=$failn (user: $EMAIL, campaign: $CID)"
[ "$failn" -eq 0 ]
