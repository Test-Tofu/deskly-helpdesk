#!/usr/bin/env bash
# Smoke check of the DEPLOYED app (frontend on Vercel + API on the droplet).
# Unlike scripts/verify-e2e.sh (which needs the platform admin password and
# makes dozens of organizations), this needs no credentials and, with the flow
# on, creates exactly TWO clearly labelled test organizations ("ZZ live check
# <timestamp>") that you can delete from the admin panel afterwards.
#
#   SITE=https://deskly-helpdesk.vercel.app \
#   API=https://deskly-helpdesk.157-245-133-105.sslip.io \
#   npm run verify:live
#
#   SMOKE_FLOW=0 ...   only the read-only checks (nothing is created)
#
# Needs: bash, curl, node. Exits non-zero if any check fails.
set -u

SITE="${SITE:?set SITE, e.g. https://deskly-helpdesk.vercel.app}"
API="${API:?set API, e.g. https://deskly-helpdesk.157-245-133-105.sslip.io}"
SITE="${SITE%/}"; API="${API%/}"
FLOW="${SMOKE_FLOW:-1}"
API_HOST="${API#https://}"

PASS=0; FAIL=0
ok()  { PASS=$((PASS + 1)); echo "[ok]   $1"; }
bad() { FAIL=$((FAIL + 1)); echo "[FAIL] $1"; }
check() { if [ "$1" = "1" ]; then ok "$2"; else bad "$2"; fi; }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
json() { node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log(eval("j"+process.argv[1])??"")}catch{console.log("")}})' "$1"; }
has() { grep -qi -- "$1" && echo 1 || echo 0; }

echo "== frontend ($SITE)"
check "$([ "$(code "$SITE/")" = 200 ] && echo 1 || echo 0)" "GET / is 200"
check "$([ "$(code "$SITE/tickets/abc")" = 200 ] && echo 1 || echo 0)" "SPA rewrite: a deep link loads the app (not a 404)"
JS="$(curl -s "$SITE/" | grep -o '/assets/[^"]*\.js' | head -1)"
BUNDLE="$(curl -s "$SITE$JS")"
check "$(printf '%s' "$BUNDLE" | has "$API_HOST")" "the built bundle points at the real API ($API_HOST)"
check "$(printf '%s' "$BUNDLE" | grep -q 'localhost:4000' && echo 0 || echo 1)" "no localhost API URL baked into the bundle"
check "$(curl -sI "$SITE/" | has 'x-frame-options: DENY')" "security headers are served"

echo "== api ($API)"
check "$([ "$(code "$API/health")" = 200 ] && echo 1 || echo 0)" "GET /health is 200 over https"
check "$([ "$(code -L "http://$API_HOST/health")" = 200 ] && echo 1 || echo 0)" "http redirects to https"
PREFLIGHT=(-sI -X OPTIONS "$API/auth/login" -H 'Access-Control-Request-Method: POST' -H 'Access-Control-Request-Headers: content-type')
check "$(curl "${PREFLIGHT[@]}" -H "Origin: $SITE" | has "access-control-allow-origin: $SITE")" "CORS allows the frontend origin"
check "$(curl "${PREFLIGHT[@]}" -H 'Origin: https://evil.example' | grep -qi 'access-control-allow-origin' && echo 0 || echo 1)" "CORS refuses any other origin"
check "$([ "$(code "$API/tickets" -H 'authorization: Bearer garbage')" = 401 ] && echo 1 || echo 0)" "a bad token is refused (401)"

if [ "$FLOW" = "1" ]; then
  echo "== flow (creates two labelled test organizations)"
  TS="$(date +%s)"; PW="Live-check-pass-$TS"
  signup() { curl -s -X POST "$API/auth/signup" -H "Origin: $SITE" -H 'content-type: application/json' \
    -d "{\"organizationName\":\"ZZ live check $1\",\"email\":\"livecheck+$1@example.com\",\"password\":\"$PW\"}"; }
  T1="$(signup "$TS" | json .accessToken)"
  check "$([ -n "$T1" ] && echo 1 || echo 0)" "sign up creates an organization and signs in"
  if [ -n "$T1" ]; then
    TID="$(curl -s -X POST "$API/tickets" -H "authorization: Bearer $T1" -H 'content-type: application/json' \
      -d '{"subject":"Live check: printer is on fire","description":"Customer reports smoke from the printer."}' | json '.ticket?.id ?? j.id')"
    check "$([ -n "$TID" ] && echo 1 || echo 0)" "a ticket can be created"
    check "$([ "$(code "$API/tickets/$TID" -H "authorization: Bearer $T1")" = 200 ] && echo 1 || echo 0)" "the owner can read their own ticket"
    T2="$(signup "$((TS + 1))" | json .accessToken)"
    check "$([ "$(code "$API/tickets/$TID" -H "authorization: Bearer $T2")" = 404 ] && echo 1 || echo 0)" "another organization gets 404 for that ticket id (tenant isolation)"
    DRAFT="$(curl -s -w ' HTTP%{http_code}' -X POST "$API/tickets/$TID/draft" -H "authorization: Bearer $T1")"
    check "$(printf '%s' "$DRAFT" | has 'HTTP200')" "an AI draft is produced by the real model (uses 1 draft of that test org's quota)"
  fi
  echo "created: 'ZZ live check $TS' and 'ZZ live check $((TS + 1))' (delete them in the admin panel)"
else
  echo "== flow skipped (SMOKE_FLOW=0)"
fi

echo
echo "== $PASS passed, $FAIL failed =="
echo "NOT checked here: a real Stripe payment and webhook, the Sentry alert email, anything visual in a browser."
[ "$FAIL" -eq 0 ]
