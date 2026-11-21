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
# Matches prisma/seed.ts's defaults — override if your target environment
# seeded a different platform admin. The admin-authority section below is
# SKIPPED (not failed) if these credentials don't work, so this script
# still runs clean against an environment with no seeded admin at all.
ADMIN_EMAIL="${ADMIN_EMAIL:-admin@deskly.dev}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-DesklyAdminDemo!2024}"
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

echo; echo "-- Invites: seat limit, role escalation, and isolation --"
CODE=$(req POST /invites "{\"email\":\"invitee-$RUN_ID@a.test\",\"role\":\"AGENT\"}" "$ACCESS_A")
check "org A's owner can invite a teammate" "201" "$CODE"
INVITE_LINK=$(jsonField ".devInviteLink")
INVITE_TOKEN=$(echo "$INVITE_LINK" | sed -n 's/.*token=\(.*\)/\1/p')

CODE=$(req GET /invites "" "$ACCESS_B")
check "org B's pending invites never include org A's invite" "0" "$(jsonLength ".invites")"

CODE=$(req GET "/invites/by-token/$INVITE_TOKEN")
check "an unauthenticated lookup of org A's invite token succeeds (the token itself is the credential)" "200" "$CODE"

CODE=$(req POST /invites/accept "{\"token\":\"$INVITE_TOKEN\",\"password\":\"Another-Strong-Password-9\"}")
check "accepting the invite creates an account and logs it in" "201" "$CODE"
check "  ...in org A, not org B" "$ORG_A_ID" "$(jsonField ".organization.id")"

CODE=$(req POST /invites/accept "{\"token\":\"$INVITE_TOKEN\",\"password\":\"Yet-Another-Password-9\"}")
check "the same invite token cannot be used twice" "404" "$CODE"

CODE=$(req POST /invites "{\"email\":\"newadmin-$RUN_ID@a.test\",\"role\":\"ADMIN\"}" "$ACCESS_A")
check "org A's OWNER can invite someone as ADMIN" "201" "$CODE"
ADMIN_TOKEN_VAL=$(echo "$(jsonField ".devInviteLink")" | sed -n 's/.*token=\(.*\)/\1/p')
CODE=$(req POST /invites/accept "{\"token\":\"$ADMIN_TOKEN_VAL\",\"password\":\"Yet-Another-Password-9\"}")
check "that invite is accepted as an ADMIN" "201" "$CODE"
NEW_ADMIN_ACCESS=$(jsonField ".accessToken")

CODE=$(req POST /invites "{\"email\":\"escalate-$RUN_ID@a.test\",\"role\":\"ADMIN\"}" "$NEW_ADMIN_ACCESS")
check "an ADMIN (not the OWNER) is refused when trying to invite someone as ADMIN" "403" "$CODE"

echo; echo "-- Billing: plan visibility and role gating --"
CODE=$(req GET /billing/plan "" "$ACCESS_A")
check "org A's owner can see its own plan" "200" "$CODE"
check "  ...defaulting to FREE" "FREE" "$(jsonField ".plan")"
check "  ...with the free-plan seat limit" "3" "$(jsonField ".seatLimit")"

CODE=$(req GET /billing/plan "" "$NEW_ADMIN_ACCESS")
check "an ADMIN can also see the plan (informational, not owner-only)" "200" "$CODE"

# Org B, not org A: org A is already at its 3-seat limit from the invites
# section above (owner + 2 accepted invites), so inviting yet another
# teammate into it here would itself be refused (403) before ever reaching
# the checkout-session call this is actually testing. Org B has only its
# owner so far — plenty of room.
CODE=$(req POST /invites "{\"email\":\"billingagent-$RUN_ID@b.test\",\"role\":\"AGENT\"}" "$ACCESS_B")
check "org B can invite the agent used for the next check" "201" "$CODE"
BILLING_AGENT_TOKEN=$(echo "$(jsonField ".devInviteLink")" | sed -n 's/.*token=\(.*\)/\1/p')
CODE=$(req POST /invites/accept "{\"token\":\"$BILLING_AGENT_TOKEN\",\"password\":\"Some-Agent-Password-9\"}")
check "  ...and the agent accepts it" "201" "$CODE"
AGENT_ACCESS=$(jsonField ".accessToken")
CODE=$(req POST /billing/checkout-session "" "$AGENT_ACCESS")
check "an AGENT is refused starting checkout (definition-of-done #11)" "403" "$CODE"

