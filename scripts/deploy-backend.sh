#!/usr/bin/env bash
# Runs ON THE DROPLET (CI calls it over SSH after every check is green).
# Safe to run by hand too. One-time droplet setup is in docs/deploy.md.
set -euo pipefail

APP_DIR="${APP_DIR:-/opt/deskly}"
cd "$APP_DIR"

echo "==> Pulling main"
git fetch --quiet origin main
git merge --ff-only origin/main   # refuses (and stops the deploy) if the droplet checkout has diverged

echo "==> Database container"
# Idempotent: starts Postgres if it is down, no-op if it is already up.
# --wait blocks until the healthcheck passes, so migrations never race the db.
docker compose -f docker-compose.prod.yml up -d --wait

echo "==> Installing dependencies"
npm ci

echo "==> Applying database migrations"
npm run prisma:migrate:deploy --workspace backend
npm run prisma:generate --workspace backend

echo "==> Building"
npm run build --workspace backend

echo "==> Restarting"
if pm2 describe deskly-backend >/dev/null 2>&1; then
  pm2 restart deskly-backend --update-env
else
  pm2 start npm --name deskly-backend --cwd "$APP_DIR/backend" -- run start
  pm2 save
fi

echo "==> Health check"
for i in 1 2 3 4 5 6 7 8 9 10; do
  if curl -fsS "http://127.0.0.1:${PORT:-4000}/health" >/dev/null; then
    echo "healthy"
    exit 0
  fi
  sleep 2
done
echo "backend did not become healthy" >&2
pm2 logs deskly-backend --lines 40 --nostream >&2 || true
exit 1
