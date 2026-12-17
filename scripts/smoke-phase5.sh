#!/usr/bin/env bash
# Phase 5 smoke test: batch send API, signed mail webhook, dashboard stats.
# Usage: bash scripts/smoke-phase5.sh
# Needs: dev server on http://127.0.0.1:3000 and the worker running (npm run worker).
# Uses the local dev database, Redis and capture outbox only. No real mail, no external API.
# Needs EMAIL_WEBHOOK_SECRET in .env (any "whsec_" + base64 value). Restart the dev server after setting it.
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
svix_sign() {
  node -e 'const c=require("node:crypto");const [secret,id,ts,body]=process.argv.slice(1);const key=Buffer.from(secret.replace(/^whsec_/,""),"base64");console.log(c.createHmac("sha256",key).update(id+"."+ts+"."+body).digest("base64"));' "$1" "$2" "$3" "$4"
}

TEST_INBOX="$(env_val TEST_INBOX | tr 'A-Z' 'a-z')"
OUTBOX="$(env_val MAIL_OUTBOX_DIR)"
OUTBOX="${OUTBOX:-.data/outbox}"
WEBHOOK_SECRET="$(env_val EMAIL_WEBHOOK_SECRET)"

if [ -z "$TEST_INBOX" ]; then
  echo "FAIL: TEST_INBOX is empty in .env. Set it and start the worker."
  exit 1
fi
if [ -z "$WEBHOOK_SECRET" ]; then
  echo "FAIL: EMAIL_WEBHOOK_SECRET is empty in .env. Set a whsec_ value and restart the dev server."
  exit 1
fi

STAMP="$(date +%s)"
EMAIL="p5a${STAMP}@example.com"
EMAIL2="p5b${STAMP}@example.com"
PASSWORD="goodpass${STAMP}"
OUTBOX_BEFORE="$(ls -1 "$OUTBOX" 2>/dev/null | wc -l | tr -d ' ')"

# Setup: two users and CSRF tokens.
curl -s -o /dev/null -c "$JAR" "$BASE/"
CSRF="$(cookie_val "$JAR" coldfire_csrf)"
curl -s -o /dev/null -c "$JAR2" "$BASE/"
CSRF2="$(cookie_val "$JAR2" coldfire_csrf)"

curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "{\"name\":\"P5 User\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup"
curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -c "$JAR2" -d "{\"name\":\"P5 Other\",\"email\":\"$EMAIL2\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup"

PROFILE_JSON='{"fullName":"Asha Rao","roleTitle":"Frontend Developer","company":"Freelance","introText":"I build fast web apps and care about clean UI.","postalAddress":"12 MG Road, Pune 411001","optOutLine":"Reply STOP to opt out."}'
curl -s -o /dev/null -X PUT -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "$PROFILE_JSON" "$BASE/api/profile"

# Campaign A: two contacts, first mail sends, second waits on the random gap.
CREATE="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "{\"name\":\"P5 Send $STAMP\"}" "$BASE/api/campaigns")"
CID="$(printf '%s' "$CREATE" | sed -E 's/.*"id":"([^"]+)".*/\1/')"
check "campaign created" "$(json_str "$CREATE" '"ok":true')" "1"
IMPORT="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"text":"alice@acme.com, Alice, Acme\nbob@beta.io, Bob, Beta\n"}' "$BASE/api/campaigns/$CID/import")"
check "import two contacts" "$(json_str "$IMPORT" '"accepted":2')" "1"

# 1. Send route guards: auth/CSRF, ownership, validation, paused campaign.
check "send without session is blocked" "$(status_of -X POST -H 'Content-Type: application/json' -d '{"limit":1}' "$BASE/api/campaigns/$CID/send")" "403"
check "send needs CSRF" "$(status_of -X POST -H 'Content-Type: application/json' -b "$JAR" -d '{"limit":1}' "$BASE/api/campaigns/$CID/send")" "403"
check "other user gets 404" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -d '{"limit":1}' "$BASE/api/campaigns/$CID/send")" "404"
check "bad campaign id gets 404" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"limit":1}' "$BASE/api/campaigns/not-a-uuid/send")" "404"
check "limit 0 rejected" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"limit":0}' "$BASE/api/campaigns/$CID/send")" "400"
check "limit 501 rejected" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"limit":501}' "$BASE/api/campaigns/$CID/send")" "400"
check "unknown field rejected" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"limit":1,"live":true}' "$BASE/api/campaigns/$CID/send")" "400"

# 2. Queue both contacts in test mode. The worker sends one and delays the second.
SEND1="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"limit":5}' "$BASE/api/campaigns/$CID/send")"
check "send queues two mails" "$(json_str "$SEND1" '"queued":2')" "1"
check "send reports no contacts left" "$(json_str "$SEND1" '"remaining":0')" "1"
check "test mode reported, not live" "$(json_str "$SEND1" '"live":false')" "1"

