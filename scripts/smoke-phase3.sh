#!/usr/bin/env bash
# Phase 3 smoke test: sender profile, resume upload, campaigns, import cleaner.
# Usage: bash scripts/smoke-phase3.sh   (dev server must run on http://127.0.0.1:3000)
# Uses the local dev database only. Creates test users and data.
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

STAMP="$(date +%s)"
EMAIL="p3a${STAMP}@example.com"
EMAIL2="p3b${STAMP}@example.com"
PASSWORD="goodpass${STAMP}"

# Setup: two users, csrf tokens.
curl -s -o /dev/null -c "$JAR" "$BASE/"
CSRF="$(cookie_val "$JAR" coldfire_csrf)"
curl -s -o /dev/null -c "$JAR2" "$BASE/"
CSRF2="$(cookie_val "$JAR2" coldfire_csrf)"

SIGNUP1="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "{\"name\":\"P3 User\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup")"
check "user A signup" "$(json_str "$SIGNUP1" '"ok":true')" "1"
curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -c "$JAR2" -d "{\"name\":\"P3 Other\",\"email\":\"$EMAIL2\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup"
USER_A_ID="$(docker compose exec -T postgres psql -U coldfire -d coldfire -tAc "SELECT id FROM \"User\" WHERE email='$EMAIL'")"

# 1. Profile API auth, CSRF and validation.
check "profile needs auth" "$(status_of "$BASE/api/profile")" "401"
check "profile PUT needs CSRF" "$(status_of -X PUT -H 'Content-Type: application/json' -b "$JAR" -d '{}' "$BASE/api/profile")" "403"

PROFILE_JSON='{"fullName":"Asha Rao","roleTitle":"Frontend Developer","company":"Freelance","introText":"I build fast web apps and care about clean UI.","postalAddress":"12 MG Road, Pune 411001","optOutLine":"Reply STOP to opt out."}'
BAD_PROFILE="$(curl -s -X PUT -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"fullName":"","introText":"hi","postalAddress":"x"}' "$BASE/api/profile")"
check "bad profile returns fields" "$(json_str "$BAD_PROFILE" '"fields":')" "1"
check "bad profile names introText" "$(json_str "$BAD_PROFILE" '"introText"')" "1"

PUT_PROFILE="$(curl -s -X PUT -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "$PROFILE_JSON" "$BASE/api/profile")"
check "save profile ok" "$(json_str "$PUT_PROFILE" '"ok":true')" "1"
GET_PROFILE="$(curl -s -b "$JAR" "$BASE/api/profile")"
check "get profile returns saved name" "$(json_str "$GET_PROFILE" '"fullName":"Asha Rao"')" "1"
check "profile hides storage key" "$(json_str "$GET_PROFILE" 'resumeStorageKey')" "0"
check "profile rejects unknown field" "$(status_of -X PUT -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"fullName":"Asha","introText":"A long enough intro.","postalAddress":"12 MG Road","isAdmin":true}' "$BASE/api/profile")" "400"

# 2. Resume upload: PDF only, magic bytes, size cap, private download.
printf 'not a pdf at all' > "$TMP/fake.pdf"
printf 'hello' > "$TMP/notes.txt"
printf '%%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%%%EOF\n' > "$TMP/resume.pdf"
python -c "open(r'$TMPW/big.pdf','wb').write(b'%PDF-1.4\n' + b'0'*(2*1024*1024+10))" 2>/dev/null || true

check "resume needs auth" "$(status_of "$BASE/api/profile/resume")" "401"
check "resume upload needs CSRF" "$(status_of -X POST -F "resume=@$TMPW/resume.pdf;type=application/pdf" -b "$JAR" "$BASE/api/profile/resume")" "403"
BAD_TYPE="$(curl -s -X POST -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -F "resume=@$TMPW/notes.txt;type=text/plain" "$BASE/api/profile/resume")"
check "non-pdf type rejected" "$(json_str "$BAD_TYPE" '"VALIDATION_FAILED"')" "1"
FAKE_PDF="$(curl -s -X POST -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -F "resume=@$TMPW/fake.pdf;type=application/pdf" "$BASE/api/profile/resume")"
check "fake pdf magic bytes rejected" "$(json_str "$FAKE_PDF" 'not a PDF')" "1"
check "oversize resume rejected" "$(status_of -X POST -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -F "resume=@$TMPW/big.pdf;type=application/pdf" "$BASE/api/profile/resume")" "413"

