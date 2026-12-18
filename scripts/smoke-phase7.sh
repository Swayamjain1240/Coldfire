#!/usr/bin/env bash
# Phase 7 smoke test: reply list, label updates, follow-up stop and Replies screen.
# Usage: bash scripts/smoke-phase7.sh
# Needs: dev server on http://127.0.0.1:3000 and local Postgres/Redis.
# Seeds sent messages and replies through SQL, then checks the web API and page.
# No IMAP or other external API is called.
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
psql_q() { docker compose exec -T postgres psql -U coldfire -d coldfire -tAc "$1" | tr -d '\r'; }
post() { curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "$2" "$BASE$1"; }
patch() { curl -s -X PATCH -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "$2" "$BASE$1"; }
get_auth() { curl -s -H "Origin: $ORIGIN" -b "$JAR" "$BASE$1"; }

STAMP="$(date +%s)"
EMAIL="p7a${STAMP}@example.com"
EMAIL2="p7b${STAMP}@example.com"
PASSWORD="goodpass${STAMP}"

curl -s -o /dev/null -c "$JAR" "$BASE/"
CSRF="$(cookie_val "$JAR" coldfire_csrf)"
curl -s -o /dev/null -c "$JAR2" "$BASE/"
CSRF2="$(cookie_val "$JAR2" coldfire_csrf)"

curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "{\"name\":\"P7 User\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup"
curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -c "$JAR2" -d "{\"name\":\"P7 Other\",\"email\":\"$EMAIL2\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup"

USER_ID="$(psql_q "SELECT id FROM \"User\" WHERE email='$EMAIL'")"
USER2_ID="$(psql_q "SELECT id FROM \"User\" WHERE email='$EMAIL2'")"

# Campaign for user 1 with two contacts.
CREATE="$(post /api/campaigns "{\"name\":\"P7 Replies $STAMP\"}")"
CID="$(printf '%s' "$CREATE" | sed -E 's/.*"id":"([^"]+)".*/\1/')"
IMPORT="$(post "/api/campaigns/$CID/import" '{"text":"riya@reply.io, Riya Rao\nravi@reply.io, Ravi Iyer\n"}')"
check "import two contacts" "$(json_str "$IMPORT" '"accepted":2')" "1"

# Campaign for user 2 with one contact.
CREATE2="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -d "{\"name\":\"P7 Other $STAMP\"}" "$BASE/api/campaigns")"
CID2="$(printf '%s' "$CREATE2" | sed -E 's/.*"id":"([^"]+)".*/\1/')"
curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -d '{"text":"other@reply.io, Other One\n"}' "$BASE/api/campaigns/$CID2/import"

# Seed sent messages.
psql_q "INSERT INTO \"Message\" (id,\"campaignId\",\"contactId\",\"userId\",subject,body,status,\"sentAt\",\"idempotencyKey\",\"followUpDueAt\",\"createdAt\",\"updatedAt\") SELECT gen_random_uuid(),'$CID',c.id,'$USER_ID','Quick intro','Original sent mail.','SENT',now(),'smoke7:'||'$CID'||':'||c.id,now()+interval '4 days',now(),now() FROM \"Contact\" c WHERE c.\"campaignId\"='$CID'" >/dev/null
psql_q "INSERT INTO \"Message\" (id,\"campaignId\",\"contactId\",\"userId\",subject,body,status,\"sentAt\",\"idempotencyKey\",\"followUpDueAt\",\"createdAt\",\"updatedAt\") SELECT gen_random_uuid(),'$CID2',c.id,'$USER2_ID','Quick intro','Other sent mail.','SENT',now(),'smoke7:'||'$CID2'||':'||c.id,now()+interval '4 days',now(),now() FROM \"Contact\" c WHERE c.\"campaignId\"='$CID2'" >/dev/null

M1="$(psql_q "SELECT m.id FROM \"Message\" m JOIN \"Contact\" c ON c.id=m.\"contactId\" WHERE m.\"campaignId\"='$CID' AND c.email='riya@reply.io'")"
M2="$(psql_q "SELECT m.id FROM \"Message\" m JOIN \"Contact\" c ON c.id=m.\"contactId\" WHERE m.\"campaignId\"='$CID' AND c.email='ravi@reply.io'")"
M3="$(psql_q "SELECT m.id FROM \"Message\" m JOIN \"Contact\" c ON c.id=m.\"contactId\" WHERE m.\"campaignId\"='$CID2' AND c.email='other@reply.io'")"
check "sent messages seeded" "$(psql_q "SELECT count(*) FROM \"Message\" WHERE id IN ('$M1','$M2','$M3') AND status='SENT' AND \"sentAt\" IS NOT NULL")" "3"

