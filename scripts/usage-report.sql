-- Who used Deskly, and how much AI it used, over the last 14 days.
-- READ-ONLY (selects only). Run on the droplet, from the repo folder:
--
--   docker exec -i deskly-postgres-prod psql -U deskly -d deskly < scripts/usage-report.sql
--
-- Change '14 days' to look further back. The output contains real people's
-- emails: do not paste it into a chat, an issue or the repo.
--
-- Organizations named "ZZ live check ..." are the smoke test (npm run
-- verify:live), not visitors. The seeded demo organizations (Acme Retail,
-- Globex Logistics, *-demo.test emails) are NOT hidden: their logins are public
-- in the README, so activity on them is most likely a reviewer trying the demo.

\echo '=== 1. Signups: organizations created, with their first user ==='
SELECT o."createdAt"::date AS day, o.name AS organization, u.email, o.plan
FROM organizations o
JOIN users u ON u."organizationId" = o.id
WHERE o."createdAt" > now() - interval '14 days'
  AND o.name NOT LIKE 'ZZ live check%'
ORDER BY o."createdAt";

\echo '=== 2. Sign-ins: first and last activity per user ==='
\echo '(tokens_issued overstates logins: every silent refresh, about one per 15 active minutes, issues one.)'
SELECT u.email, o.name AS organization,
       min(t."createdAt") AS first_seen, max(t."createdAt") AS last_seen, count(*) AS tokens_issued
FROM refresh_tokens t
JOIN users u ON u.id = t."userId"
JOIN organizations o ON o.id = u."organizationId"
WHERE t."createdAt" > now() - interval '14 days'
  AND o.name NOT LIKE 'ZZ live check%'
GROUP BY u.email, o.name
ORDER BY last_seen DESC;

\echo '=== 3. Lockouts, errors and password resets ==='
\echo '(The app records lockouts after 5 wrong passwords, not every failed login: see nginx for those.)'
SELECT "createdAt", level, message
FROM audit_logs
WHERE "createdAt" > now() - interval '14 days'
  AND (level IN ('warn', 'error') OR message = 'Password reset requested')
ORDER BY "createdAt" DESC
LIMIT 50;

\echo '=== 4. AI drafts per day and model (estimated cost at list price; the free tier bills $0) ==='
SELECT e."createdAt"::date AS day, e.model,
       count(*) FILTER (WHERE e.succeeded) AS drafts,
       sum(e."promptTokens") AS tokens_in, sum(e."completionTokens") AS tokens_out,
       round(sum(e."estimatedCostMicroUsd") / 1e6, 6) AS est_usd
FROM ai_usage_events e
JOIN organizations o ON o.id = e."organizationId"
WHERE e."createdAt" > now() - interval '14 days'
  AND o.name NOT LIKE 'ZZ live check%'
GROUP BY 1, 2
ORDER BY 1 DESC;

\echo '=== 5. AI drafts per organization ==='
SELECT o.name AS organization, count(*) FILTER (WHERE e.succeeded) AS drafts,
       round(sum(e."estimatedCostMicroUsd") / 1e6, 6) AS est_usd
FROM ai_usage_events e
JOIN organizations o ON o.id = e."organizationId"
WHERE e."createdAt" > now() - interval '14 days'
  AND o.name NOT LIKE 'ZZ live check%'
GROUP BY o.name
ORDER BY drafts DESC;
