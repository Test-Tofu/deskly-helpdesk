#!/usr/bin/env bash
# Repeatable end-to-end check of the RUNNING app (brief feature 9, definition of
# done #22). It drives the live HTTP API with curl and prints one pass/fail line
# per check, then a list of what it does NOT check. Mapping of each section to
# the definition of done: docs/qa-checklist.md.
#
# Requires: bash, curl, node (no jq: JSON is read with `node -e`).
#
# Usage:
#   npm run dev:db && npm run --workspace backend prisma:migrate
#   npm run --workspace backend prisma:seed     # creates the admin login used below
#   npm run dev:backend                         # separate terminal
#   npm run verify:e2e
#
# Environment (all optional):
#   BASE_URL        API under test                       (default http://localhost:4000)
#   ADMIN_EMAIL     platform admin login                 (default: the seed admin)
#   ADMIN_PASSWORD  platform admin password              (default: the seed admin)
#   ALLOWED_ORIGIN  the one origin CORS must allow       (default http://localhost:5173)
#
# It creates real organizations and users (unique, timestamped emails, so reruns
# do not collide). Run it against a development or test database, never one you
# care about. Takes about two minutes: it paces itself under the login rate
# limit (10 per minute) and waits out one minute before the lockout check.
set -uo pipefail

BASE_URL="${BASE_URL:-http://localhost:4000}"
ADMIN_EMAIL="${ADMIN_EMAIL:-admin@deskly.dev}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-DesklyAdminDemo!2024}"
ALLOWED_ORIGIN="${ALLOWED_ORIGIN:-http://localhost:5173}"

PASS=0
FAIL=0
SKIP=0
BODY_FILE="$(mktemp)"
HDR_FILE="$(mktemp)"
trap 'rm -f "$BODY_FILE" "$HDR_FILE"' EXIT

PW="Correct-Horse-9-Battery"
NEWPW="A-New-Passw0rd-123"

# ---- helpers -----------------------------------------------------------------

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

# checkAny "desc" "200 503" ACTUAL  - passes when ACTUAL is any of the listed values
checkAny() {
  local desc="$1" allowed="$2" actual="$3" a
  for a in $allowed; do
    if [ "$a" = "$actual" ]; then
      echo "  [ok]   $desc ($actual)"
      PASS=$((PASS + 1))
      return
    fi
  done
  echo "  [FAIL] $desc (expected one of: $allowed, got $actual)"
  FAIL=$((FAIL + 1))
}

skip() {
  echo "  [skip] $1"
  SKIP=$((SKIP + 1))
}

section() { echo; echo "-- $1 --"; }

req() {
  # req METHOD PATH [JSON_BODY] [TOKEN] [EXTRA_HEADER]
  local method="$1" path="$2" body="${3:-}" token="${4:-}" extra="${5:-}"
  local args=(-s -o "$BODY_FILE" -w '%{http_code}' -X "$method" "$BASE_URL$path")
  # Content-Type only when there is a body (a JSON content-type with an empty
  # body is rejected by the server, and is exactly what the browser must avoid).
  if [ -n "$body" ]; then args+=(-H 'Content-Type: application/json' -d "$body"); fi
  if [ -n "$token" ]; then args+=(-H "Authorization: Bearer $token"); fi
  if [ -n "$extra" ]; then args+=(-H "$extra"); fi
  curl "${args[@]}"
}

# Self-pacing for rate-limited auth routes (login: 10 per minute per IP).
LOGIN_TS=()
paceLogin() {
  local now cutoff t
  local kept=()
  now=$(date +%s)
  cutoff=$((now - 61))
  for t in ${LOGIN_TS[@]+"${LOGIN_TS[@]}"}; do
    if [ "$t" -gt "$cutoff" ]; then kept+=("$t"); fi
  done
  LOGIN_TS=(${kept[@]+"${kept[@]}"})
  if [ "${#kept[@]}" -ge 9 ]; then
    local wait_s=$(( ${kept[0]} + 62 - now ))
    echo "  ... pacing: waiting ${wait_s}s to stay under the login rate limit"
    sleep "$wait_s"
  fi
  LOGIN_TS+=("$(date +%s)")
}
login() { paceLogin; req POST /auth/login "{\"email\":\"$1\",\"password\":\"$2\"}"; }

# jsonField '.a.b.0.c' - dot-path into the last response body
jsonField() {
  node -e '
    const fs = require("fs");
    let data; try { data = JSON.parse(fs.readFileSync(process.argv[2], "utf8")); } catch { process.exit(0); }
    let cur = data;
    for (const key of process.argv[1].replace(/^\./, "").split(".")) { if (cur == null) break; cur = cur[/^\d+$/.test(key) ? Number(key) : key]; }
    process.stdout.write(cur === undefined || cur === null ? "" : (typeof cur === "object" ? JSON.stringify(cur) : String(cur)));
  ' "$1" "$BODY_FILE"
}

jsonLength() {
  node -e '
    const fs = require("fs");
    let data; try { data = JSON.parse(fs.readFileSync(process.argv[2], "utf8")); } catch { process.stdout.write("0"); process.exit(0); }
    let cur = data;
    for (const key of process.argv[1].replace(/^\./, "").split(".")) { if (cur == null) break; cur = cur[key]; }
    process.stdout.write(Array.isArray(cur) ? String(cur.length) : "0");
  ' "$1" "$BODY_FILE"
}