SENT_STATUS=""
for _ in $(seq 1 30); do
  SENT_STATUS="$(psql_q "SELECT status FROM \"Message\" WHERE \"campaignId\"='$CID' ORDER BY \"createdAt\" ASC LIMIT 1")"
  [ "$SENT_STATUS" = "SENT" ] && break
  sleep 1
done
check "worker sends the first mail" "$SENT_STATUS" "SENT"
sleep 3
check "second mail waits for the gap" "$(psql_q "SELECT status FROM \"Message\" WHERE \"campaignId\"='$CID' ORDER BY \"createdAt\" ASC OFFSET 1 LIMIT 1")" "QUEUED"
check "campaign stays SENDING while mail is queued" "$(psql_q "SELECT status FROM \"Campaign\" WHERE id='$CID'")" "SENDING"
check "send idempotency key written" "$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"campaignId\"='$CID' AND \"idempotencyKey\" LIKE 'send:$CID:%'")" "2"
check "send audit row written" "$(psql_q "SELECT count(*) FROM \"AuditLog\" a JOIN \"User\" u ON u.id=a.\"userId\" WHERE u.email='$EMAIL' AND a.action='CAMPAIGN_SEND_QUEUED' AND (a.meta->>'live')='false'")" "1"

NEW_OUTBOX="$(ls -1t "$OUTBOX"/*.json 2>/dev/null | head -1)"
check "one new outbox mail" "$(ls -1 "$OUTBOX"/*.json 2>/dev/null | wc -l | tr -d ' ')" "$((OUTBOX_BEFORE + 1))"
if [ -n "$NEW_OUTBOX" ]; then
  MAIL_JSON="$(cat "$NEW_OUTBOX")"
  check "test mode still sends to TEST_INBOX" "$(json_str "$MAIL_JSON" "\"to\": \"$TEST_INBOX\"")" "1"
  check "test mode keeps [TEST] prefix" "$(json_str "$MAIL_JSON" '"subject": "\[TEST\]')" "1"
fi

# 3. Send route refuses a campaign that is already sending and a paused campaign.
check "sending campaign refuses a second send" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"limit":1}' "$BASE/api/campaigns/$CID/send")" "400"

CREATE_PAUSED="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "{\"name\":\"P5 Paused $STAMP\"}" "$BASE/api/campaigns")"
CIDP="$(printf '%s' "$CREATE_PAUSED" | sed -E 's/.*"id":"([^"]+)".*/\1/')"
curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"text":"carol@gamma.org, Carol, Gamma\n"}' "$BASE/api/campaigns/$CIDP/import"
psql_q "UPDATE \"Campaign\" SET status='PAUSED', \"pausedReason\"='MANUAL' WHERE id='$CIDP'" >/dev/null
check "paused campaign refuses send" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"limit":1}' "$BASE/api/campaigns/$CIDP/send")" "400"

# 4. Webhook guards: no signature, bad signature, old timestamp, bad shape.
MSG1_ID="$(psql_q "SELECT id FROM \"Message\" WHERE \"campaignId\"='$CID' ORDER BY \"createdAt\" ASC LIMIT 1")"
PROVIDER_ID="$(psql_q "SELECT \"providerMessageId\" FROM \"Message\" WHERE id='$MSG1_ID'")"
TS="$(date +%s)"
BODY_DELIVERED="{\"type\":\"email.delivered\",\"created_at\":\"2026-12-17T10:00:00Z\",\"data\":{\"email_id\":\"$PROVIDER_ID\"}}"

check "webhook without signature is 401" "$(status_of -X POST -H 'Content-Type: application/json' -d "$BODY_DELIVERED" "$BASE/api/webhooks/mail")" "401"
GOOD_SIG="$(svix_sign "$WEBHOOK_SECRET" "evt-${STAMP}-1" "$TS" "$BODY_DELIVERED")"
check "webhook with bad signature is 401" "$(status_of -X POST -H 'Content-Type: application/json' -H "svix-id: evt-${STAMP}-1" -H "svix-timestamp: $TS" -H "svix-signature: v1,badbadbadbad" -d "$BODY_DELIVERED" "$BASE/api/webhooks/mail")" "401"
OLD_SIG="$(svix_sign "$WEBHOOK_SECRET" "evt-${STAMP}-1" "$((TS - 4000))" "$BODY_DELIVERED")"
check "webhook with old timestamp is 401" "$(status_of -X POST -H 'Content-Type: application/json' -H "svix-id: evt-${STAMP}-1" -H "svix-timestamp: $((TS - 4000))" -H "svix-signature: v1,$OLD_SIG" -d "$BODY_DELIVERED" "$BASE/api/webhooks/mail")" "401"
BAD_SHAPE="{\"type\":\"email.delivered\",\"data\":{}}"
BAD_SHAPE_SIG="$(svix_sign "$WEBHOOK_SECRET" "evt-${STAMP}-shape" "$TS" "$BAD_SHAPE")"
check "webhook with bad event shape is 400" "$(status_of -X POST -H 'Content-Type: application/json' -H "svix-id: evt-${STAMP}-shape" -H "svix-timestamp: $TS" -H "svix-signature: v1,$BAD_SHAPE_SIG" -d "$BAD_SHAPE" "$BASE/api/webhooks/mail")" "400"

