#!/usr/bin/env bash
# Account delete smoke test: confirm step, full data removal, do-not-contact list,
# resume file removal, session clear, audit row and the /account page.
# Usage: bash scripts/smoke-account.sh
# Needs: dev server on http://127.0.0.1:3000 and local Postgres/Redis.
# Uses the local dev database only. No mail is sent and no external API is called.
set -u

BASE="${APP_URL:-http://127.0.0.1:3000}"
ORIGIN="$BASE"
JAR="$(mktemp)"
JAR2="$(mktemp)"
TMP="$(mktemp -d)"
TMPW="$(cygpath -m "$TMP" 2>/dev/null || printf '%s' "$TMP")"
trap 'rm -rf "$JAR" "$JAR2" "$TMP"' EXIT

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
post() { curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "$2" "$BASE$1"; }
delete_auth() { curl -s -X DELETE -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "$2" "$BASE$1"; }
delete_other() { curl -s -X DELETE -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -c "$JAR2" -d "$2" "$BASE$1"; }

STAMP="$(date +%s)"
EMAIL="p9a${STAMP}@example.com"
EMAIL2="p9b${STAMP}@example.com"
PASSWORD="goodpass${STAMP}"
ALICE="alice-${STAMP}@acme.com"
BOB="bob-${STAMP}@beta.io"
OPTOUT="optout-${STAMP}@gamma.org"
REPLIER="reply-${STAMP}@reply.io"
DNC_IMPORT="dnc-import-${STAMP}@delta.io"

curl -s -o /dev/null -c "$JAR" "$BASE/"
CSRF="$(cookie_val "$JAR" coldfire_csrf)"
curl -s -o /dev/null -c "$JAR2" "$BASE/"
CSRF2="$(cookie_val "$JAR2" coldfire_csrf)"

curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "{\"name\":\"P9 User\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup"
curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -c "$JAR2" -d "{\"name\":\"P9 Other\",\"email\":\"$EMAIL2\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup"
USER_ID="$(psql_q "SELECT id FROM \"User\" WHERE email='$EMAIL'")"
USER2_ID="$(psql_q "SELECT id FROM \"User\" WHERE email='$EMAIL2'")"
check "two users signed up" "$([ -n "$USER_ID" ] && [ -n "$USER2_ID" ] && echo yes || echo no)" "yes"

# Build user data: profile, resume, campaign, contacts, suppression, message, event, reply, domain check.
PROFILE_JSON='{"fullName":"Asha Rao","roleTitle":"Frontend Developer","company":"Freelance","introText":"I build fast web apps and care about clean UI.","postalAddress":"12 MG Road, Pune 411001","optOutLine":"Reply STOP to opt out."}'
curl -s -o /dev/null -X PUT -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "$PROFILE_JSON" "$BASE/api/profile"
printf '%%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%%%EOF\n' > "$TMP/resume.pdf"
RESUME_RES="$(curl -s -X POST -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -F "resume=@$TMPW/resume.pdf;type=application/pdf" "$BASE/api/profile/resume")"
check "resume uploaded before delete" "$(json_str "$RESUME_RES" '"fileName":"resume.pdf"')" "1"
check "resume folder exists before delete" "$([ -d ".data/resumes/$USER_ID" ] && echo yes || echo no)" "yes"