# tokenFromLink  - the token=... value of a dev invite/reset link
tokenFromLink() { echo "$1" | sed -n 's/.*token=\([^&"]*\).*/\1/p'; }

# hdrReq <curl args>, then headerOf NAME - value of a response header (empty if absent)
hdrReq() { curl -s -D "$HDR_FILE" -o /dev/null "$@"; }
headerOf() { grep -i "^$1:" "$HDR_FILE" | head -1 | sed 's/^[^:]*:[[:space:]]*//' | tr -d '\r'; }

yesno() { if [ "$1" = "1" ]; then echo true; else echo false; fi; }

echo "== Deskly end-to-end verification against $BASE_URL =="
echo "   $(date -u +%Y-%m-%dT%H:%M:%SZ)"

HEALTH=$(req GET /health)
if [ "$HEALTH" != "200" ]; then
  echo "  [FAIL] the API is not reachable at $BASE_URL (/health returned $HEALTH). Start it first."
  exit 1
fi

RUN_ID=$(date +%s)
EMAIL_A="e2e-a-$RUN_ID@test.local"
EMAIL_B="e2e-b-$RUN_ID@test.local"

# ==============================================================================
section "1. Sign up, sessions, log out (DoD 1, 2, 10)"
CODE=$(req POST /auth/signup "{\"organizationName\":\"E2E Org A $RUN_ID\",\"email\":\"$EMAIL_A\",\"password\":\"$PW\"}")
check "signup creates org A with an owner" "201" "$CODE"
ORG_A_ID=$(jsonField ".organization.id"); ACCESS_A=$(jsonField ".accessToken"); REFRESH_A=$(jsonField ".refreshToken"); OWNER_A_ID=$(jsonField ".user.id")
check "  ...as OWNER" "OWNER" "$(jsonField ".user.role")"

CODE=$(req POST /auth/signup "{\"organizationName\":\"E2E Org B $RUN_ID\",\"email\":\"$EMAIL_B\",\"password\":\"$PW\"}")
check "signup creates org B" "201" "$CODE"
ORG_B_ID=$(jsonField ".organization.id"); ACCESS_B=$(jsonField ".accessToken"); OWNER_B_ID=$(jsonField ".user.id")
check "org A and org B are different organizations" "false" "$([ "$ORG_A_ID" = "$ORG_B_ID" ] && echo true || echo false)"

CODE=$(req POST /auth/signup "{\"organizationName\":\"E2E Org A2 $RUN_ID\",\"email\":\"$EMAIL_A\",\"password\":\"$PW\"}")
check "a SECOND signup with the same email creates a separate organization (DoD 10)" "201" "$CODE"
ORG_A2_ID=$(jsonField ".organization.id")
check "  ...with its own id, not org A's" "false" "$([ "$ORG_A2_ID" = "$ORG_A_ID" ] && echo true || echo false)"

CODE=$(req POST /auth/signup "{\"organizationName\":\"Weak $RUN_ID\",\"email\":\"weak-$RUN_ID@test.local\",\"password\":\"short\"}")
check "a weak password is refused at signup" "400" "$CODE"

CODE=$(req GET /me "" "$ACCESS_A")
check "GET /me with org A's token returns org A's user" "200" "$CODE"
check "  ...in org A" "$ORG_A_ID" "$(jsonField ".user.organizationId")"
CODE=$(req GET /me)
check "GET /me without a token is refused" "401" "$CODE"

CODE=$(req POST /auth/refresh "{\"refreshToken\":\"$REFRESH_A\"}")
check "a refresh token is exchanged for a new pair (silent refresh contract)" "200" "$CODE"
NEW_ACCESS_A=$(jsonField ".accessToken"); NEW_REFRESH_A=$(jsonField ".refreshToken")
CODE=$(req POST /auth/refresh "{\"refreshToken\":\"$REFRESH_A\"}")
check "the OLD refresh token is revoked after rotation" "401" "$CODE"
CODE=$(req GET /me "" "$NEW_ACCESS_A")
check "the new access token works" "200" "$CODE"
ACCESS_A="$NEW_ACCESS_A"
CODE=$(req POST /auth/logout "{\"refreshToken\":\"$NEW_REFRESH_A\"}")
check "logout revokes the session" "204" "$CODE"
CODE=$(req POST /auth/refresh "{\"refreshToken\":\"$NEW_REFRESH_A\"}")
check "a logged-out refresh token can no longer be used" "401" "$CODE"