# Seed replies: interested (Riya), unclear (Ravi), other user (Other).
psql_q "INSERT INTO \"Reply\" (id,\"messageId\",\"userId\",\"fromEmail\",subject,text,label,\"isOptOut\",\"receivedAt\",\"externalKey\",\"createdAt\") VALUES (gen_random_uuid(),'$M1','$USER_ID','riya@reply.io','Re: Quick intro','I am interested. Can we schedule a call?','INTERESTED',false,now(),'smoke7-$STAMP-r1',now())" >/dev/null
psql_q "INSERT INTO \"Reply\" (id,\"messageId\",\"userId\",\"fromEmail\",subject,text,label,\"isOptOut\",\"receivedAt\",\"externalKey\",\"createdAt\") VALUES (gen_random_uuid(),'$M2','$USER_ID','ravi@reply.io','Re: Quick intro','I saw your note today.','UNCLEAR',false,now(),'smoke7-$STAMP-r2',now())" >/dev/null
psql_q "INSERT INTO \"Reply\" (id,\"messageId\",\"userId\",\"fromEmail\",subject,text,label,\"isOptOut\",\"receivedAt\",\"externalKey\",\"createdAt\") VALUES (gen_random_uuid(),'$M3','$USER2_ID','other@reply.io','Re: Quick intro','Tell me more about the role.','INTERESTED',false,now(),'smoke7-$STAMP-r3',now())" >/dev/null
psql_q "UPDATE \"Message\" SET status='REPLIED', \"replyLabel\"='INTERESTED', \"replyAt\"=now(), \"repliedAt\"=now() WHERE id='$M1'" >/dev/null
psql_q "UPDATE \"Message\" SET status='REPLIED', \"replyLabel\"='UNCLEAR', \"replyAt\"=now(), \"repliedAt\"=now() WHERE id='$M2'" >/dev/null
psql_q "UPDATE \"Message\" SET status='REPLIED', \"replyLabel\"='INTERESTED', \"replyAt\"=now(), \"repliedAt\"=now() WHERE id='$M3'" >/dev/null
R1="$(psql_q "SELECT id FROM \"Reply\" WHERE \"externalKey\"='smoke7-$STAMP-r1'")"
R2="$(psql_q "SELECT id FROM \"Reply\" WHERE \"externalKey\"='smoke7-$STAMP-r2'")"
R3="$(psql_q "SELECT id FROM \"Reply\" WHERE \"externalKey\"='smoke7-$STAMP-r3'")"

# Pending follow-ups for both user 1 contacts.
psql_q "INSERT INTO \"Message\" (id,\"campaignId\",\"contactId\",\"userId\",subject,body,status,\"idempotencyKey\",\"isFollowUp\",\"createdAt\",\"updatedAt\") SELECT gen_random_uuid(),'$CID',c.id,'$USER_ID','Following up: Quick intro','Pending follow-up.','QUEUED','followup:'||'$CID'||':'||c.id,true,now(),now() FROM \"Contact\" c WHERE c.\"campaignId\"='$CID'" >/dev/null
FUP1="$(psql_q "SELECT f.id FROM \"Message\" f JOIN \"Contact\" c ON c.id=f.\"contactId\" WHERE f.\"campaignId\"='$CID' AND f.\"isFollowUp\"=true AND c.email='riya@reply.io'")"
FUP2="$(psql_q "SELECT f.id FROM \"Message\" f JOIN \"Contact\" c ON c.id=f.\"contactId\" WHERE f.\"campaignId\"='$CID' AND f.\"isFollowUp\"=true AND c.email='ravi@reply.io'")"