CREATE="$(post /api/campaigns "{\"name\":\"P9 Delete $STAMP\"}")"
CID="$(printf '%s' "$CREATE" | sed -E 's/.*"id":"([^"]+)".*/\1/')"
check "campaign created" "$(json_str "$CREATE" '"ok":true')" "1"
IMPORT="$(post "/api/campaigns/$CID/import" "{\"text\":\"$ALICE, Alice Rao\\n$BOB, Bob Sen, Beta\\n\"}")"
check "two contacts imported" "$(json_str "$IMPORT" '"accepted":2')" "1"
CONTACT_ID="$(psql_q "SELECT id FROM \"Contact\" WHERE \"campaignId\"='$CID' AND email='$ALICE'")"

psql_q "INSERT INTO \"SuppressionEntry\" (id,\"userId\",email,reason) VALUES (gen_random_uuid(),'$USER_ID','$OPTOUT','MANUAL')" >/dev/null
MSG_ID="$(psql_q "INSERT INTO \"Message\" (id,\"campaignId\",\"contactId\",\"userId\",subject,body,status,\"sentAt\",\"idempotencyKey\",\"createdAt\",\"updatedAt\") VALUES (gen_random_uuid(),'$CID','$CONTACT_ID','$USER_ID','Quick intro','Body text.','SENT',now(),'smoke9:$CID',now(),now()) RETURNING id" | head -1)"
psql_q "INSERT INTO \"Event\" (id,\"messageId\",type,meta,\"createdAt\") VALUES (gen_random_uuid(),'$MSG_ID','SENT','{}'::jsonb,now())" >/dev/null
psql_q "INSERT INTO \"Reply\" (id,\"messageId\",\"userId\",\"fromEmail\",subject,text,label,\"isOptOut\",\"receivedAt\",\"externalKey\",\"createdAt\") VALUES (gen_random_uuid(),'$MSG_ID','$USER_ID','$REPLIER','Re: Quick intro','Interested.','INTERESTED',false,now(),'smoke9-$STAMP-r1',now())" >/dev/null
psql_q "INSERT INTO \"DomainCheck\" (id,\"userId\",domain,ok,spf,dkim,dmarc,\"checkedAt\",\"createdAt\",\"updatedAt\") VALUES (gen_random_uuid(),'$USER_ID','example.com',false,false,false,false,now(),now(),now())" >/dev/null
check "user data seeded" "$([ "$(psql_q "SELECT count(*) FROM \"Campaign\" WHERE \"userId\"='$USER_ID'")" = "1" ] && [ "$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"userId\"='$USER_ID'")" = "1" ] && echo yes || echo no)" "yes"

# Other user data that must not be touched.
CREATE2="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -c "$JAR2" -d "{\"name\":\"P9 Other $STAMP\"}" "$BASE/api/campaigns")"
CID2="$(printf '%s' "$CREATE2" | sed -E 's/.*"id":"([^"]+)".*/\1/')"
OTHER_EMAIL="other-p9-${STAMP}@example.com"
curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -d "{\"text\":\"$OTHER_EMAIL, Other One\\n\"}" "$BASE/api/campaigns/$CID2/import"

# Pre-existing do-not-contact row for one address: the delete must keep it and not add a duplicate.
psql_q "INSERT INTO \"DoNotContact\" (id,email,reason,\"createdAt\") VALUES (gen_random_uuid(),'$OPTOUT','MANUAL',now())" >/dev/null
# Global do-not-contact row checked by the import cleaner.
psql_q "INSERT INTO \"DoNotContact\" (id,email,reason,\"createdAt\") VALUES (gen_random_uuid(),'$DNC_IMPORT','MANUAL',now())" >/dev/null

# 1. Endpoint guards.
check "delete without session is blocked" "$(status_of -X DELETE -H 'Content-Type: application/json' -H 'Origin: '"$ORIGIN" -d '{}' "$BASE/api/account")" "403"
check "delete needs CSRF" "$(status_of -X DELETE -H 'Content-Type: application/json' -b "$JAR" -d '{"confirm":"DELETE","password":"goodpass"}' "$BASE/api/account")" "403"
check "delete needs a JSON body" "$(status_of -X DELETE -b "$JAR" -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" "$BASE/api/account")" "400"

BAD_CONFIRM="$(delete_auth /api/account "{\"confirm\":\"delete\",\"password\":\"$PASSWORD\"}")"
check "wrong confirm text is rejected" "$(json_str "$BAD_CONFIRM" '"VALIDATION_FAILED"')" "1"
check "wrong confirm leaves the user in place" "$(psql_q "SELECT count(*) FROM \"User\" WHERE id='$USER_ID'")" "1"
BAD_PASSWORD="$(delete_auth /api/account '{"confirm":"DELETE","password":"wrongpass123"}')"
check "wrong password is rejected with a field" "$(json_str "$BAD_PASSWORD" 'Password is incorrect')" "1"
check "wrong password leaves the user in place" "$(psql_q "SELECT count(*) FROM \"User\" WHERE id='$USER_ID'")" "1"
check "unknown field is rejected" "$(status_of -X DELETE -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "{\"confirm\":\"DELETE\",\"password\":\"$PASSWORD\",\"userId\":\"$USER2_ID\"}" "$BASE/api/account")" "400"
check "refused attempts write audit rows" "$(psql_q "SELECT count(*) FROM \"AuditLog\" WHERE \"userId\"='$USER_ID' AND action='ACCOUNT_DELETE_REFUSED'")" "3"