section "2. Password reset and password change (DoD 2)"
CODE=$(req POST /auth/password-reset/request "{\"email\":\"$EMAIL_B\"}")
check "reset request accepted" "200" "$CODE"
RESET_TOKEN=$(jsonField ".accounts.0.resetToken")
check "  ...and (demo mode, no email provider) the account and its one-time token come back for on-screen use" "true" "$([ -n "$RESET_TOKEN" ] && echo true || echo false)"
CODE=$(req POST /auth/password-reset/request "{\"email\":\"nobody-$RUN_ID@test.local\"}")
check "an unknown email is told so (404, by design in demo mode, decisions #23)" "404" "$CODE"
CODE=$(req POST /auth/password-reset/confirm "{\"token\":\"$RESET_TOKEN\",\"newPassword\":\"$NEWPW\"}")
check "reset confirm accepted" "200" "$CODE"
CODE=$(req POST /auth/password-reset/confirm "{\"token\":\"$RESET_TOKEN\",\"newPassword\":\"Another-Passw0rd-1\"}")
check "a reset token cannot be used twice" "400" "$CODE"
CODE=$(login "$EMAIL_B" "$PW")
check "the OLD password is rejected" "401" "$CODE"
CODE=$(login "$EMAIL_B" "$NEWPW")
check "the NEW password works" "200" "$CODE"
ACCESS_B=$(jsonField ".accessToken")

CODE=$(req POST /auth/change-password "{\"currentPassword\":\"wrong-password-1\",\"newPassword\":\"$PW\"}" "$ACCESS_B")
check "Settings: change password with a WRONG current password is refused (400, not 401)" "400" "$CODE"
CODE=$(req POST /auth/change-password "{\"currentPassword\":\"$NEWPW\",\"newPassword\":\"$PW\"}" "$ACCESS_B")
check "Settings: change password with the right current password" "200" "$CODE"
CODE=$(login "$EMAIL_B" "$PW")
check "  ...the changed password logs in" "200" "$CODE"
ACCESS_B=$(jsonField ".accessToken")

# ==============================================================================
section "3. Tickets and tenant isolation (DoD 4, 10)"
CODE=$(req POST /tickets "{\"subject\":\"Org A private ticket $RUN_ID\",\"description\":\"My order never arrived and tracking has not moved.\"}" "$ACCESS_A")
check "org A creates a ticket" "201" "$CODE"
TICKET_A_ID=$(jsonField ".ticket.id")

CODE=$(req PATCH "/tickets/$TICKET_A_ID" "{\"status\":\"PENDING\",\"priority\":\"HIGH\"}" "$ACCESS_A")
check "org A changes its ticket's status and priority" "200" "$CODE"
check "  ...status is now PENDING" "PENDING" "$(jsonField ".ticket.status")"

CODE=$(req POST "/tickets/$TICKET_A_ID/comments" "{\"body\":\"Looking into it.\"}" "$ACCESS_A")
check "org A adds a comment" "201" "$CODE"
CODE=$(req GET "/tickets/$TICKET_A_ID" "" "$ACCESS_A")
check "org A reads the ticket back with its comment" "1" "$(jsonLength ".ticket.comments")"

CODE=$(req GET "/tickets/$TICKET_A_ID" "" "$ACCESS_B")
check "org B guessing org A's ticket id is refused (404)" "404" "$CODE"
CODE=$(req PATCH "/tickets/$TICKET_A_ID" "{\"status\":\"CLOSED\"}" "$ACCESS_B")
check "org B cannot change org A's ticket (404)" "404" "$CODE"
CODE=$(req POST "/tickets/$TICKET_A_ID/comments" "{\"body\":\"sneaky\"}" "$ACCESS_B")
check "org B cannot comment on org A's ticket (404)" "404" "$CODE"
CODE=$(req GET /tickets "" "$ACCESS_B")
check "org B's ticket list never includes org A's ticket" "0" "$(jsonLength ".tickets")"
CODE=$(req GET "/tickets?search=private&from=2000-01-01&to=2100-01-01" "" "$ACCESS_A")
check "org A's list supports search and a date window" "1" "$(jsonLength ".tickets")"

# ==============================================================================
section "4. Invites, roles and seats (DoD 3, 11)"
CODE=$(req POST /invites "{\"email\":\"agent1-$RUN_ID@a.test\",\"role\":\"OWNER\"}" "$ACCESS_A")
check "org A's owner invites a teammate (a role in the body is ignored)" "201" "$CODE"
check "  ...the invite is an AGENT, never OWNER" "AGENT" "$(jsonField ".invite.role")"
INVITE1=$(tokenFromLink "$(jsonField ".devInviteLink")")
CODE=$(req GET "/invites/by-token/$INVITE1")
check "the invite link resolves without being signed in (the token is the credential)" "200" "$CODE"
CODE=$(req POST /invites/accept "{\"token\":\"$INVITE1\",\"password\":\"Agent-Password-9-Xx\"}")
check "the teammate accepts and is signed in" "201" "$CODE"
AGENT1_ID=$(jsonField ".user.id"); AGENT1_ACCESS=$(jsonField ".accessToken")
check "  ...in org A" "$ORG_A_ID" "$(jsonField ".organization.id")"
CODE=$(req POST /invites/accept "{\"token\":\"$INVITE1\",\"password\":\"Agent-Password-9-Xx\"}")
check "an invite cannot be used twice" "404" "$CODE"

CODE=$(req POST /tickets "{\"subject\":\"Created by the teammate $RUN_ID\"}" "$AGENT1_ACCESS")
check "the teammate (agent) can create a ticket" "201" "$CODE"
AGENT_TICKET_ID=$(jsonField ".ticket.id")
CODE=$(req PATCH "/tickets/$AGENT_TICKET_ID" "{\"status\":\"RESOLVED\"}" "$AGENT1_ACCESS")
check "  ...and change its status" "200" "$CODE"

