#!/usr/bin/env bash
# Auth and security smoke test against a running local dev server.
# Usage: bash scripts/smoke-auth.sh   (dev server must run on http://127.0.0.1:3000)
# Creates test users in the local dev database only.
set -u

BASE="${APP_URL:-http://127.0.0.1:3000}"
ORIGIN="$BASE"
JAR="$(mktemp)"
JAR2="$(mktemp)"
trap 'rm -f "$JAR" "$JAR2"' EXIT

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

STAMP="$(date +%s)"
EMAIL="smoke${STAMP}@example.com"
EMAIL2="smoke2${STAMP}@example.com"
PASSWORD="goodpass${STAMP}"

# 1. Page GET sets CSRF cookie and security headers.
HOME_HEADERS="$(curl -s -D - -o /dev/null -c "$JAR" "$BASE/")"
CSRF="$(cookie_val "$JAR" coldfire_csrf)"
check "GET / status" "$(printf '%s' "$HOME_HEADERS" | head -1 | awk '{print $2}')" "200"
check "GET / gives CSRF cookie" "$([ -n "$CSRF" ] && echo yes || echo no)" "yes"
check "CSP header has nonce" "$(printf '%s' "$HOME_HEADERS" | grep -i '^content-security-policy:' | grep -c "nonce-")" "1"
check "X-Content-Type-Options" "$(printf '%s' "$HOME_HEADERS" | grep -ic '^x-content-type-options: nosniff')" "1"
check "X-Frame-Options" "$(printf '%s' "$HOME_HEADERS" | grep -ic '^x-frame-options: DENY')" "1"
check "Referrer-Policy" "$(printf '%s' "$HOME_HEADERS" | grep -ic '^referrer-policy: strict-origin-when-cross-origin')" "1"
check "Permissions-Policy" "$(printf '%s' "$HOME_HEADERS" | grep -ic '^permissions-policy:')" "1"

# 2. CSRF checks: missing header and wrong origin are blocked.
check "signup without CSRF header" "$(status_of -X POST -H 'Content-Type: application/json' -b "$JAR" -d "{\"name\":\"Smoke\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup")" "403"
check "signup with wrong origin" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H 'Origin: https://evil.example' -b "$JAR" -d "{\"name\":\"Smoke\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup")" "403"

# 3. Validation errors use the fixed error format.
BAD_BODY="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -b "$JAR" -d '{"name":"A","email":"bad","password":"short"}' "$BASE/api/auth/signup")"
check "bad signup returns VALIDATION_FAILED" "$(printf '%s' "$BAD_BODY" | grep -c '"code":"VALIDATION_FAILED"')" "1"
check "bad signup returns field errors" "$(printf '%s' "$BAD_BODY" | grep -c '"fields":')" "1"
check "signup rejects extra role field" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "{\"name\":\"Smoke\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\",\"role\":\"ADMIN\"}" "$BASE/api/auth/signup")" "400"
check "signup rejects wrong content type" "$(status_of -X POST -H 'Content-Type: text/plain' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "email=$EMAIL" "$BASE/api/auth/signup")" "400"

# 4. Valid signup creates a session.
SIGNUP_BODY="$(curl -s -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "{\"name\":\"Smoke Test\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup")"
check "signup returns ok" "$(printf '%s' "$SIGNUP_BODY" | grep -c '"ok":true')" "1"
check "signup hides password hash" "$(printf '%s' "$SIGNUP_BODY" | grep -ci 'password')" "0"
SESSION_AFTER_SIGNUP="$(cookie_val "$JAR" coldfire_session)"
check "signup sets session cookie" "$([ -n "$SESSION_AFTER_SIGNUP" ] && echo yes || echo no)" "yes"

# 5. Auth endpoints.
ME_BODY="$(curl -s -b "$JAR" "$BASE/api/auth/me")"
check "me returns the user" "$(printf '%s' "$ME_BODY" | grep -c "\"email\":\"$EMAIL\"")" "1"
check "me without cookie" "$(status_of "$BASE/api/auth/me")" "401"
check "me with garbage cookie" "$(status_of -H 'Cookie: coldfire_session=not-a-real-token-1234567890' "$BASE/api/auth/me")" "401"

