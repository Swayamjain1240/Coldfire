#!/usr/bin/env bash
# Phase 8 end-to-end test: DNS gate screen, warm-up, and the full test-inbox flow.
# Usage: bash scripts/smoke-phase8.sh
# Needs: dev server on http://127.0.0.1:3000 and the worker running (npm run worker).
# Needs: MAIL_TEST_MODE=true, TEST_INBOX set, AI_API_KEY empty and EMAIL_WEBHOOK_SECRET set.
# Uses the local dev database, Redis, capture outbox and a local DNS check only.
# No real mail, no external API and no real HR address is used.
set -u

BASE="${APP_URL:-http://127.0.0.1:3000}"
ORIGIN="$BASE"
JAR="$(mktemp)"
trap 'rm -rf "$JAR"' EXIT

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
post() { curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "$2" "$BASE$1"; }
patch() { curl -s -X PATCH -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "$2" "$BASE$1"; }
get_auth() { curl -s -H "Origin: $ORIGIN" -b "$JAR" "$BASE$1"; }

TEST_INBOX="$(env_val TEST_INBOX | tr 'A-Z' 'a-z')"
OUTBOX="$(env_val MAIL_OUTBOX_DIR)"
OUTBOX="${OUTBOX:-.data/outbox}"
WEBHOOK_SECRET="$(env_val EMAIL_WEBHOOK_SECRET)"
AI_KEY="$(env_val AI_API_KEY)"
TEST_MODE="$(env_val MAIL_TEST_MODE)"

if [ -z "$TEST_INBOX" ]; then
  echo "FAIL: TEST_INBOX is empty in .env. Set it and start the worker."
  exit 1
fi
if [ "$TEST_MODE" = "false" ]; then
  echo "FAIL: MAIL_TEST_MODE=false. This test needs test mode on so every mail goes to TEST_INBOX."
  exit 1
fi
if [ -n "$AI_KEY" ]; then
  echo "FAIL: AI_API_KEY is set in .env. This smoke test uses the offline writer. Clear the key and restart the worker."
  exit 1
fi
if [ -z "$WEBHOOK_SECRET" ]; then
  echo "FAIL: EMAIL_WEBHOOK_SECRET is empty in .env. Set a whsec_ value and restart the dev server."
  exit 1
fi

STAMP="$(date +%s)"
EMAIL="p8a${STAMP}@example.com"
PASSWORD="goodpass${STAMP}"
OUTBOX_BEFORE="$(ls -1 "$OUTBOX" 2>/dev/null | wc -l | tr -d ' ')"

curl -s -o /dev/null -c "$JAR" "$BASE/"
CSRF="$(cookie_val "$JAR" coldfire_csrf)"
curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "{\"name\":\"P8 User\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup"
USER_ID="$(psql_q "SELECT id FROM \"User\" WHERE email='$EMAIL'")"
check "signup creates the end-to-end user" "$([ -n "$USER_ID" ] && echo yes || echo no)" "yes"

PROFILE_JSON='{"fullName":"Asha Rao","roleTitle":"Frontend Developer","company":"Freelance","introText":"I build fast web apps and care about clean UI.","postalAddress":"12 MG Road, Pune 411001","optOutLine":"Reply STOP to opt out."}'
check "profile saved" "$(json_str "$(curl -s -X PUT -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "$PROFILE_JSON" "$BASE/api/profile")" '"ok":true')" "1"

# 1. DNS gate API guards and lookup.
check "domain check without session is blocked" "$(status_of -H "Origin: $ORIGIN" "$BASE/api/domains/example.com/check")" "401"
check "domain check rejects a bad domain" "$(status_of -H "Origin: $ORIGIN" -b "$JAR" "$BASE/api/domains/bad_domain/check")" "400"
DOMAIN_RES="$(get_auth /api/domains/example.invalid/check)"
check "domain check returns the gate result" "$(json_str "$DOMAIN_RES" '"gate"')" "1"
check "unknown domain fails the gate" "$(json_str "$DOMAIN_RES" '"ok":false')" "1"
check "failed gate lists missing records" "$(json_str "$DOMAIN_RES" '"spf"')" "1"
check "domain check row saved" "$(psql_q "SELECT count(*) FROM \"DomainCheck\" WHERE \"userId\"='$USER_ID' AND domain='example.invalid' AND ok=false")" "1"
check "domain check writes an audit row" "$(psql_q "SELECT count(*) FROM \"AuditLog\" WHERE \"userId\"='$USER_ID' AND action='DOMAIN_CHECKED' AND (meta->>'domain')='example.invalid'")" "1"