CODE=$(req POST /invites "{\"email\":\"x-$RUN_ID@a.test\"}" "$AGENT1_ACCESS")
check "an AGENT is refused when inviting (DoD 11)" "403" "$CODE"
CODE=$(req GET /invites "" "$AGENT1_ACCESS")
check "an AGENT cannot list invites" "403" "$CODE"
CODE=$(req POST /billing/checkout-session "" "$AGENT1_ACCESS")
check "an AGENT is refused starting billing checkout (DoD 11)" "403" "$CODE"
CODE=$(req POST /billing/downgrade "" "$AGENT1_ACCESS")
check "an AGENT is refused downgrading (DoD 11)" "403" "$CODE"

CODE=$(req GET /invites "" "$ACCESS_B")
check "org B never sees org A's invites" "0" "$(jsonLength ".invites")"

# Seat rule: a seat is an ACTIVE USER. A pending invite does not hold one.
CODE=$(req POST /invites "{\"email\":\"agent2-$RUN_ID@a.test\"}" "$ACCESS_A")
check "org A (2 users, free plan = 3 seats) invites a 2nd teammate" "201" "$CODE"
INVITE2=$(tokenFromLink "$(jsonField ".devInviteLink")")
CODE=$(req POST /invites "{\"email\":\"agent3-$RUN_ID@a.test\"}" "$ACCESS_A")
check "a PENDING invite does not use a seat: a 3rd invite is still allowed" "201" "$CODE"
INVITE3=$(tokenFromLink "$(jsonField ".devInviteLink")")
CODE=$(req POST /invites/accept "{\"token\":\"$INVITE2\",\"password\":\"Agent-Password-9-Xx\"}")
check "the 2nd teammate accepts: org A now has 3 active users (the free limit)" "201" "$CODE"
AGENT2_ID=$(jsonField ".user.id"); AGENT2_ACCESS=$(jsonField ".accessToken")
CODE=$(req POST /invites/accept "{\"token\":\"$INVITE3\",\"password\":\"Agent-Password-9-Xx\"}")
check "the 3rd invite cannot be accepted: the seat limit is enforced when a seat is taken" "403" "$CODE"
CODE=$(req POST /invites "{\"email\":\"agent4-$RUN_ID@a.test\"}" "$ACCESS_A")
check "with 3 active users, a new invite is refused with the seat-limit message (DoD 7)" "403" "$CODE"

# ==============================================================================
section "5. AI drafts (DoD 5, 6, 7)"
CODE=$(req POST "/tickets/$TICKET_A_ID/draft" "" "$ACCESS_A")
AI_CODE="$CODE"
checkAny "org A asks for an AI draft (200 with a configured key; 503 'not available' without one; 502 on a provider hiccup)" "200 503 502" "$CODE"
if [ "$CODE" = "502" ]; then
  sleep 3
  CODE=$(req POST "/tickets/$TICKET_A_ID/draft" "" "$ACCESS_A")
  AI_CODE="$CODE"
  checkAny "  ...retried once after a provider hiccup" "200 503 502" "$CODE"
fi
if [ "$AI_CODE" = "200" ]; then
  check "  ...the draft has text" "true" "$([ -n "$(jsonField ".draft")" ] && echo true || echo false)"
  check "  ...and reports usage 1 of 50" "1/50" "$(jsonField ".used")/$(jsonField ".limit")"
  req GET /billing/plan "" "$ACCESS_A" > /dev/null
  check "  ...and the owner's plan page shows 1 draft used (DoD 6)" "1" "$(jsonField ".aiDraftsUsedThisMonth")"
else
  skip "AI draft body/usage checks: the AI service answered $AI_CODE here (set GEMINI_API_KEY to exercise them)"
fi
CODE=$(req POST "/tickets/$TICKET_A_ID/draft" "" "$ACCESS_B")
check "org B asking for a draft on org A's ticket is refused (404): nothing of A reaches a prompt" "404" "$CODE"
CODE=$(req POST "/tickets/$TICKET_A_ID/draft")
check "a draft request without a token is refused" "401" "$CODE"

# ==============================================================================
section "6. Billing (DoD 8, 9, partly)"
CODE=$(req GET /billing/plan "" "$ACCESS_A")
check "the owner sees the plan" "200" "$CODE"
check "  ...FREE" "FREE" "$(jsonField ".plan")"
check "  ...3 seats" "3" "$(jsonField ".seatLimit")"
check "  ...50 AI drafts a month" "50" "$(jsonField ".aiDraftLimit")"
check "  ...3 seats in use" "3" "$(jsonField ".seatsUsed")"
CODE=$(req POST /billing/checkout-session "" "$ACCESS_A")
checkAny "checkout-session answers correctly whether or not Stripe is configured (200 with keys, 503 without)" "200 503" "$CODE"
if [ "$CODE" = "200" ]; then
  check "  ...and returns a Stripe-hosted checkout URL" "true" "$(echo "$(jsonField ".url")" | grep -q '^https://checkout.stripe.com' && echo true || echo false)"