# 1. Reply list API guards and owner scoping.
check "list replies without session is blocked" "$(status_of -H "Origin: $ORIGIN" "$BASE/api/replies")" "401"
LIST="$(get_auth /api/replies)"
check "list replies returns user replies" "$(json_str "$LIST" '"items"')" "1"
check "list shows interested reply" "$(json_str "$LIST" 'riya@reply.io')" "1"
check "list hides other user reply" "$(json_str "$LIST" 'other@reply.io')" "0"
LIST_U="$(get_auth '/api/replies?label=UNCLEAR')"
check "label filter lists only unclear" "$(json_str "$LIST_U" 'ravi@reply.io')" "1"
check "label filter hides interested reply" "$(json_str "$LIST_U" 'riya@reply.io')" "0"
check "bad label is rejected" "$(status_of -H "Origin: $ORIGIN" -b "$JAR" "$BASE/api/replies?label=BAD")" "400"
check "limit 0 is rejected" "$(status_of -H "Origin: $ORIGIN" -b "$JAR" "$BASE/api/replies?limit=0")" "400"
check "limit 101 is rejected" "$(status_of -H "Origin: $ORIGIN" -b "$JAR" "$BASE/api/replies?limit=101")" "400"
check "unknown query field is rejected" "$(status_of -H "Origin: $ORIGIN" -b "$JAR" "$BASE/api/replies?userId=$USER2_ID")" "400"
LIST2="$(curl -s -H "Origin: $ORIGIN" -b "$JAR2" "$BASE/api/replies")"
check "other user sees own reply only" "$(json_str "$LIST2" 'other@reply.io')" "1"
check "other user cannot see user 1 reply" "$(json_str "$LIST2" 'riya@reply.io')" "0"

# 2. Replies page and nav.
check "replies page redirects signed-out user" "$(status_of -b /dev/null "$BASE/replies")" "303"
check "replies page loads with session" "$(status_of -b "$JAR" "$BASE/replies")" "200"
PAGE="$(curl -s -b "$JAR" "$BASE/replies")"
check "replies page has title and follow-up tab" "$(json_str "$PAGE" 'Follow-ups')" "1"
check "replies page shows reply data" "$([ "$(json_str "$PAGE" 'riya@reply.io')" -ge 1 ] && echo yes || echo no)" "yes"
check "replies page hides other user data" "$(json_str "$PAGE" 'other@reply.io')" "0"
PAGE2="$(curl -s -b "$JAR2" "$BASE/replies")"
check "other user page shows own reply" "$([ "$(json_str "$PAGE2" 'other@reply.io')" -ge 1 ] && echo yes || echo no)" "yes"
check "other user page hides user 1 reply" "$(json_str "$PAGE2" 'riya@reply.io')" "0"
DASH="$(curl -s -b "$JAR" "$BASE/dashboard")"
check "sidebar has Replies link" "$(json_str "$DASH" 'href="/replies"')" "1"

# 3. Reply label update guards and effects.
check "label update without session is blocked" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "Origin: $ORIGIN" -d '{"label":"NO"}' "$BASE/api/replies/$R2")" "403"
check "label update needs CSRF" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "Origin: $ORIGIN" -b "$JAR" -d '{"label":"NO"}' "$BASE/api/replies/$R2")" "403"
check "other user gets 404 on label update" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -d '{"label":"NO"}' "$BASE/api/replies/$R2")" "404"
check "bad label is rejected" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"label":"MAYBE"}' "$BASE/api/replies/$R2")" "400"
check "unknown field is rejected" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"label":"NO","labelId":"x"}' "$BASE/api/replies/$R2")" "400"

