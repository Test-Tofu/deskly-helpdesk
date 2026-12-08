# Deploying Deskly

Backend on a DigitalOcean (Ubuntu) droplet behind nginx, with HTTPS from a free
`<ip>.sslip.io` hostname. Postgres in a Docker container on the same droplet.
Frontend on Vercel. CI (`.github/workflows/ci.yml`) deploys both, only on a push
to `main`, and only after the backend and frontend check jobs pass. Until the
secrets below exist, the deploy jobs skip themselves with a notice and the
pipeline stays green.

```
browser -> Vercel (frontend)
        -> https://<ip>.sslip.io -> nginx :443 -> 127.0.0.1:4000 (pm2: node)
                                                      -> 127.0.0.1:5442 (docker: postgres)
```

Only nginx faces the internet. The API (`HOST=127.0.0.1`) and the database
(published on `127.0.0.1:5442` only) are loopback-only, so neither is reachable
except through nginx. Postgres uses port 5442 so it cannot collide with another
Postgres already on the droplet.

## One-time: droplet (backend)

SSH in as a normal user with sudo (not root), then:

```bash
curl -fsSLO https://raw.githubusercontent.com/<owner>/<repo>/main/scripts/bootstrap-droplet.sh
REPO_URL=https://github.com/<owner>/<repo>.git LE_EMAIL=you@example.com bash bootstrap-droplet.sh
```

(For a private repo, `scp` the script and use an SSH deploy-key `REPO_URL`.)

It installs Docker, Node 22, pm2, nginx and certbot; clones to `/opt/deskly`;
writes an nginx site for `<ip-with-dashes>.sslip.io`; gets a Let's Encrypt
certificate; and creates the two env files **only if missing**:

- `/opt/deskly/.env`: `POSTGRES_PASSWORD`, generated.
- `/opt/deskly/backend/.env`: production settings, the database URL and four
  fresh JWT secrets, generated.

It is safe to re-run. It never edits another nginx site, never touches the
firewall, never overwrites an env file. If it adds you to the `docker` group it
stops and asks you to log in again, then re-run it.

It then stops, on purpose, until you edit `backend/.env`:

- `CORS_ORIGIN=https://<your-vercel-domain>`
- `GEMINI_API_KEY`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_ID_PRO`
- `SENTRY_DSN`

Then run `bash /opt/deskly/scripts/deploy-backend.sh`, and once it says
`healthy`: `pm2 save` and `sudo env PATH=$PATH pm2 startup systemd -u $USER --hp $HOME`
so it survives a reboot.

Create the first platform admin (and two demo organizations whose logins are
printed). Run it once, in a **subshell** so the `.env` values never leak into
your login shell:

```bash
cd /opt/deskly/backend
( set -a; . ./.env; set +a
  read -rsp "Admin password: " SEED_ADMIN_PASSWORD; echo
  export SEED_ADMIN_PASSWORD SEED_ADMIN_EMAIL=you@example.com
  npm run prisma:seed )
```

Never `source` `.env` into your interactive shell and then run
`pm2 restart --update-env`: pm2 copies your shell's variables into the app, and
`node --env-file` never overrides a variable that is already set, so a stale
value in your shell silently beats the file. (This broke CORS on the first
deploy.) If it happens: unset the variables, then `pm2 delete deskly-backend`
and start it again.

Change the admin password from Settings afterwards.

**Stripe webhook:** in the Stripe dashboard (test mode) add an endpoint
`https://<ip-with-dashes>.sslip.io/billing/webhook` for exactly these three events:
`checkout.session.completed`, `customer.subscription.updated` and
`customer.subscription.deleted`. Put its signing secret in `STRIPE_WEBHOOK_SECRET`.
(`stripe listen` is only for local development.)

## What each deploy does (`scripts/deploy-backend.sh`, run by CI over SSH)

1. `git merge --ff-only origin/main` (stops if the droplet checkout diverged).
2. `docker compose -f docker-compose.prod.yml up -d --wait` (Postgres up and healthy).
3. `npm ci`, `prisma migrate deploy`, `prisma generate`, `npm run build`.
4. `pm2 restart deskly-backend --update-env` (starts it on the first run).
5. Polls `/health` for 20 seconds; on failure it prints the pm2 log and exits non-zero, so CI shows red.

It never writes `.env`. Secrets live on the droplet only, set once by hand; CI
holds just the SSH key.

## One-time: CI deploys the backend (GitHub secrets)

Every push to `main` that passes the checks runs `scripts/deploy-backend.sh` on
the droplet over SSH. Four secrets turn it on (repo Settings, Secrets and
variables, Actions). Until all four exist the job skips with a notice.

| Secret | Value |
|---|---|
| `DROPLET_HOST` | droplet IP or hostname |
| `DROPLET_USER` | the deploy user (must be in the `docker` group) |
| `DROPLET_APP_DIR` | where the repo is cloned on the droplet, e.g. `/home/tofu/deskly-helpdesk` (default `/opt/deskly`) |
| `DROPLET_SSH_KEY` | the PRIVATE half of a deploy-only key (below) |
| `DROPLET_KNOWN_HOSTS` | output of `ssh-keyscan -t ed25519 <host>` run from your own machine, checked against the fingerprint DigitalOcean shows |