# 5. Delivered, replay and opened events.
DELIVERED_RES="$(curl -s -X POST -H 'Content-Type: application/json' -H "svix-id: evt-${STAMP}-1" -H "svix-timestamp: $TS" -H "svix-signature: v1,$GOOD_SIG" -d "$BODY_DELIVERED" "$BASE/api/webhooks/mail")"
check "delivered event accepted" "$(json_str "$DELIVERED_RES" '"handled":true')" "1"
check "message moves SENT to DELIVERED" "$(psql_q "SELECT status FROM \"Message\" WHERE id='$MSG1_ID'")" "DELIVERED"
check "delivered event row written" "$(psql_q "SELECT count(*) FROM \"Event\" WHERE \"messageId\"='$MSG1_ID' AND type='DELIVERED'")" "1"

REPLAY_RES="$(curl -s -X POST -H 'Content-Type: application/json' -H "svix-id: evt-${STAMP}-1" -H "svix-timestamp: $TS" -H "svix-signature: v1,$GOOD_SIG" -d "$BODY_DELIVERED" "$BASE/api/webhooks/mail")"
check "replayed event is marked duplicate" "$(json_str "$REPLAY_RES" '"duplicate":true')" "1"
check "replay adds no second event row" "$(psql_q "SELECT count(*) FROM \"Event\" WHERE \"messageId\"='$MSG1_ID' AND type='DELIVERED'")" "1"

BODY_OPENED="{\"type\":\"email.opened\",\"created_at\":\"2026-12-17T10:01:00Z\",\"data\":{\"email_id\":\"$PROVIDER_ID\"}}"
OPENED_SIG="$(svix_sign "$WEBHOOK_SECRET" "evt-${STAMP}-2" "$TS" "$BODY_OPENED")"
OPENED_RES="$(curl -s -X POST -H 'Content-Type: application/json' -H "svix-id: evt-${STAMP}-2" -H "svix-timestamp: $TS" -H "svix-signature: v1,$OPENED_SIG" -d "$BODY_OPENED" "$BASE/api/webhooks/mail")"
check "opened event accepted" "$(json_str "$OPENED_RES" '"handled":true')" "1"
check "message moves DELIVERED to OPENED" "$(psql_q "SELECT status FROM \"Message\" WHERE id='$MSG1_ID'")" "OPENED"

# 6. Bounce event: status BOUNCED, suppression entry, auto-pause (1 of 1 sent bounced).
EMAIL1="$(psql_q "SELECT c.email FROM \"Message\" m JOIN \"Contact\" c ON c.id=m.\"contactId\" WHERE m.id='$MSG1_ID'")"
USER_ID="$(psql_q "SELECT id FROM \"User\" WHERE email='$EMAIL'")"
BODY_BOUNCED="{\"type\":\"email.bounced\",\"created_at\":\"2026-12-17T10:02:00Z\",\"data\":{\"email_id\":\"$PROVIDER_ID\"}}"
BOUNCED_SIG="$(svix_sign "$WEBHOOK_SECRET" "evt-${STAMP}-3" "$TS" "$BODY_BOUNCED")"
BOUNCED_RES="$(curl -s -X POST -H 'Content-Type: application/json' -H "svix-id: evt-${STAMP}-3" -H "svix-timestamp: $TS" -H "svix-signature: v1,$BOUNCED_SIG" -d "$BODY_BOUNCED" "$BASE/api/webhooks/mail")"
check "bounce event accepted" "$(json_str "$BOUNCED_RES" '"handled":true')" "1"
check "message moves to BOUNCED" "$(psql_q "SELECT status FROM \"Message\" WHERE id='$MSG1_ID'")" "BOUNCED"
check "bounce adds suppression entry" "$(psql_q "SELECT count(*) FROM \"SuppressionEntry\" WHERE \"userId\"='$USER_ID' AND email='$EMAIL1' AND reason='BOUNCED'")" "1"
check "bounce pauses the campaign" "$(psql_q "SELECT status FROM \"Campaign\" WHERE id='$CID'")" "PAUSED"
check "bounce pause reason saved" "$(psql_q "SELECT \"pausedReason\" FROM \"Campaign\" WHERE id='$CID'")" "BOUNCE_RATE"
check "bounce writes audit rows" "$(psql_q "SELECT count(*) FROM \"AuditLog\" WHERE \"userId\"='$USER_ID' AND action IN ('SUPPRESSION_ADDED','CAMPAIGN_PAUSED')")" "2"