# 2. Domain screen and nav.
check "domain page redirects signed-out user" "$(status_of "$BASE/domain")" "303"
check "domain page loads with session" "$(status_of -b "$JAR" "$BASE/domain")" "200"
DOMAIN_PAGE="$(curl -s -b "$JAR" "$BASE/domain")"
check "domain page has the gate title and Check DNS button" "$([ "$(json_str "$DOMAIN_PAGE" 'Domain gate')" -ge 1 ] && [ "$(json_str "$DOMAIN_PAGE" 'Check DNS')" -ge 1 ] && echo yes || echo no)" "yes"
check "domain page lists SPF, DKIM and DMARC" "$([ "$(json_str "$DOMAIN_PAGE" 'SPF record')" -ge 1 ] && [ "$(json_str "$DOMAIN_PAGE" 'DKIM record')" -ge 1 ] && [ "$(json_str "$DOMAIN_PAGE" 'DMARC record')" -ge 1 ] && echo yes || echo no)" "yes"
check "domain page shows the sender domain from MAIL_FROM" "$([ "$(json_str "$DOMAIN_PAGE" 'example.com')" -ge 1 ] && echo yes || echo no)" "yes"
DASH_MENU="$(curl -s -b "$JAR" "$BASE/dashboard")"
check "sidebar has a Domain link" "$(json_str "$DASH_MENU" 'href="/domain"')" "1"

# 3. Campaign, import, AI drafts and approval (offline writer).
CREATE="$(post /api/campaigns "{\"name\":\"P8 E2E $STAMP\"}")"
CID="$(printf '%s' "$CREATE" | sed -E 's/.*"id":"([^"]+)".*/\1/')"
check "campaign created" "$(json_str "$CREATE" '"ok":true')" "1"
IMPORT="$(post "/api/campaigns/$CID/import" '{"text":"alice@acme.com, Alice Rao\nbob@beta.io, Bob Sen, Beta\n"}')"
check "import two contacts" "$(json_str "$IMPORT" '"accepted":2')" "1"
CAMPAIGN_JSON="$(get_auth "/api/campaigns/$CID")"
check "campaign starts with warm-up on and cap 10 per day" "$([ "$(json_str "$CAMPAIGN_JSON" '"warmup":true')" -ge 1 ] && [ "$(json_str "$CAMPAIGN_JSON" '"warmupCap":10')" -ge 1 ] && [ "$(json_str "$CAMPAIGN_JSON" '"warmupStartedAt":null')" -ge 1 ] && echo yes || echo no)" "yes"

GEN="$(post "/api/campaigns/$CID/generate" '{"limit":10}')"
check "generate queues two drafts" "$(json_str "$GEN" '"queued":2')" "1"
DRAFTS=0
for _ in $(seq 1 30); do
  DRAFTS="$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"campaignId\"='$CID' AND status='DRAFT' AND \"lastError\" IS NULL")"
  [ "$DRAFTS" = "2" ] && break
  sleep 1
done
check "worker writes two clean drafts" "$DRAFTS" "2"
APPROVE_ALL="$(post "/api/campaigns/$CID/approve-all" '{}')"
check "approve all approves both drafts" "$(json_str "$APPROVE_ALL" '"approved":2')" "1"
check "approved events written" "$(psql_q "SELECT count(*) FROM \"Event\" e JOIN \"Message\" m ON m.id=e.\"messageId\" WHERE m.\"campaignId\"='$CID' AND e.type='APPROVED'")" "2"

# 4. Send through the worker in test mode.
SEND="$(post "/api/campaigns/$CID/send" '{"limit":1}')"
check "send queues one approved draft" "$(json_str "$SEND" '"queued":1')" "1"
check "send reports test mode" "$(json_str "$SEND" '"live":false')" "1"
SENT_STATUS=""
for _ in $(seq 1 30); do
  SENT_STATUS="$(psql_q "SELECT status FROM \"Message\" WHERE \"campaignId\"='$CID' AND status IN ('SENT','DELIVERED','OPENED','BOUNCED','FAILED') ORDER BY \"createdAt\" ASC LIMIT 1")"
  [ "$SENT_STATUS" = "SENT" ] && break
  sleep 1