Optional, only if CI (not Vercel's Git integration) should deploy the frontend:
`VERCEL_TOKEN`, `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID`. See the Vercel section
below before setting them.

**The deploy key.** On your own machine make a key used for nothing else:
`ssh-keygen -t ed25519 -f deskly_deploy -N ""`. Append `deskly_deploy.pub` to
`~/.ssh/authorized_keys` on the droplet. Paste the contents of `deskly_deploy`
(the private file) into the `DROPLET_SSH_KEY` secret, then delete both local
files. Test it from your machine before relying on CI:
`ssh -i deskly_deploy -o BatchMode=yes <user>@<host> 'echo ok'`.

**Three things on the droplet that CI cannot do for you:**
1. `git pull` once in the clone, so the droplet has the current deploy script.
2. The clone must be able to `git fetch origin main` with no password prompt
   (an SSH deploy key added to the GitHub repo, or a stored credential). Test:
   `cd <clone> && git fetch origin main && echo ok`.
3. `pm2`, `node`, `npm` and `docker` must be on the PATH of a non-interactive
   SSH session. Test: `ssh <user>@<host> 'which pm2 node npm docker'`.

The script is safe to rerun, refuses a non-fast-forward pull, never writes
`.env`, and only reports `healthy` when BOTH the API answers on the port in
`backend/.env` AND pm2 reports `deskly-backend` online (another app on a
neighbouring port can answer `/health` on its own).

## One-time: Vercel project

This is how production is deployed today: Vercel's own Git integration.

- In the Vercel dashboard, import the repo and set **Root Directory** to `frontend`.
- Environment variable `VITE_API_URL` = `https://<ip-with-dashes>.sslip.io` (no trailing slash).
- Optional `VITE_SENTRY_DSN` to report browser crashes (a DSN is not secret: it ships in the page).
- Vite bakes these in at build time: change one, then redeploy.
- Every push to `main` deploys. `frontend/vercel.json` holds the SPA rewrite (every
  path serves `index.html`, so a refresh on `/tickets/abc` loads the app instead of
  a 404) and the security headers.

**The CI `deploy-frontend` job is an alternative, not an addition.** Leave the
`VERCEL_*` GitHub secrets unset (the job then skips) or every push deploys
twice. If you move to CI deploys instead, set those secrets, clear the
dashboard Root Directory (the CLI runs from `frontend/`, so a Root Directory of
`frontend` resolves to `frontend/frontend` and fails), and turn off Git deploys
with `"git": {"deploymentEnabled": {"main": false}}` in `frontend/vercel.json`.

## Behind a proxy: why `TRUST_PROXY=1` matters

The rate limiter and the login lockout key on the client IP. With nginx in
front, every request reaches Node from `127.0.0.1`; without `TRUST_PROXY=1` the
whole world would share one rate-limit bucket and a single noisy client could
lock everyone out of login. nginx overwrites `X-Forwarded-For` with the real peer
address, and the backend trusts exactly one hop, so a caller cannot forge it
(`backend/test/integration/trustProxy.test.ts`).

## Rolling back

Backend: on the droplet, `git reset --hard <good-sha>` in `/opt/deskly` (a
deliberate manual step), then `bash scripts/deploy-backend.sh`. Migrations are
forward-only, so roll the schema forward with a new migration rather than
down. Frontend: promote the previous deployment in the Vercel dashboard.

## Backups

The database lives in the Docker volume `deskly-prod_deskly_prod_pgdata`. There
is no automatic backup yet. A manual dump:
`docker exec deskly-postgres-prod pg_dump -U deskly deskly | gzip > deskly-$(date +%F).sql.gz`.

## Who used it, and how much AI it used

There is no analytics product on the frontend. What exists:

- **The database** records every signup, sign-in activity and AI draft, with
  dates. On the droplet, from the repo folder:
  `docker exec -i deskly-postgres-prod psql -U deskly -d deskly < scripts/usage-report.sql`
  (read-only; shows the last 14 days, hides the `ZZ live check` smoke-test
  organizations). The output holds real emails: keep it out of chats and the repo.
- **nginx's access log** is the only place with visitor IPs
  (`/var/log/nginx/access.log*`; Ubuntu keeps about 14 daily files). It covers every
  site on that nginx, so filter by path, for example:
  `sudo zcat -f /var/log/nginx/access.log* | grep -E '"POST /auth/(signup|login)' | awk '{print $1, $4, $7, $9}'`
  (IP, time, path, status; 401 is a wrong password, 429 a lockout). The app's own
  pm2 log shows the proxy's address, not the visitor's, so it cannot be used for IPs.
- **Location** is not stored anywhere. Look an IP up with a GeoIP service.
- **Frontend page views** are not recorded. Vercel Web Analytics is off; turning it
  on counts from that day only, and would need query strings stripped first, because
  reset and invite links carry tokens in the URL.
- **Gemini usage** is in the database (drafts, tokens, estimated cost) and in Google
  AI Studio's usage page for the key, which also counts any other call made with
  that key, including manual tests.

## What has and has not been verified

Verified locally: the shell scripts parse (`bash -n`); the compose file refuses
to start without a database password and binds only to loopback; the nginx
config passes `nginx -t` in the official image; the env-file generation produces
valid, mode-600, never-overwritten files in a clean Ubuntu container; the
trust-proxy behavior is tested. **Not verified:** a full bootstrap on a real
droplet, a real Let's Encrypt issuance, and a CI-driven deploy. They need the
droplet.