GOOD_PDF="$(curl -s -X POST -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -F "resume=@$TMPW/resume.pdf;type=application/pdf" "$BASE/api/profile/resume")"
check "valid pdf upload ok" "$(json_str "$GOOD_PDF" '"fileName":"resume.pdf"')" "1"
check "resume download status" "$(status_of -b "$JAR" "$BASE/api/profile/resume")" "200"
check "resume download type" "$(curl -s -D - -o "$TMPW/dl.pdf" -b "$JAR" "$BASE/api/profile/resume" | grep -ic '^content-type: application/pdf')" "1"
check "resume download has magic bytes" "$(head -c 5 "$TMP/dl.pdf")" "%PDF-"
check "resume download needs auth" "$(status_of "$BASE/api/profile/resume")" "401"
check "other user cannot read resume" "$(curl -s -o /dev/null -w '%{http_code}' -b "$JAR2" "$BASE/api/profile/resume")" "404"
check "profile shows resume" "$(json_str "$(curl -s -b "$JAR" "$BASE/api/profile")" '"fileName":"resume.pdf"')" "1"

# 3. Campaign create, list, ownership.
check "campaign POST needs CSRF" "$(status_of -X POST -H 'Content-Type: application/json' -b "$JAR" -d '{"name":"X"}' "$BASE/api/campaigns")" "403"
check "campaign bad limit rejected" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"name":"Bad","dailyLimit":999}' "$BASE/api/campaigns")" "400"
check "campaign bad gap rejected" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d '{"name":"Bad","gapMinSeconds":300,"gapMaxSeconds":120}' "$BASE/api/campaigns")" "400"