fi
CODE=$(req POST /billing/downgrade "" "$ACCESS_A")
check "downgrading a plan that is already FREE is refused cleanly" "409" "$CODE"
CODE=$(req POST /billing/webhook '{"type":"checkout.session.completed"}' "" "stripe-signature: t=1,v1=deadbeef")
checkAny "a webhook with a bad signature is rejected (400 with keys, 503 without)" "400 503" "$CODE"

# ==============================================================================
section "7. Settings: contact Deskly"
CODE=$(req POST /support/messages "{\"subject\":\"Need more seats $RUN_ID\",\"body\":\"Can we get ten seats on the free plan please?\",\"fromEmail\":\"spoof@evil.test\"}" "$ACCESS_A")
check "an organization sends a message to Deskly" "201" "$CODE"
SUPPORT_ID=$(jsonField ".message.id")
CODE=$(req GET /support/messages "" "$ACCESS_B")
check "org B never sees org A's messages" "0" "$(jsonLength ".messages")"

# ==============================================================================
section "8. Security checks (feature 7)"
hdrReq "$BASE_URL/health"
check "header X-Content-Type-Options: nosniff" "nosniff" "$(headerOf x-content-type-options)"
check "header Content-Security-Policy denies everything by default" "true" "$(headerOf content-security-policy | grep -q "default-src 'none'" && echo true || echo false)"
check "header Strict-Transport-Security is set" "true" "$([ -n "$(headerOf strict-transport-security)" ] && echo true || echo false)"
check "the framework is not advertised (no X-Powered-By)" "" "$(headerOf x-powered-by)"
hdrReq -H "Origin: $ALLOWED_ORIGIN" "$BASE_URL/health"
check "CORS allows the configured frontend origin" "$ALLOWED_ORIGIN" "$(headerOf access-control-allow-origin)"
hdrReq -H "Origin: https://evil.example" "$BASE_URL/health"
check "CORS does NOT allow any other origin" "" "$(headerOf access-control-allow-origin)"
CODE=$(req GET "/tickets/not-a-uuid" "" "$ACCESS_A")
check "a malformed id in the URL is refused (404), never reaching the database" "404" "$CODE"
CODE=$(req POST /tickets '{"subject":""}' "$ACCESS_A")
check "an empty ticket subject is rejected (400)" "400" "$CODE"
CODE=$(req POST /tickets '{"subject":"ok","priority":"SUPER"}' "$ACCESS_A")
check "an unknown enum value is rejected (400)" "400" "$CODE"
CODE=$(req POST /auth/login '{"email":"a@a.test","password":"x","organizationSlug":42}')
check "login validates its whole body (400 for a non-string organizationSlug)" "400" "$CODE"
CODE=$(req GET /definitely/not/a/route)
check "an unknown route is a plain JSON 404" "404" "$CODE"
check "  ...with no stack or internals in the body" '{"error":"Not found"}' "$(cat "$BODY_FILE")"
CODE=$(login "nobody-$RUN_ID@test.local" "Whatever-12345")
UNKNOWN_BODY=$(cat "$BODY_FILE")
CODE=$(login "$EMAIL_B" "Whatever-12345")
check "login: an unknown email and a wrong password get the identical response" "$UNKNOWN_BODY" "$(cat "$BODY_FILE")"
UNAUTH_FAIL=0
for route in /tickets /me /invites /billing/plan /support/messages /admin/organizations /admin/users /admin/errors /admin/settings/ai; do
  CODE=$(req GET "$route")
  if [ "$CODE" != "401" ]; then echo "  [FAIL] $route answered $CODE without a token (expected 401)"; UNAUTH_FAIL=1; fi
done
check "every tenant and admin route tried answers 401 without a token" "0" "$UNAUTH_FAIL"
CODE=$(req GET /admin/organizations "" "$ACCESS_A")
check "a tenant token is refused on admin routes (separate auth systems)" "401" "$CODE"
CODE=$(req POST /admin/auth/login "{\"email\":\"$EMAIL_A\",\"password\":\"$PW\"}")
check "a tenant user's credentials are refused on the admin login" "401" "$CODE"