# 2. Import cleaner skips global do-not-contact addresses.
IMPORT_DNC="$(post "/api/campaigns/$CID/import" "{\"text\":\"$DNC_IMPORT, Blocked One\\n\"}")"
check "import rejects a global do-not-contact address" "$(json_str "$IMPORT_DNC" '"SUPPRESSED":1')" "1"
check "import adds no contact for the do-not-contact address" "$(json_str "$IMPORT_DNC" '"accepted":0')" "1"

# 3. Account page and nav.
check "account page redirects signed-out user" "$(status_of "$BASE/account")" "303"
check "account page loads with session" "$(status_of -b "$JAR" "$BASE/account")" "200"
ACCOUNT_PAGE="$(curl -s -b "$JAR" "$BASE/account")"
check "account page has the confirm step fields" "$([ "$(json_str "$ACCOUNT_PAGE" 'Type DELETE to confirm')" -ge 1 ] && [ "$(json_str "$ACCOUNT_PAGE" 'Current password')" -ge 1 ] && [ "$(json_str "$ACCOUNT_PAGE" 'Delete account permanently')" -ge 1 ] && echo yes || echo no)" "yes"
DASH="$(curl -s -b "$JAR" "$BASE/dashboard")"
check "sidebar has an Account link" "$(json_str "$DASH" 'href="/account"')" "1"

# 4. Successful delete.
DELETED="$(delete_auth /api/account "{\"confirm\":\"DELETE\",\"password\":\"$PASSWORD\"}")"
check "delete returns ok" "$(json_str "$DELETED" '"deleted":true')" "1"
check "delete reports five addresses" "$(json_str "$DELETED" '"addresses":5')" "1"
check "delete adds four new do-not-contact rows (one already existed)" "$(json_str "$DELETED" '"doNotContactAdded":4')" "1"
check "all five addresses are on the do-not-contact list" "$(psql_q "SELECT count(*) FROM \"DoNotContact\" WHERE email IN ('$ALICE','$BOB','$OPTOUT','$REPLIER','$EMAIL')")" "5"
check "old do-not-contact row keeps its MANUAL reason" "$(psql_q "SELECT reason FROM \"DoNotContact\" WHERE email='$OPTOUT'")" "MANUAL"
check "new do-not-contact rows use ACCOUNT_DELETED" "$(psql_q "SELECT count(*) FROM \"DoNotContact\" WHERE email IN ('$ALICE','$BOB','$REPLIER','$EMAIL') AND reason='ACCOUNT_DELETED'")" "4"

