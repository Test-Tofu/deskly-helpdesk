#!/usr/bin/env bash
# Automated half of docs/qa-checklist.md. Run against a live backend
# (default http://localhost:4000, override with BASE_URL) with a FRESH
# database — it creates real accounts and will fail confusingly against
# leftover data from a previous run. Requires: curl, node (no jq — JSON
# fields are pulled with `node -e`, since node is already a hard
# dependency of this project and jq frequently isn't installed).
#
# Usage:
#   npm run dev:db && npm run --workspace backend prisma:migrate
#   npm run dev:backend &          # separate terminal, or background it
#   npm run verify:e2e
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:4000}"
PASS=0
FAIL=0
BODY_FILE="$(mktemp)"
trap 'rm -f "$BODY_FILE"' EXIT

check() {
  local desc="$1" expected="$2" actual="$3"
  if [ "$expected" = "$actual" ]; then
    echo "  [ok]   $desc"
    PASS=$((PASS + 1))
  else
    echo "  [FAIL] $desc (expected $expected, got $actual)"
    FAIL=$((FAIL + 1))
  fi
}

req() {
  # req METHOD PATH JSON_BODY [TOKEN]
  local method="$1" path="$2" body_arg="${3:-}" token="${4:-}"
  local args=(-s -o "$BODY_FILE" -w '%{http_code}' -X "$method" "$BASE_URL$path" -H 'Content-Type: application/json')
  [ -n "$body_arg" ] && args+=(-d "$body_arg")
  [ -n "$token" ] && args+=(-H "Authorization: Bearer $token")
  curl "${args[@]}"
}

# jsonField '.organization.id'  — dot-path into the last response body.
jsonField() {
  node -e '
    const fs = require("fs");
    const path = process.argv[1];
    let data;
    try { data = JSON.parse(fs.readFileSync(process.argv[2], "utf8")); } catch { process.stdout.write(""); process.exit(0); }
    let cur = data;
    for (const key of path.replace(/^\./, "").split(".")) {
      if (cur == null) break;
      cur = cur[/^\d+$/.test(key) ? Number(key) : key];
    }
    process.stdout.write(cur === undefined || cur === null ? "" : String(cur));
  ' "$1" "$BODY_FILE"
}

jsonLength() {
  node -e '
    const fs = require("fs");
    const path = process.argv[1];
    let data;
    try { data = JSON.parse(fs.readFileSync(process.argv[2], "utf8")); } catch { process.stdout.write("0"); process.exit(0); }
    let cur = data;
    for (const key of path.replace(/^\./, "").split(".")) {
      if (cur == null) break;
      cur = cur[key];
    }
    process.stdout.write(Array.isArray(cur) ? String(cur.length) : "0");
  ' "$1" "$BODY_FILE"
}

echo "== Deskly end-to-end verification against $BASE_URL =="

RUN_ID=$(date +%s)

echo; echo "-- Signup / login / isolation --"
CODE=$(req POST /auth/signup "{\"organizationName\":\"E2E Org A $RUN_ID\",\"email\":\"e2e-a-$RUN_ID@test.local\",\"password\":\"Correct-Horse-9-Battery\"}")
check "signup creates org A" "201" "$CODE"
ORG_A_ID=$(jsonField ".organization.id")
ACCESS_A=$(jsonField ".accessToken")

CODE=$(req POST /auth/signup "{\"organizationName\":\"E2E Org B $RUN_ID\",\"email\":\"e2e-b-$RUN_ID@test.local\",\"password\":\"Correct-Horse-9-Battery\"}")
check "signup creates org B" "201" "$CODE"
ORG_B_ID=$(jsonField ".organization.id")
ACCESS_B=$(jsonField ".accessToken")

check "org A and org B have different ids" "false" "$([ "$ORG_A_ID" = "$ORG_B_ID" ] && echo true || echo false)"

CODE=$(req GET /me "" "$ACCESS_A")
check "GET /me with org A's token returns org A's own user" "200" "$CODE"
check "  ...and the right organizationId" "$ORG_A_ID" "$(jsonField ".user.organizationId")"

echo; echo "-- Password reset round trip --"
CODE=$(req POST /auth/password-reset/request "{\"email\":\"e2e-a-$RUN_ID@test.local\"}")
check "reset request accepted" "200" "$CODE"
RESET_LINK=$(jsonField ".devResetLinks.0")
TOKEN=$(echo "$RESET_LINK" | sed -n 's/.*token=\(.*\)/\1/p')
CODE=$(req POST /auth/password-reset/confirm "{\"token\":\"$TOKEN\",\"newPassword\":\"A-New-Passw0rd-123\"}")
check "reset confirm accepted" "200" "$CODE"
CODE=$(req POST /auth/login "{\"email\":\"e2e-a-$RUN_ID@test.local\",\"password\":\"Correct-Horse-9-Battery\"}")
check "OLD password now rejected" "401" "$CODE"
CODE=$(req POST /auth/login "{\"email\":\"e2e-a-$RUN_ID@test.local\",\"password\":\"A-New-Passw0rd-123\"}")
check "NEW password works" "200" "$CODE"

echo; echo "-- Ticket isolation (the requirement this feature was built around) --"
CODE=$(req POST /tickets "{\"subject\":\"Org A private ticket $RUN_ID\"}" "$ACCESS_A")
check "org A can create a ticket" "201" "$CODE"
TICKET_A_ID=$(jsonField ".ticket.id")

CODE=$(req GET "/tickets/$TICKET_A_ID" "" "$ACCESS_B")
check "org B gets 404 (not 403, not someone else's data) fetching org A's ticket by id" "404" "$CODE"

CODE=$(req POST "/tickets/$TICKET_A_ID/comments" "{\"body\":\"sneaky\"}" "$ACCESS_B")
check "org B gets 404 trying to comment on org A's ticket" "404" "$CODE"

CODE=$(req GET /tickets "" "$ACCESS_B")
check "org B's own ticket list never includes org A's ticket" "0" "$(jsonLength ".tickets")"
[ "$CODE" = "200" ] || echo "  [FAIL] org B's ticket list request itself failed ($CODE)"

CODE=$(req GET "/tickets/$TICKET_A_ID" "" "$ACCESS_A")
check "org A's own token DOES see its own ticket (proving the 404 above is isolation, not a bug)" "200" "$CODE"

echo; echo "-- Admin login separation --"
CODE=$(req POST /admin/auth/login "{\"email\":\"e2e-a-$RUN_ID@test.local\",\"password\":\"A-New-Passw0rd-123\"}")
check "a tenant user's credentials are rejected on the admin login route" "401" "$CODE"

CODE=$(req GET /admin/organizations)
check "admin panel rejects an unauthenticated request" "401" "$CODE"

CODE=$(req GET /admin/organizations "" "$ACCESS_A")
check "admin panel rejects a tenant access token" "401" "$CODE"

echo
echo "== $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