# 7. Campaign B: complaint event suppresses the address and pauses (over 0.1%).
CREATE_B="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "{\"name\":\"P5 Complaint $STAMP\"}" "$BASE/api/campaigns")"
CIDB="$(printf '%s' "$CREATE_B" | sed -E 's/.*"id":"([^"]+)".*/\1/')"
curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"text":"dave@delta.com, Dave, Delta\neve@zeta.io, Eve, Zeta\n"}' "$BASE/api/campaigns/$CIDB/import"
SEND_B="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"limit":5}' "$BASE/api/campaigns/$CIDB/send")"
check "second campaign queues two mails" "$(json_str "$SEND_B" '"queued":2')" "1"
MSG_B=""
for _ in $(seq 1 30); do
  MSG_B="$(psql_q "SELECT id FROM \"Message\" WHERE \"campaignId\"='$CIDB' AND status='SENT' ORDER BY \"createdAt\" ASC LIMIT 1")"
  [ -n "$MSG_B" ] && break
  sleep 1
done
check "worker sends first mail of second campaign" "$([ -n "$MSG_B" ] && echo yes || echo no)" "yes"
if [ -n "$MSG_B" ]; then
  PROVIDER_B="$(psql_q "SELECT \"providerMessageId\" FROM \"Message\" WHERE id='$MSG_B'")"
  EMAIL_B="$(psql_q "SELECT c.email FROM \"Message\" m JOIN \"Contact\" c ON c.id=m.\"contactId\" WHERE m.id='$MSG_B'")"
  BODY_COMPLAINED="{\"type\":\"email.complained\",\"created_at\":\"2026-12-17T10:03:00Z\",\"data\":{\"email_id\":\"$PROVIDER_B\"}}"
  COMPLAINED_SIG="$(svix_sign "$WEBHOOK_SECRET" "evt-${STAMP}-4" "$TS" "$BODY_COMPLAINED")"
  COMPLAINED_RES="$(curl -s -X POST -H 'Content-Type: application/json' -H "svix-id: evt-${STAMP}-4" -H "svix-timestamp: $TS" -H "svix-signature: v1,$COMPLAINED_SIG" -d "$BODY_COMPLAINED" "$BASE/api/webhooks/mail")"
  check "complaint event accepted" "$(json_str "$COMPLAINED_RES" '"handled":true')" "1"
  check "complaint event row written" "$(psql_q "SELECT count(*) FROM \"Event\" WHERE \"messageId\"='$MSG_B' AND type='COMPLAINED'")" "1"
  check "complaint adds suppression entry" "$(psql_q "SELECT count(*) FROM \"SuppressionEntry\" WHERE \"userId\"='$USER_ID' AND email='$EMAIL_B' AND reason='COMPLAINED'")" "1"
  check "complaint pauses the campaign" "$(psql_q "SELECT \"pausedReason\" FROM \"Campaign\" WHERE id='$CIDB'")" "COMPLAINT_RATE"
fi

# 8. Dashboard shows send stats.
DASH_HTML="$(curl -s -b "$JAR" "$BASE/dashboard")"
check "dashboard loads" "$(status_of -b "$JAR" "$BASE/dashboard")" "200"
check "dashboard shows send stats labels" "$([ "$(json_str "$DASH_HTML" 'Sent')" -ge 1 ] && [ "$(json_str "$DASH_HTML" 'Delivered')" -ge 1 ] && [ "$(json_str "$DASH_HTML" 'Bounced')" -ge 1 ] && echo yes || echo no)" "yes"
check "dashboard shows bounce and complaint rates" "$([ "$(json_str "$DASH_HTML" 'Bounce rate')" -ge 1 ] && [ "$(json_str "$DASH_HTML" 'Complaint rate')" -ge 1 ] && echo yes || echo no)" "yes"
check "dashboard shows the mail mode" "$([ "$(json_str "$DASH_HTML" 'Test mode')" -ge 1 ] && echo yes || echo no)" "yes"

# Clean up: stop queued messages so delayed jobs do no work, clear gap keys.
docker compose exec -T redis redis-cli del "rl:gap:$CID" "rl:gap:$CIDB" >/dev/null
psql_q "UPDATE \"Message\" SET status='STOPPED' WHERE \"campaignId\" IN ('$CID','$CIDB','$CIDP') AND status='QUEUED'" >/dev/null

echo "----"
echo "PASS=$pass FAIL=$failn (user: $EMAIL, campaign: $CID)"
[ "$failn" -eq 0 ]