# ==============================================================================
CODE=$(req POST /admin/auth/login "{\"email\":\"$ADMIN_EMAIL\",\"password\":\"$ADMIN_PASSWORD\"}")
ADMIN_TOKEN=$(jsonField ".accessToken")
if [ "$CODE" = "200" ] && [ -n "$ADMIN_TOKEN" ]; then
  section "9. Platform admin panel (DoD 12-18)"
  CODE=$(req GET /tickets "" "$ADMIN_TOKEN")
  check "the admin token is refused on tenant routes" "401" "$CODE"

  CODE=$(req GET /admin/organizations "" "$ADMIN_TOKEN")
  check "admin lists every organization (plan, seats, usage, billing state)" "200" "$CODE"
  CODE=$(req GET "/admin/organizations/$ORG_A_ID" "" "$ADMIN_TOKEN")
  check "admin opens org A" "200" "$CODE"
  check "  ...sees its 3 users" "3" "$(jsonLength ".organization.users")"
  check "  ...and recent activity" "true" "$([ "$(jsonLength ".recentActivity")" -gt 0 ] && echo true || echo false)"
  check "  ...with its billing state" "ACTIVE" "$(jsonField ".organization.subscriptionStatus")"
  if [ "$AI_CODE" = "200" ]; then
    check "  ...and the estimated AI cost of its draft is recorded (brief feature 4: usage and cost)" "true" "$([ "$(jsonField ".organization.aiCostThisMonthMicroUsd")" -gt 0 ] && echo true || echo false)"
  else
    skip "AI cost recording (needs a working AI key)"
  fi

  # Limits take effect (DoD 15)
  CODE=$(req PATCH "/admin/organizations/$ORG_A_ID/limits" '{"seatLimit":10}' "$ADMIN_TOKEN")
  check "admin raises org A's seat limit to 10" "200" "$CODE"
  CODE=$(req POST /invites "{\"email\":\"agent4-$RUN_ID@a.test\"}" "$ACCESS_A")
  check "  ...and org A can invite again: the change took effect" "201" "$CODE"
  INVITE4_ID=$(jsonField ".invite.id"); INVITE4=$(tokenFromLink "$(jsonField ".devInviteLink")")
  if [ "$AI_CODE" = "200" ]; then
    req PATCH "/admin/organizations/$ORG_A_ID/limits" '{"aiDraftLimit":1}' "$ADMIN_TOKEN" > /dev/null
    CODE=$(req POST "/tickets/$TICKET_A_ID/draft" "" "$ACCESS_A")
    check "AI draft limit: with 1 allowed and 1 used, the next draft is stopped (DoD 7)" "403" "$CODE"
    check "  ...with a clear message" "true" "$(jsonField ".error" | grep -q 'all 1 AI drafts' && echo true || echo false)"
    req PATCH "/admin/organizations/$ORG_A_ID/limits" '{"aiDraftLimit":50}' "$ADMIN_TOKEN" > /dev/null
  else
    skip "AI draft limit enforcement (needs a working AI key)"
  fi

  # Plans (DoD 8, 9 as far as the admin side goes)
  CODE=$(req PATCH "/admin/organizations/$ORG_B_ID/plan" '{"plan":"PRO"}' "$ADMIN_TOKEN")
  check "admin sets org B to PRO" "200" "$CODE"
  req GET /billing/plan "" "$ACCESS_B" > /dev/null
  check "  ...org B now has the Pro limits: 25 seats" "25" "$(jsonField ".seatLimit")"
  check "  ...and 1000 AI drafts" "1000" "$(jsonField ".aiDraftLimit")"
  CODE=$(req PATCH "/admin/organizations/$ORG_B_ID/plan" '{"plan":"FREE"}' "$ADMIN_TOKEN")
  check "admin sets org B back to FREE; the limits come back" "200" "$CODE"
  req GET /billing/plan "" "$ACCESS_B" > /dev/null
  check "  ...3 seats again" "3" "$(jsonField ".seatLimit")"

  # Organization suspension (DoD 16)
  CODE=$(req PATCH "/admin/organizations/$ORG_B_ID/suspension" '{"suspended":true}' "$ADMIN_TOKEN")
  check "admin suspends org B" "200" "$CODE"
  CODE=$(req GET /tickets "" "$ACCESS_B")
  check "  ...its users are refused on their very next request" "403" "$CODE"
  CODE=$(login "$EMAIL_B" "$PW")
  check "  ...and cannot log in" "403" "$CODE"
  CODE=$(req PATCH "/admin/organizations/$ORG_B_ID/suspension" '{"suspended":false}' "$ADMIN_TOKEN")
  check "admin re-enables org B" "200" "$CODE"
  CODE=$(req GET /tickets "" "$ACCESS_B")
  check "  ...and its users are back" "200" "$CODE"

  # User suspension and deletion
  CODE=$(req PATCH "/admin/organizations/$ORG_A_ID/users/$AGENT1_ID/suspension" '{"suspended":true}' "$ADMIN_TOKEN")
  check "admin suspends one user (agent 1)" "200" "$CODE"
  CODE=$(req GET /tickets "" "$AGENT1_ACCESS")
  check "  ...their existing session is refused at once" "403" "$CODE"
  CODE=$(login "agent1-$RUN_ID@a.test" "Agent-Password-9-Xx")
  check "  ...and they cannot log in even with the right password" "403" "$CODE"
  CODE=$(req GET /tickets "" "$AGENT2_ACCESS")
  check "  ...while other users of the same organization are unaffected" "200" "$CODE"
  CODE=$(req PATCH "/admin/organizations/$ORG_A_ID/users/$AGENT1_ID/suspension" '{"suspended":false}' "$ADMIN_TOKEN")
  check "admin resumes agent 1" "200" "$CODE"
  CODE=$(login "agent1-$RUN_ID@a.test" "Agent-Password-9-Xx")
  check "  ...and they can log in again" "200" "$CODE"

  CODE=$(req DELETE "/admin/organizations/$ORG_A_ID/users/$AGENT2_ID" "" "$ADMIN_TOKEN")
  check "admin permanently deletes agent 2" "204" "$CODE"
  CODE=$(req GET /tickets "" "$AGENT2_ACCESS")
  check "  ...their token stops working immediately" "401" "$CODE"
  CODE=$(req GET "/tickets/$AGENT_TICKET_ID" "" "$ACCESS_A")
  check "  ...and tickets written by others in the organization stay readable" "200" "$CODE"
  CODE=$(req DELETE "/admin/organizations/$ORG_B_ID/users/$OWNER_B_ID" "" "$ADMIN_TOKEN")
  check "admin cannot delete an organization's only owner" "409" "$CODE"
  CODE=$(req DELETE "/admin/organizations/$ORG_A_ID/users/$OWNER_B_ID" "" "$ADMIN_TOKEN")
  check "admin cannot delete a user through the wrong organization's URL (404)" "404" "$CODE"

  # Cancel a pending invite
  CODE=$(req DELETE "/admin/organizations/$ORG_A_ID/invites/$INVITE4_ID" "" "$ADMIN_TOKEN")
  check "admin cancels a pending invite" "204" "$CODE"
  CODE=$(req POST /invites/accept "{\"token\":\"$INVITE4\",\"password\":\"Agent-Password-9-Xx\"}")
  check "  ...and its link no longer works" "404" "$CODE"

  # Admin creating users (the seat bug) and roles
  CODE=$(req POST "/admin/organizations/$ORG_A_ID/invites" "{\"email\":\"viaadmin-$RUN_ID@a.test\",\"role\":\"AGENT\"}" "$ADMIN_TOKEN")
  check "admin creates a user while the organization has pending invites: allowed" "201" "$CODE"
  CODE=$(req POST "/admin/organizations/$ORG_A_ID/invites" "{\"email\":\"newowner-$RUN_ID@a.test\",\"role\":\"OWNER\"}" "$ADMIN_TOKEN")
  check "admin can create an OWNER (a tenant owner cannot)" "201" "$CODE"
  NEW_OWNER_TOKEN=$(tokenFromLink "$(jsonField ".devInviteLink")")
  CODE=$(req POST /invites/accept "{\"token\":\"$NEW_OWNER_TOKEN\",\"password\":\"Agent-Password-9-Xx\"}")
  check "  ...who joins as OWNER" "OWNER" "$(jsonField ".user.role")"
  NEW_OWNER_ID=$(jsonField ".user.id")
  CODE=$(req PATCH "/admin/organizations/$ORG_A_ID/users/$NEW_OWNER_ID/role" '{"role":"AGENT"}' "$ADMIN_TOKEN")
  check "admin changes a role" "200" "$CODE"
  CODE=$(req PATCH "/admin/organizations/$ORG_A_ID/users/$OWNER_A_ID/role" '{"role":"AGENT"}' "$ADMIN_TOKEN")
  check "admin cannot demote an organization's sole remaining owner" "409" "$CODE"

  # AI settings (DoD 17)
  CODE=$(req GET /admin/settings/ai "" "$ADMIN_TOKEN")
  check "admin reads the AI settings" "200" "$CODE"
  ORIG_ENABLED=$(jsonField ".settings.aiEnabled")
  check "  ...with the list prices used for cost estimates" "true" "$([ "$(jsonField ".settings.aiInputPriceMicroUsdPerMTok")" -gt 0 ] && [ "$(jsonField ".settings.aiOutputPriceMicroUsdPerMTok")" -gt 0 ] && echo true || echo false)"
  if [ "$AI_CODE" = "200" ]; then
    check "  ...and this month's platform-wide usage and cost" "true" "$([ "$(jsonField ".usageThisMonth.drafts")" -ge 1 ] && [ "$(jsonField ".usageThisMonth.costMicroUsd")" -gt 0 ] && echo true || echo false)"
  fi
  CODE=$(req PATCH /admin/settings/ai '{"aiEnabled":false}' "$ADMIN_TOKEN")
  check "admin turns AI drafts off" "200" "$CODE"
  CODE=$(req POST "/tickets/$TICKET_A_ID/draft" "" "$ACCESS_A")
  check "  ...and drafts are refused (503) for every organization" "503" "$CODE"
  CODE=$(req PATCH /admin/settings/ai "{\"aiEnabled\":$ORIG_ENABLED}" "$ADMIN_TOKEN")
  check "admin restores the AI setting" "200" "$CODE"

  # Model dropdown: an admin picks a listed model, organizations see it, an unlisted one is refused
  CODE=$(req GET /admin/settings/ai "" "$ADMIN_TOKEN")
  ORIG_MODEL=$(jsonField ".settings.aiModel")
  ALT_MODEL=$(jsonField ".options.models.gemini.1")
  check "the AI settings list the models an admin can choose" "true" "$([ -n "$ALT_MODEL" ] && [ "$ALT_MODEL" != "$ORIG_MODEL" ] && echo true || echo false)"
  CODE=$(req PATCH /admin/settings/ai '{"aiModel":"not-a-real-model"}' "$ADMIN_TOKEN")
  check "a model that is not in the list is refused (400)" "400" "$CODE"
  CODE=$(req PATCH /admin/settings/ai "{\"aiModel\":\"$ALT_MODEL\"}" "$ADMIN_TOKEN")
  check "admin switches the AI model" "200" "$CODE"
  CODE=$(req GET /billing/plan "" "$ACCESS_A")
  check "  ...and the organization sees the new model on its plan" "$ALT_MODEL" "$(jsonField ".aiModel")"
  CODE=$(req PATCH /admin/settings/ai "{\"aiModel\":\"$ORIG_MODEL\"}" "$ADMIN_TOKEN")
  check "admin restores the original model" "200" "$CODE"

  # Errors/alerts (DoD 18) and users
  CODE=$(req GET "/admin/errors?level=info&limit=20" "" "$ADMIN_TOKEN")
  check "admin reads recent log entries" "200" "$CODE"
  check "  ...and there are entries (the actions above were logged)" "true" "$([ "$(jsonLength ".errors")" -gt 0 ] && echo true || echo false)"
  CODE=$(req GET "/admin/errors?level=bogus" "" "$ADMIN_TOKEN")
  check "a bad log level is rejected (400)" "400" "$CODE"
  CODE=$(req GET "/admin/users?q=e2e-a-$RUN_ID" "" "$ADMIN_TOKEN")
  check "admin searches users across organizations" "200" "$CODE"
  check "  ...and finds the users" "true" "$([ "$(jsonLength ".users")" -gt 0 ] && echo true || echo false)"
  check "  ...and the response includes no password hash" "false" "$(grep -qE 'passwordHash|argon2' "$BODY_FILE" && echo true || echo false)"

  # Error alerting (feature 11). The 5xx -> Sentry wiring is proven by integration
  # tests with the SDK mocked; this proves the admin's "Send test alert" path
  # and, when a DSN is configured on the server, real delivery to Sentry.
  CODE=$(req POST /admin/diagnostics/sentry-test "" "$ADMIN_TOKEN")
  check "admin's Send test alert answers" "200" "$CODE"
  SENTRY_ENABLED=$(jsonField ".enabled")
  checkAny "  ...and says whether Sentry is configured on this server" "true false" "$SENTRY_ENABLED"
  if [ "$SENTRY_ENABLED" = "true" ]; then
    check "  ...and Sentry accepted the test event (delivery confirmed)" "true" "$(jsonField ".delivered")"
  else
    skip "Sentry delivery: no SENTRY_DSN on this server (set it in backend/.env to exercise a real send)"
  fi

  CODE=$(req GET /admin/support-messages "" "$ADMIN_TOKEN")
  check "admin reads the contact-Deskly messages" "200" "$CODE"
  CODE=$(req PATCH "/admin/support-messages/$SUPPORT_ID" '{"resolved":true}' "$ADMIN_TOKEN")
  check "admin resolves a message" "200" "$CODE"