CREATE="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "{\"name\":\"Hiring $STAMP\"}" "$BASE/api/campaigns")"
check "campaign create ok" "$(json_str "$CREATE" '"ok":true')" "1"
check "campaign default daily limit 25" "$(json_str "$CREATE" '"dailyLimit":25')" "1"
CID="$(printf '%s' "$CREATE" | sed -E 's/.*"id":"([^"]+)".*/\1/')"

LIST="$(curl -s -b "$JAR" "$BASE/api/campaigns?limit=10")"
check "campaign list has new campaign" "$(json_str "$LIST" "\"id\":\"$CID\"")" "1"
check "campaign list pagination cap" "$(json_str "$LIST" '"nextCursor":')" "1"
check "campaign list rejects bad limit" "$(status_of -b "$JAR" "$BASE/api/campaigns?limit=999")" "400"
check "campaign detail ok" "$(json_str "$(curl -s -b "$JAR" "$BASE/api/campaigns/$CID")" '"name":"Hiring')" "1"
check "other user cannot see campaign" "$(status_of -b "$JAR2" "$BASE/api/campaigns/$CID")" "404"
check "bad campaign id is not found" "$(status_of -b "$JAR" "$BASE/api/campaigns/not-a-uuid")" "404"
check "campaign detail needs auth" "$(status_of "$BASE/api/campaigns/$CID")" "401"

# 4. Import cleaner with every remove reason.
docker compose exec -T postgres psql -U coldfire -d coldfire -q -c "INSERT INTO \"SuppressionEntry\" (id, \"userId\", email, reason) VALUES (gen_random_uuid(), '$USER_A_ID', 'blocked@delta.com', 'MANUAL') ON CONFLICT DO NOTHING" >/dev/null 2>&1

cat > "$TMP/import.json" <<JSON
{"text":"alice@acme.com, Alice, Acme\nnot-an-email\nalice@acme.com\ninfo@delta.com\nblocked@delta.com\nBob <bob@beta.io>\ncarol@gamma.org | Carol | Gamma\nbad@@x.com\n"}
JSON
check "import needs CSRF" "$(status_of -X POST -H 'Content-Type: application/json' -b "$JAR" -d @"$TMP/import.json" "$BASE/api/campaigns/$CID/import")" "403"
check "other user cannot import" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF2" -H "Origin: $ORIGIN" -b "$JAR2" -d @"$TMP/import.json" "$BASE/api/campaigns/$CID/import")" "404"

REPORT="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d @"$TMP/import.json" "$BASE/api/campaigns/$CID/import")"
check "import returns ok" "$(json_str "$REPORT" '"ok":true')" "1"
check "import total 8" "$(json_str "$REPORT" '"total":8')" "1"
check "import accepted 3" "$(json_str "$REPORT" '"accepted":3')" "1"
check "import invalid 2" "$(json_str "$REPORT" '"INVALID":2')" "1"
check "import duplicate 1" "$(json_str "$REPORT" '"DUPLICATE":1')" "1"
check "import suppressed 1" "$(json_str "$REPORT" '"SUPPRESSED":1')" "1"
check "import role address 1" "$(json_str "$REPORT" '"ROLE_ADDRESS":1')" "1"
check "import returns bad rows" "$(json_str "$REPORT" '"badRows":')" "1"

CONTACTS="$(curl -s -b "$JAR" "$BASE/api/campaigns/$CID/contacts?limit=2")"
check "contacts first page has 2" "$(printf '%s' "$CONTACTS" | grep -o '"email":' | wc -l | tr -d ' ')" "2"
check "contacts page has nextCursor" "$(json_str "$CONTACTS" '"nextCursor":"')" "1"
NEXT="$(printf '%s' "$CONTACTS" | sed -E 's/.*"nextCursor":"([^"]+)".*/\1/')"
CONTACTS2="$(curl -s -b "$JAR" "$BASE/api/campaigns/$CID/contacts?limit=2&cursor=$NEXT")"
check "contacts second page has 1" "$(printf '%s' "$CONTACTS2" | grep -o '"email":' | wc -l | tr -d ' ')" "1"
check "contacts second page no next" "$(json_str "$CONTACTS2" '"nextCursor":null')" "1"

# Re-import: existing contacts become duplicates.
REIMPORT="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d @"$TMP/import.json" "$BASE/api/campaigns/$CID/import")"
check "re-import accepts 0" "$(json_str "$REIMPORT" '"accepted":0')" "1"
check "re-import duplicate count 4" "$(json_str "$REIMPORT" '"DUPLICATE":4')" "1"

# Over-limit paste is rejected before any insert.
seq 1 5001 | awk '{print "user"$1"@example.com"}' > "$TMP/many.txt"
python - "$TMP/many.txt" "$TMP/many.json" <<'PY'
import json, sys
text = open(sys.argv[1]).read()
json.dump({"text": text}, open(sys.argv[2], "w"))
PY
check "over 5000 rows rejected" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d @"$TMP/many.json" "$BASE/api/campaigns/$CID/import")" "400"

# 5. Pages (one viewport screens exist and need a session).
for p in /profile /campaigns /campaigns/new "/campaigns/$CID"; do
  check "page $p with session" "$(status_of -b "$JAR" "$BASE$p")" "200"
  check "page $p without session redirects" "$(curl -s -o /dev/null -w '%{http_code}' "$BASE$p")" "303"
done

# 6. Audit rows written.
AUDIT_COUNT="$(docker compose exec -T postgres psql -U coldfire -d coldfire -tAc "SELECT count(*) FROM \"AuditLog\" WHERE \"userId\"='$USER_A_ID' AND action IN ('PROFILE_SAVED','RESUME_UPLOADED','CAMPAIGN_CREATED','CAMPAIGN_IMPORT')")"
check "audit rows written" "$([ "${AUDIT_COUNT:-0}" -ge 4 ] && echo yes || echo no)" "yes"

echo "----"
echo "PASS=$pass FAIL=$failn (user: $EMAIL, campaign: $CID)"
[ "$failn" -eq 0 ]