RELABEL="$(patch "/api/replies/$R2" '{"label":"NO"}')"
check "relabel to NO succeeds" "$(json_str "$RELABEL" '"ok":true')" "1"
check "relabel to NO cancels the pending follow-up" "$(json_str "$RELABEL" '"cancelledFollowUps":1')" "1"
check "relabel to NO suppresses the address" "$(json_str "$RELABEL" '"suppressed":true')" "1"
check "reply label saved as NO" "$(psql_q "SELECT label FROM \"Reply\" WHERE id='$R2'")" "NO"
check "suppression entry added with reason MANUAL" "$(psql_q "SELECT COALESCE((SELECT reason::text FROM \"SuppressionEntry\" WHERE \"userId\"='$USER_ID' AND email='ravi@reply.io'),'')")" "MANUAL"
check "pending follow-up is STOPPED" "$(psql_q "SELECT status FROM \"Message\" WHERE id='$FUP2'")" "STOPPED"
check "relabel writes REPLY_LABELED audit row" "$(psql_q "SELECT count(*) FROM \"AuditLog\" WHERE \"userId\"='$USER_ID' AND action='REPLY_LABELED' AND (meta->>'replyId')='$R2'")" "1"
check "relabel writes SUPPRESSION_ADDED audit row" "$(psql_q "SELECT count(*) FROM \"AuditLog\" WHERE \"userId\"='$USER_ID' AND action='SUPPRESSION_ADDED' AND (meta->>'replyId')='$R2'")" "1"
check "relabel writes FOLLOWUP_CANCELLED event" "$(psql_q "SELECT count(*) FROM \"Event\" WHERE \"messageId\"='$M2' AND type='FOLLOWUP_CANCELLED'")" "1"

RELABEL2="$(patch "/api/replies/$R1" '{"label":"NOT_NOW"}')"
check "relabel interested reply to NOT_NOW succeeds" "$(json_str "$RELABEL2" '"label":"NOT_NOW"')" "1"
check "relabel without opt-out adds no suppression" "$(psql_q "SELECT count(*) FROM \"SuppressionEntry\" WHERE \"userId\"='$USER_ID' AND email='riya@reply.io'")" "0"

# 4. Stop follow-up guards and effect.
# The relabel above already cancelled the Riya follow-up. Requeue it to test the stop route.
psql_q "UPDATE \"Message\" SET status='QUEUED', \"lastError\"=NULL WHERE id='$FUP1'" >/dev/null
check "stop follow-up without session is blocked" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "Origin: $ORIGIN" -d '{"stop":true}' "$BASE/api/messages/$M1/follow-up")" "403"
check "stop follow-up needs CSRF" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "Origin: $ORIGIN" -b "$JAR" -d '{"stop":true}' "$BASE/api/messages/$M1/follow-up")" "403"
check "other user gets 404 on stop follow-up" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -d '{"stop":true}' "$BASE/api/messages/$M1/follow-up")" "404"
check "stop follow-up with stop false is rejected" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"stop":false}' "$BASE/api/messages/$M1/follow-up")" "400"
check "stop follow-up with unknown field is rejected" "$(status_of -X PATCH -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"stop":true,"reason":"x"}' "$BASE/api/messages/$M1/follow-up")" "400"

STOP="$(patch "/api/messages/$M1/follow-up" '{"stop":true}')"
check "stop follow-up succeeds" "$(json_str "$STOP" '"followUpDisabled":true')" "1"
check "stop follow-up cancels the pending follow-up" "$(json_str "$STOP" '"cancelledFollowUps":1')" "1"
check "message has follow-ups disabled" "$(psql_q "SELECT (\"followUpDisabled\" AND \"followUpDueAt\" IS NULL)::text FROM \"Message\" WHERE id='$M1'")" "true"
check "pending follow-up is STOPPED" "$(psql_q "SELECT status FROM \"Message\" WHERE id='$FUP1'")" "STOPPED"
check "follow-up stop writes an event" "$(psql_q "SELECT count(*) FROM \"Event\" WHERE \"messageId\"='$M1' AND type='FOLLOWUP_DISABLED'")" "1"
check "follow-up stop writes an audit row" "$(psql_q "SELECT count(*) FROM \"AuditLog\" WHERE \"userId\"='$USER_ID' AND action='FOLLOWUP_DISABLED' AND (meta->>'messageId')='$M1'")" "1"

echo "----"
echo "PASS=$pass FAIL=$failn (user: $EMAIL, campaign: $CID)"
[ "$failn" -eq 0 ]
