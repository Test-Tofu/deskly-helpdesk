#!/usr/bin/env bash
# One-time setup of the Deskly backend on an Ubuntu droplet:
#   Docker Postgres  +  Node 22  +  pm2  +  nginx  +  HTTPS from Let's Encrypt
#   on a free <ip>.sslip.io hostname (no domain purchase, no DNS to configure).
#
# Run it ON THE DROPLET as a normal user with sudo (not as root):
#
#   curl -fsSLO https://raw.githubusercontent.com/<owner>/<repo>/main/scripts/bootstrap-droplet.sh   # or scp it
#   REPO_URL=https://github.com/<owner>/<repo>.git LE_EMAIL=you@example.com bash bootstrap-droplet.sh
#
# Safe to re-run: every step checks before it changes anything. It never edits
# an existing nginx site, never touches the firewall, never overwrites an
# existing .env. The secrets that need your own accounts (Stripe, Gemini,
# Sentry) are NOT asked for here: you add them to backend/.env yourself, then
# CI (or `bash scripts/deploy-backend.sh`) deploys.
set -euo pipefail

: "${REPO_URL:?set REPO_URL, e.g. https://github.com/owner/repo.git (a deploy-key SSH URL works too)}"
: "${LE_EMAIL:?set LE_EMAIL, the address for certificate expiry notices}"
APP_DIR="${APP_DIR:-/opt/deskly}"
APP_PORT="${APP_PORT:-4000}"
BRANCH="${BRANCH:-main}"

if [ "$(id -u)" -eq 0 ]; then
  echo "Run this as a normal user with sudo, not root: the app should not run as root." >&2
  exit 1
fi
sudo -v

say() { printf '\n==> %s\n' "$*"; }

# ---------------------------------------------------------------- hostname
say "Working out the public hostname"
PUBLIC_IP="${PUBLIC_IP:-$(curl -fsS4 https://api.ipify.org)}"
if ! [[ "$PUBLIC_IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
  echo "Could not determine the public IPv4 (got '$PUBLIC_IP'). Re-run with PUBLIC_IP=x.x.x.x" >&2
  exit 1
fi
# sslip.io answers DNS for <ip-with-dashes>.sslip.io with that ip.
API_HOST="${API_HOST:-${PUBLIC_IP//./-}.sslip.io}"
echo "API will be served at https://$API_HOST"

# ---------------------------------------------------------------- packages
say "Installing base packages (nginx, certbot, git, gettext for envsubst)"
sudo apt-get update -qq
sudo apt-get install -y -qq nginx certbot python3-certbot-nginx git curl ca-certificates gettext-base openssl

say "Docker"
if ! command -v docker >/dev/null 2>&1; then
  sudo apt-get install -y -qq docker.io
fi
if ! docker compose version >/dev/null 2>&1; then
  sudo apt-get install -y -qq docker-compose-v2 || sudo apt-get install -y -qq docker-compose-plugin
fi
sudo systemctl enable --now docker
if ! id -nG "$USER" | tr ' ' '\n' | grep -qx docker; then
  sudo usermod -aG docker "$USER"
  echo "Added $USER to the docker group. Log out and back in (or run 'newgrp docker'), then re-run this script."
  exit 0
fi

say "Node 22"
NODE_MAJOR="$(node -v 2>/dev/null | sed 's/^v//; s/\..*//' || true)"
if [ -z "${NODE_MAJOR:-}" ] || [ "$NODE_MAJOR" -lt 22 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y -qq nodejs
fi
node -v

say "pm2"
command -v pm2 >/dev/null 2>&1 || sudo npm install -g pm2

# ---------------------------------------------------------------- code
say "Cloning the repo to $APP_DIR"
if [ ! -d "$APP_DIR/.git" ]; then
  sudo mkdir -p "$APP_DIR"
  sudo chown "$USER":"$USER" "$APP_DIR"
  git clone --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR"

# ---------------------------------------------------------------- env files
say "Env files (created only if missing, never overwritten)"
if [ ! -f .env ]; then
  umask 077
  printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 24)" > .env
  echo "created $APP_DIR/.env (database password, generated)"
fi
if [ ! -f backend/.env ]; then
  umask 077
  PGPASS="$(grep '^POSTGRES_PASSWORD=' .env | cut -d= -f2-)"
  {
    echo "NODE_ENV=production"
    echo "PORT=$APP_PORT"
    echo "# Behind nginx: bind loopback only and trust exactly one proxy hop."
    echo "HOST=127.0.0.1"
    echo "TRUST_PROXY=1"
    echo "DATABASE_URL=postgresql://deskly:${PGPASS}@127.0.0.1:5442/deskly"
    echo "JWT_TENANT_ACCESS_SECRET=$(openssl rand -base64 48 | tr -d '\n')"
    echo "JWT_TENANT_REFRESH_SECRET=$(openssl rand -base64 48 | tr -d '\n')"
    echo "JWT_ADMIN_ACCESS_SECRET=$(openssl rand -base64 48 | tr -d '\n')"
    echo "JWT_ADMIN_REFRESH_SECRET=$(openssl rand -base64 48 | tr -d '\n')"
    echo "# YOU FILL THESE IN (see backend/.env.example for the full list):"
    echo "CORS_ORIGIN=https://CHANGE-ME.vercel.app"
    echo "#GEMINI_API_KEY="
    echo "#STRIPE_SECRET_KEY="
    echo "#STRIPE_WEBHOOK_SECRET="
    echo "#STRIPE_PRICE_ID_PRO="
    echo "#SENTRY_DSN="
    echo "SENTRY_ENVIRONMENT=production"
  } > backend/.env
  echo "created $APP_DIR/backend/.env with fresh JWT secrets and the database URL"
fi

# ---------------------------------------------------------------- nginx
say "nginx site for $API_HOST"
SITE=/etc/nginx/sites-available/deskly-api
if [ ! -f "$SITE" ]; then
  API_HOST="$API_HOST" APP_PORT="$APP_PORT" envsubst '${API_HOST} ${APP_PORT}' \
    < deploy/nginx-deskly-api.conf.template | sudo tee "$SITE" >/dev/null
fi
sudo ln -sf "$SITE" /etc/nginx/sites-enabled/deskly-api
sudo nginx -t
sudo systemctl reload nginx

say "HTTPS certificate (Let's Encrypt, auto-renewing)"
if ! sudo test -d "/etc/letsencrypt/live/$API_HOST"; then
  sudo certbot --nginx -d "$API_HOST" --non-interactive --agree-tos -m "$LE_EMAIL" --redirect
fi

# ---------------------------------------------------------------- first deploy
if grep -q 'CHANGE-ME' backend/.env; then
  cat <<EOF

==> Stopped before the first deploy, on purpose.
Edit $APP_DIR/backend/.env: set CORS_ORIGIN to your Vercel URL, and add the
Gemini, Stripe and Sentry values. Then run:

    bash $APP_DIR/scripts/deploy-backend.sh

and once it reports "healthy":

    pm2 save
    sudo env PATH=\$PATH pm2 startup systemd -u $USER --hp $HOME     # survive reboots

Your API URL (put it in Vercel as VITE_API_URL): https://$API_HOST
EOF
  exit 0
fi

say "First deploy"
bash scripts/deploy-backend.sh
pm2 save
sudo env PATH="$PATH" pm2 startup systemd -u "$USER" --hp "$HOME" >/dev/null
echo
echo "Done. API: https://$API_HOST   (set VITE_API_URL to that in Vercel)"