else
  section "9. Platform admin panel: SKIPPED"
  skip "no working admin login at $ADMIN_EMAIL on this server (run the seed, or set ADMIN_EMAIL / ADMIN_PASSWORD)"
fi

# ==============================================================================
section "10. Brute-force protection (feature 1)"
echo "  ... waiting 62s so the login rate limit window is clean for this check"
sleep 62
LOCK_EMAIL="e2e-lock-$RUN_ID@test.local"
req POST /auth/signup "{\"organizationName\":\"E2E Lock $RUN_ID\",\"email\":\"$LOCK_EMAIL\",\"password\":\"$PW\"}" > /dev/null
LOGIN_TS=()
BAD_LOGIN_FAIL=0
for i in 1 2 3 4 5; do
  CODE=$(login "$LOCK_EMAIL" "wrong-password-$i")
  if [ "$CODE" != "401" ]; then echo "  [FAIL] bad login $i answered $CODE (expected 401)"; BAD_LOGIN_FAIL=1; fi
done
check "5 wrong passwords in a row each answer 401" "0" "$BAD_LOGIN_FAIL"
CODE=$(login "$LOCK_EMAIL" "$PW")
check "the account is now locked: even the CORRECT password is refused (429)" "429" "$CODE"
check "  ...with a retry-after hint" "true" "$([ "$(jsonField ".retryAfterSeconds")" -gt 0 ] && echo true || echo false)"