# Stripe test-mode keys are per-developer, not committed, so this server
# may or may not have them configured. Either a real Checkout Session (200,
# with real keys) or a clean 503 ("not configured", env.ts/docs/decisions.md
# §10) is correct; anything else (a 500, a crash) is not.
CODE=$(req POST /billing/checkout-session "" "$ACCESS_A")
if [ "$CODE" = "200" ] || [ "$CODE" = "503" ]; then
  echo "  [ok]   checkout-session responds correctly whether or not Stripe is configured ($CODE)"
  PASS=$((PASS + 1))
else
  echo "  [FAIL] checkout-session returned an unexpected status ($CODE)"
  FAIL=$((FAIL + 1))
fi

echo; echo "-- Admin login separation --"
CODE=$(req POST /admin/auth/login "{\"email\":\"e2e-a-$RUN_ID@test.local\",\"password\":\"A-New-Passw0rd-123\"}")
check "a tenant user's credentials are rejected on the admin login route" "401" "$CODE"

CODE=$(req GET /admin/organizations)
check "admin panel rejects an unauthenticated request" "401" "$CODE"

CODE=$(req GET /admin/organizations "" "$ACCESS_A")
check "admin panel rejects a tenant access token" "401" "$CODE"

CODE=$(req POST /admin/auth/login "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASSWORD\"}")
ADMIN_TOKEN=$(jsonField ".accessToken")
if [ "$CODE" = "200" ] && [ -n "$ADMIN_TOKEN" ]; then
  echo; echo "-- Platform admin as the platform's highest authority (decision #11) --"

  # Org B, not org A: org A is already at its 3-seat limit from the
  # invites section above. Org B has one free seat (owner + the billing
  # agent invited earlier = 2 of 3).
  req GET /me "" "$ACCESS_B" > /dev/null
  OWNER_B_USER_ID=$(jsonField ".user.id")

  CODE=$(req POST "/admin/organizations/$ORG_B_ID/invites" "{\"email\":\"newowner-$RUN_ID@b.test\",\"role\":\"OWNER\"}" "$ADMIN_TOKEN")
  check "admin creates a user as OWNER directly inside org B (bypassing the ADMIN-cannot-invite-ADMIN rule, which only binds tenant callers)" "201" "$CODE"
  NEW_OWNER_TOKEN=$(echo "$(jsonField ".devInviteLink")" | sed -n 's/.*token=\(.*\)/\1/p')
  CODE=$(req POST /invites/accept "{\"token\":\"$NEW_OWNER_TOKEN\",\"password\":\"Yet-More-Password-9\"}")
  check "that invite accepts through the same flow a tenant-sent one uses" "201" "$CODE"
  NEW_OWNER_ID=$(jsonField ".user.id")

  CODE=$(req PATCH "/admin/organizations/$ORG_A_ID/users/$NEW_OWNER_ID/role" "{\"role\":\"AGENT\"}" "$ADMIN_TOKEN")
  check "admin cannot change a user's role while scoping the URL to the WRONG org (404, not a cross-org leak)" "404" "$CODE"

  CODE=$(req PATCH "/admin/organizations/$ORG_B_ID/users/$NEW_OWNER_ID/role" "{\"role\":\"AGENT\"}" "$ADMIN_TOKEN")
  check "admin demotes the new owner back to AGENT (org B's original owner still holds OWNER, so this is allowed)" "200" "$CODE"

  CODE=$(req PATCH "/admin/organizations/$ORG_B_ID/users/$NEW_OWNER_ID/role" "{\"role\":\"OWNER\"}" "$ADMIN_TOKEN")
  check "  ...and promotes them back to OWNER" "200" "$CODE"

  # Two owners now exist in org B (the original signup owner + NEW_OWNER_ID).
  # Demoting the new one is fine — the original owner remains. (The actual
  # concurrent-demotion race this guard protects against — caught in
  # review, fixed with withOrgLock() — needs direct DB-state assertions to
  # verify properly and is covered there, not here: see
  # backend/test/integration/adminPanel.test.ts's "never leaves an org
  # with zero owners under concurrent demotions" regression test.)
  CODE=$(req PATCH "/admin/organizations/$ORG_B_ID/users/$NEW_OWNER_ID/role" "{\"role\":\"AGENT\"}" "$ADMIN_TOKEN")
  check "demoting one of two owners succeeds (the other one remains)" "200" "$CODE"

  CODE=$(req PATCH "/admin/organizations/$ORG_B_ID/users/$OWNER_B_USER_ID/role" "{\"role\":\"AGENT\"}" "$ADMIN_TOKEN")
  check "demoting the now-SOLE remaining owner is refused" "409" "$CODE"
else
  echo; echo "-- Platform admin as the platform's highest authority: SKIPPED (no working admin login at $ADMIN_EMAIL on this server) --"
fi

echo
echo "== $PASS passed, $FAIL failed =="
[ "$FAIL" -eq 0 ]
