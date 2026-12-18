#!/usr/bin/env bash
# Scan tracked files and full git history for leaked secrets and private files.
# Usage: bash scripts/check-secrets.sh
# Exit code 0 = clean, 1 = finding.
set -u

SELF=':!scripts/check-secrets.sh'
TEST_EXCLUDES=(':!**/*.test.js' ':!**/*.test.mjs' ':!**/test/**' ':!**/tests/**' ':!**/__tests__/**')

# High-confidence key formats. Scanned in every file.
KEYS="(sk-[A-Za-z0-9]{16,}|re_[A-Za-z0-9]{16,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|xox[baprs]-|-----BEGIN ([A-Z]+ )?PRIVATE KEY-----)"

# Generic "secret = value" pattern. Skipped in test files (fake fixtures).
ASSIGN="(api[_-]?key|secret|password|passwd|token)[[:space:]]*[:=][[:space:]]*[\"'][^\"']{8,}"

# Known benign false positive: a form field error message, not a secret.
BENIGN='password:[[:space:]]*["'\'']Password is incorrect\.["'\'']'

# Print flagged assignment lines in the tree (empty arg) or in one commit, minus the
# benign allow list. Returns 1 when any remain.
scan_assign() {
  local rev="${1:-}" out
  if [ -n "$rev" ]; then
    out=$(git grep -nEI "$ASSIGN" "$rev" -- . "$SELF" "${TEST_EXCLUDES[@]}" 2>/dev/null | grep -vEI "$BENIGN" || true)
  else
    out=$(git grep -nEI "$ASSIGN" -- . "$SELF" "${TEST_EXCLUDES[@]}" 2>/dev/null | grep -vEI "$BENIGN" || true)
  fi
  if [ -n "$out" ]; then
    printf '%s\n' "$out"
    return 1
  fi
  return 0
}

SENSITIVE_NAMES='(^|/)(\.env(\..*)?|\.npmrc|\.pem|\.key|\.p12|\.pfx|id_rsa|id_ed25519|credentials?\.(json|ya?ml)|service-account.*\.json)$'
ALLOWED_NAMES='(^|/)\.env\.example$'
fail=0

echo "1) Scanning tracked files for secret patterns..."
if git grep -nEI "$KEYS" -- . "$SELF"; then
  echo "   FAIL: key pattern found in tracked files."
  fail=1
fi
if ! scan_assign; then
  echo "   FAIL: secret-like assignment found in tracked files."
  fail=1
fi
if [ "$fail" -eq 0 ]; then
  echo "   OK: no secret patterns in tracked files."
fi

echo "2) Scanning full git history for secret patterns..."
hist_fail=0
for c in $(git rev-list --all); do
  if git grep -nEI "$KEYS" "$c" -- . "$SELF" 2>/dev/null; then
    hist_fail=1
  fi
  if ! scan_assign "$c"; then
    hist_fail=1
  fi
done
if [ "$hist_fail" -eq 0 ]; then
  echo "   OK: no secret patterns in git history."
else
  echo "   FAIL: secret pattern found in git history."
  fail=1
fi

echo "3) Checking tracked files for sensitive names..."
if git ls-files | grep -EI "$SENSITIVE_NAMES" | grep -vEI "$ALLOWED_NAMES"; then
  echo "   FAIL: sensitive file is tracked."
  fail=1
else
  echo "   OK: no sensitive file names tracked."
fi

echo "4) Checking that .env and .freebuff are ignored..."
for p in .env .env.local .freebuff/project-id; do
  if git check-ignore -q "$p"; then
    echo "   OK: $p is ignored."
  else
    echo "   FAIL: $p is NOT ignored."
    fail=1
  fi
done

if [ "$fail" -eq 0 ]; then
  echo "RESULT: CLEAN"
else
  echo "RESULT: FINDINGS PRESENT - fix before push"
fi
exit "$fail"
