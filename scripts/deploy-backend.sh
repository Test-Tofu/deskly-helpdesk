#!/usr/bin/env bash
# Runs ON THE DROPLET (CI calls it over SSH after every check is green).
# Safe to run by hand too. One-time droplet setup is in docs/deploy.md.
#
#   APP_DIR   the clone to deploy. Default: the repo this script lives in.
#   PORT      health-check port. Default: PORT from backend/.env, else 4000.
set -euo pipefail

# True only if pm2 reports the deskly-backend process as online. Parsed with
# node, not grep: pm2 prints every app on one line, so a text match could be
# satisfied by a neighbouring app's "online".
pm2_online() {
  pm2 jlist 2>/dev/null | node -e '
    let s = "";
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      // pm2 may print banner lines such as "[PM2] ..." around the JSON, so
      // take the last line that parses as an array rather than slicing.
      for (const line of s.split(/\r?\n/).reverse()) {
        if (!line.startsWith("[")) continue;
        try {
          const apps = JSON.parse(line);
          if (Array.isArray(apps)) {
            process.exit(apps.some((a) => a.name === "deskly-backend" && a.pm2_env.status === "online") ? 0 : 1);
          }
        } catch { /* not the JSON line */ }
      }
      process.exit(1);
    });'
}

# Everything else lives in a function invoked on the last line. `git merge`
# below rewrites THIS file while it runs, and bash reads a script incrementally
# from disk: without the function, it could resume at an offset in the new file
# and execute garbage. A function body is parsed completely before it runs.
main() {
  local app_dir="${APP_DIR:-}"
  if [ -z "$app_dir" ]; then
    app_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
  fi
  cd "$app_dir"
  echo "==> Deploying $app_dir"

  # Read PORT from backend/.env WITHOUT sourcing it: sourcing would put every
  # secret into this shell, and pm2 restart --update-env would then copy stale
  # copies into the app (node --env-file never overrides an existing variable).
  local port="${PORT:-}"
  if [ -z "$port" ] && [ -f backend/.env ]; then
    port="$(grep -E '^PORT=' backend/.env | tail -1 | cut -d= -f2- | tr -d '"\r ' || true)"
  fi
  port="${port:-4000}"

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
    pm2 start npm --name deskly-backend --cwd "$app_dir/backend" -- run start
  fi
  pm2 save >/dev/null

  echo "==> Health check (port $port)"
  local i
  for i in 1 2 3 4 5 6 7 8 9 10; do
    # Both must hold: another app on a neighbouring port can answer /health, so
    # an answer alone proves nothing. The pm2 process must be online too.
    if curl -fsS "http://127.0.0.1:${port}/health" >/dev/null 2>&1 && pm2_online; then
      echo "healthy"
      return 0
    fi
    sleep 2
  done
  echo "backend did not become healthy" >&2
  pm2 logs deskly-backend --lines 40 --nostream >&2 || true
  return 1
}

main "$@"
exit $?