# 6. Duplicate signup is a conflict.
check "duplicate signup" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "{\"name\":\"Smoke\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signup")" "409"

# 7. Protected page redirects when there is no session cookie.
DASH_HEADERS="$(curl -s -D - -o /dev/null "$BASE/dashboard")"
check "dashboard without cookie redirects" "$(printf '%s' "$DASH_HEADERS" | head -1 | awk '{print $2}')" "303"
check "redirect goes to /signin" "$(printf '%s' "$DASH_HEADERS" | grep -i '^location:' | grep -c '/signin')" "1"

# 8. Wrong password, then sign in and session rotation.
check "signin wrong password" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "{\"email\":\"$EMAIL\",\"password\":\"wrongpass1\"}" "$BASE/api/auth/signin")" "401"
check "signin ok" "$(status_of -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "{\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/signin")" "200"
SESSION_AFTER_SIGNIN="$(cookie_val "$JAR" coldfire_session)"
check "signin rotates session cookie" "$([ -n "$SESSION_AFTER_SIGNIN" ] && [ "$SESSION_AFTER_SIGNIN" != "$SESSION_AFTER_SIGNUP" ] && echo yes || echo no)" "yes"
check "old session token is revoked" "$(status_of -H "Cookie: coldfire_session=$SESSION_AFTER_SIGNUP" "$BASE/api/auth/me")" "401"
check "new session works" "$(status_of -b "$JAR" "$BASE/api/auth/me")" "200"

# 9. CORS allow list.
check "API blocks unknown origin" "$(status_of -H 'Origin: https://evil.example' "$BASE/api/health")" "403"
CORS_HEADERS="$(curl -s -D - -o /dev/null -H "Origin: $ORIGIN" "$BASE/api/health")"
check "API allows APP_URL origin" "$(printf '%s' "$CORS_HEADERS" | head -1 | awk '{print $2}')" "200"
check "API sets allow-origin header" "$(printf '%s' "$CORS_HEADERS" | grep -ic "^access-control-allow-origin: $ORIGIN")" "1"
check "API CSP is locked" "$(printf '%s' "$CORS_HEADERS" | grep -ic "content-security-policy: default-src 'none'")" "1"
check "API is not cached" "$(printf '%s' "$CORS_HEADERS" | grep -ic '^cache-control: no-store')" "1"

# 10. Sign out needs CSRF and revokes the session.
check "signout without CSRF blocked" "$(status_of -X POST -b "$JAR" "$BASE/api/auth/signout")" "403"
check "signout ok" "$(status_of -X POST -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" "$BASE/api/auth/signout")" "200"
check "me after signout" "$(status_of -b "$JAR" "$BASE/api/auth/me")" "401"

# 11. Rate limit: 5 wrong attempts per email in 15 minutes, 6th is blocked.
for i in 1 2 3 4 5; do
  curl -s -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -c "$JAR" -d "{\"email\":\"$EMAIL2\",\"password\":\"wrongpass1\"}" "$BASE/api/auth/signin"
done
LIMIT_HEADERS="$(curl -s -D - -o /dev/null -X POST -H 'Content-Type: application/json' -H "X-CSRF-Token: $CSRF" -H "Origin: $ORIGIN" -b "$JAR" -d "{\"email\":\"$EMAIL2\",\"password\":\"wrongpass1\"}" "$BASE/api/auth/signin")"
check "6th signin attempt is rate limited" "$(printf '%s' "$LIMIT_HEADERS" | head -1 | awk '{print $2}')" "429"
check "rate limit sends Retry-After" "$(printf '%s' "$LIMIT_HEADERS" | grep -ic '^retry-after:')" "1"

echo "----"
echo "PASS=$pass FAIL=$failn (user: $EMAIL)"
[ "$failn" -eq 0 ]