done
check "worker sends the approved mail in test mode" "$SENT_STATUS" "SENT"
MSG1_ID="$(psql_q "SELECT id FROM \"Message\" WHERE \"campaignId\"='$CID' AND status='SENT' ORDER BY \"createdAt\" ASC LIMIT 1")"
PROVIDER_ID="$(psql_q "SELECT \"providerMessageId\" FROM \"Message\" WHERE id='$MSG1_ID'")"
CONTACT_ID="$(psql_q "SELECT \"contactId\" FROM \"Message\" WHERE id='$MSG1_ID'")"
EMAIL1="$(psql_q "SELECT c.email FROM \"Message\" m JOIN \"Contact\" c ON c.id=m.\"contactId\" WHERE m.id='$MSG1_ID'")"
check "sent mail has a provider id and a follow-up due date" "$(psql_q "SELECT (\"providerMessageId\" IS NOT NULL AND \"followUpDueAt\" IS NOT NULL)::text FROM \"Message\" WHERE id='$MSG1_ID'")" "true"
check "approved send path is audited" "$(psql_q "SELECT count(*) FROM \"AuditLog\" WHERE \"userId\"='$USER_ID' AND action='CAMPAIGN_SEND_QUEUED' AND (meta->>'approved')='true' AND (meta->>'live')='false'")" "1"

NEW_OUTBOX="$(ls -1t "$OUTBOX"/*.json 2>/dev/null | head -1)"
check "one new capture outbox mail" "$(ls -1 "$OUTBOX"/*.json 2>/dev/null | wc -l | tr -d ' ')" "$((OUTBOX_BEFORE + 1))"
if [ -n "$NEW_OUTBOX" ]; then
  MAIL_JSON="$(cat "$NEW_OUTBOX")"
  check "test mode rewrites recipient to TEST_INBOX" "$(json_str "$MAIL_JSON" "\"to\": \"$TEST_INBOX\"")" "1"
  check "test mode keeps the [TEST] subject prefix" "$(json_str "$MAIL_JSON" '"subject": "\[TEST\]')" "1"
fi

check "first sent mail starts warm-up" "$(psql_q "SELECT (\"warmupStartedAt\" IS NOT NULL)::text FROM \"Campaign\" WHERE id='$CID'")" "true"
CAMPAIGN_AFTER="$(get_auth "/api/campaigns/$CID")"
check "campaign API shows warm-up day 1 with cap 10 per day" "$([ "$(json_str "$CAMPAIGN_AFTER" '"warmupDay":1')" -ge 1 ] && [ "$(json_str "$CAMPAIGN_AFTER" '"warmupCap":10')" -ge 1 ] && echo yes || echo no)" "yes"
check "campaign page still loads after the send" "$(status_of -b "$JAR" "$BASE/campaigns/$CID")" "200"

# 5. Signed webhook: delivered then opened.
TS="$(date +%s)"
BODY_DELIVERED="{\"type\":\"email.delivered\",\"created_at\":\"2026-12-18T10:00:00Z\",\"data\":{\"email_id\":\"$PROVIDER_ID\"}}"
SIG_DELIVERED="$(svix_sign "$WEBHOOK_SECRET" "evt-${STAMP}-1" "$TS" "$BODY_DELIVERED")"
DELIVERED_RES="$(curl -s -X POST -H 'Content-Type: application/json' -H "svix-id: evt-${STAMP}-1" -H "svix-timestamp: $TS" -H "svix-signature: v1,$SIG_DELIVERED" -d "$BODY_DELIVERED" "$BASE/api/webhooks/mail")"
check "signed delivered event accepted" "$(json_str "$DELIVERED_RES" '"handled":true')" "1"
check "message moves to DELIVERED" "$(psql_q "SELECT status FROM \"Message\" WHERE id='$MSG1_ID'")" "DELIVERED"

BODY_OPENED="{\"type\":\"email.opened\",\"created_at\":\"2026-12-18T10:01:00Z\",\"data\":{\"email_id\":\"$PROVIDER_ID\"}}"
SIG_OPENED="$(svix_sign "$WEBHOOK_SECRET" "evt-${STAMP}-2" "$TS" "$BODY_OPENED")"
OPENED_RES="$(curl -s -X POST -H 'Content-Type: application/json' -H "svix-id: evt-${STAMP}-2" -H "svix-timestamp: $TS" -H "svix-signature: v1,$SIG_OPENED" -d "$BODY_OPENED" "$BASE/api/webhooks/mail")"
check "signed opened event accepted" "$(json_str "$OPENED_RES" '"handled":true')" "1"
check "message moves to OPENED" "$(psql_q "SELECT status FROM \"Message\" WHERE id='$MSG1_ID'")" "OPENED"