check "user row is gone" "$(psql_q "SELECT count(*) FROM \"User\" WHERE id='$USER_ID'")" "0"
check "sender profile is gone" "$(psql_q "SELECT count(*) FROM \"SenderProfile\" WHERE \"userId\"='$USER_ID'")" "0"
check "campaign is gone" "$(psql_q "SELECT count(*) FROM \"Campaign\" WHERE \"userId\"='$USER_ID'")" "0"
check "contacts are gone" "$(psql_q "SELECT count(*) FROM \"Contact\" WHERE \"campaignId\"='$CID'")" "0"
check "messages are gone" "$(psql_q "SELECT count(*) FROM \"Message\" WHERE \"userId\"='$USER_ID'")" "0"
check "events are gone" "$(psql_q "SELECT count(*) FROM \"Event\" WHERE \"messageId\"='$MSG_ID'")" "0"
check "replies are gone" "$(psql_q "SELECT count(*) FROM \"Reply\" WHERE \"userId\"='$USER_ID'")" "0"
check "suppressions are gone" "$(psql_q "SELECT count(*) FROM \"SuppressionEntry\" WHERE \"userId\"='$USER_ID'")" "0"
check "domain checks are gone" "$(psql_q "SELECT count(*) FROM \"DomainCheck\" WHERE \"userId\"='$USER_ID'")" "0"
check "sessions are gone" "$(psql_q "SELECT count(*) FROM \"Session\" WHERE \"userId\"='$USER_ID'")" "0"
check "resume folder is gone" "$([ ! -d ".data/resumes/$USER_ID" ] && echo yes || echo no)" "yes"

check "account delete audit row survives with no user id" "$(psql_q "SELECT count(*) FROM \"AuditLog\" WHERE \"userId\" IS NULL AND action='ACCOUNT_DELETED' AND (meta->>'deletedUserId')='$USER_ID' AND (meta->>'doNotContactAdded')='4'")" "1"
check "earlier audit rows survive with no user id" "$([ "$(psql_q "SELECT count(*) FROM \"AuditLog\" WHERE \"userId\" IS NULL AND action IN ('PROFILE_SAVED','RESUME_UPLOADED','CAMPAIGN_CREATED','CAMPAIGN_IMPORT')")" -ge 4 ] && echo yes || echo no)" "yes"
check "no audit row still points at the deleted user" "$(psql_q "SELECT count(*) FROM \"AuditLog\" WHERE \"userId\"='$USER_ID'")" "0"

# 5. Session is cleared and old login fails.
check "old session cannot read account" "$(status_of -H "Origin: $ORIGIN" -b "$JAR" "$BASE/api/auth/me")" "401"
check "account page redirects after delete" "$(status_of -b "$JAR" "$BASE/account")" "303"
LOGIN_AFTER="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signin")"
check "old login fails after delete" "$(json_str "$LOGIN_AFTER" '"UNAUTHENTICATED"')" "1"

# 6. Other user data stays.
check "other user account still exists" "$(psql_q "SELECT count(*) FROM \"User\" WHERE id='$USER2_ID'")" "1"
check "other user campaign still exists" "$(psql_q "SELECT count(*) FROM \"Campaign\" WHERE \"userId\"='$USER2_ID'")" "1"
check "other user contacts still exist" "$(psql_q "SELECT count(*) FROM \"Contact\" WHERE \"campaignId\"='$CID2'")" "1"

# 7. Second user can delete too, with only their addresses added.
OTHER_RES="$(delete_other /api/account "{\"confirm\":\"DELETE\",\"password\":\"$PASSWORD\"}")"
check "second user delete succeeds" "$(json_str "$OTHER_RES" '"deleted":true')" "1"
check "second user rows are gone" "$(psql_q "SELECT count(*) FROM \"User\" WHERE id='$USER2_ID'")" "0"
check "second user addresses added to do-not-contact" "$(psql_q "SELECT count(*) FROM \"DoNotContact\" WHERE email IN ('$OTHER_EMAIL','$EMAIL2') AND reason='ACCOUNT_DELETED'")" "2"
check "first user addresses stay on the list" "$(psql_q "SELECT count(*) FROM \"DoNotContact\" WHERE email IN ('$ALICE','$BOB','$OPTOUT','$REPLIER','$EMAIL')")" "5"

# Clean up the test do-not-contact rows so local dev stays tidy.
psql_q "DELETE FROM \"DoNotContact\" WHERE email IN ('$ALICE','$BOB','$OPTOUT','$REPLIER','$EMAIL','$DNC_IMPORT','$OTHER_EMAIL','$EMAIL2')" >/dev/null

echo "----"
echo "PASS=$pass FAIL=$failn (deleted user: $EMAIL)"
[ "$failn" -eq 0 ]