# ==============================================================================
echo
echo "== $PASS passed, $FAIL failed, $SKIP skipped =="
cat <<'NOTCHECKED'

NOT checked by this script (see docs/qa-checklist.md for how each is covered or why not):
  - Browser UI: pages, dialogs, layout. Covered only by component tests (Testing Library); no real-browser run.
  - A real Stripe upgrade: paying through hosted Checkout with a test card, then the webhook upgrading the plan.
    Needs a browser and `stripe listen`; this script proves checkout creation, role gating and bad-signature rejection.
  - A downgrade of a Stripe-backed subscription (same reason).
  - The quality of an AI draft (only that one is produced, counted, limited, and isolated per organization).
  - Real email delivery (none is wired up: invite links are shown on screen, as the brief allows;
    password reset is the no-email demo flow, docs/decisions.md #23, which lets anyone who knows an email reset it).
  - A real 5xx reaching Sentry. The wiring (a 500 is reported once, a 4xx never is, secrets scrubbed) is proven by integration
    tests with the SDK mocked. This script sends a real test event only when the server has a SENTRY_DSN.
  - That an alert email arrives. That depends on your Sentry alert rule, which lives in Sentry, not here.
  - The live URL, the CI pipeline run, and the deploy: not set up yet.
  - Load, and token refresh after 15 minutes of real time (covered by unit tests with mocked time).
NOTCHECKED
[ "$FAIL" -eq 0 ]