# 6. Reply review: a human label marks the mail REPLIED and stops the pending follow-up.
psql_q "INSERT INTO \"Reply\" (id,\"messageId\",\"userId\",\"fromEmail\",subject,text,label,\"isOptOut\",\"receivedAt\",\"externalKey\",\"createdAt\") VALUES (gen_random_uuid(),'$MSG1_ID','$USER_ID','$EMAIL1','Re: Quick intro','I am interested. Can we schedule a call?','UNCLEAR',false,now(),'smoke8-$STAMP-r1',now())" >/dev/null
RID="$(psql_q "SELECT id FROM \"Reply\" WHERE \"externalKey\"='smoke8-$STAMP-r1'")"
psql_q "INSERT INTO \"Message\" (id,\"campaignId\",\"contactId\",\"userId\",subject,body,status,\"idempotencyKey\",\"isFollowUp\",\"createdAt\",\"updatedAt\") VALUES (gen_random_uuid(),'$CID','$CONTACT_ID','$USER_ID','Following up: Quick intro','Pending follow-up.','QUEUED','followup:$CID:$CONTACT_ID',true,now(),now())" >/dev/null
FUP_ID="$(psql_q "SELECT id FROM \"Message\" WHERE \"campaignId\"='$CID' AND \"isFollowUp\"=true LIMIT 1")"
LABEL_RES="$(patch "/api/replies/$RID" '{"label":"INTERESTED"}')"
check "reply label saved" "$(json_str "$LABEL_RES" '"label":"INTERESTED"')" "1"
check "reply label cancels the pending follow-up" "$(json_str "$LABEL_RES" '"cancelledFollowUps":1')" "1"
check "message is REPLIED with the label" "$(psql_q "SELECT status || ':' || COALESCE(\"replyLabel\"::text,'') FROM \"Message\" WHERE id='$MSG1_ID'")" "REPLIED:INTERESTED"
check "pending follow-up is STOPPED" "$(psql_q "SELECT status FROM \"Message\" WHERE id='$FUP_ID'")" "STOPPED"
check "reply label event written" "$(psql_q "SELECT count(*) FROM \"Event\" WHERE \"messageId\"='$MSG1_ID' AND type='REPLY_LABELED'")" "1"
check "follow-up cancel event written" "$(psql_q "SELECT count(*) FROM \"Event\" WHERE \"messageId\"='$MSG1_ID' AND type='FOLLOWUP_CANCELLED'")" "1"
check "reply label writes an audit row" "$(psql_q "SELECT count(*) FROM \"AuditLog\" WHERE \"userId\"='$USER_ID' AND action='REPLY_LABELED' AND (meta->>'replyId')='$RID'")" "1"

# 7. Dashboard reflects the end-to-end run.
DASH="$(curl -s -b "$JAR" "$BASE/dashboard")"
check "dashboard loads" "$(status_of -b "$JAR" "$BASE/dashboard")" "200"
check "dashboard shows send stats and the reply count label" "$([ "$(json_str "$DASH" 'Sent')" -ge 1 ] && [ "$(json_str "$DASH" 'Replied')" -ge 1 ] && echo yes || echo no)" "yes"
check "dashboard shows the test mode badge" "$([ "$(json_str "$DASH" 'Test mode')" -ge 1 ] && echo yes || echo no)" "yes"
check "dashboard has the Domain nav link" "$(json_str "$DASH" 'href="/domain"')" "1"

# Clean up: clear gap and domain keys, stop the leftover approved draft.
docker compose exec -T redis redis-cli del "rl:gap:$CID" "rl:domain:acme.com" "rl:domain:beta.io" >/dev/null
psql_q "UPDATE \"Message\" SET status='STOPPED' WHERE \"campaignId\"='$CID' AND status IN ('APPROVED','QUEUED')" >/dev/null

echo "----"
echo "PASS=$pass FAIL=$failn (user: $EMAIL, campaign: $CID)"
[ "$failn" -eq 0 ]
