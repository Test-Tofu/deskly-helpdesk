# Deploying Deskly

Backend on a DigitalOcean droplet, frontend on Vercel. CI (`.github/workflows/ci.yml`)
deploys both, only on a push to `main`, and only after the backend and frontend
check jobs pass. Until the secrets below exist, the deploy jobs skip themselves
with a notice and the pipeline stays green.

## One-time: droplet (backend)

1. Install Node 22, git, pm2 (`npm i -g pm2`), and Postgres access (the Docker
   Postgres from `docker-compose.yml`, or a managed database).
2. Clone the repo to `/opt/deskly` as the deploy user.
3. Create `/opt/deskly/backend/.env` from `backend/.env.example`:
   `NODE_ENV=production`, a real `DATABASE_URL`, four distinct JWT secrets
   (`openssl rand -base64 48` x4), `CORS_ORIGIN=https://<your-vercel-domain>`,
   `GEMINI_API_KEY`, the three `STRIPE_*` values, and `SENTRY_DSN` (plus
   `SENTRY_ENVIRONMENT=production`).
4. First run by hand: `bash scripts/deploy-backend.sh`, then `pm2 startup` and
   `pm2 save` so it survives a reboot.
5. Put HTTPS in front of port 4000 (Caddy or nginx + certbot). The browser will
   not call an `http://` API from an `https://` Vercel site.
6. Create the first platform admin: `npm run prisma:seed --workspace backend`
   (see `prisma/seed.ts`), then change its password from Settings.

## One-time: GitHub secrets (repo Settings, Secrets and variables, Actions)

| Secret | Value |
|---|---|
| `DROPLET_HOST` | droplet IP or hostname |
| `DROPLET_USER` | the deploy user |
| `DROPLET_SSH_KEY` | private half of a key whose public half is in that user's `~/.ssh/authorized_keys` (make a deploy-only key: `ssh-keygen -t ed25519 -f deploy_key`) |
| `DROPLET_KNOWN_HOSTS` | output of `ssh-keyscan -t ed25519 <host>` run from your own machine, checked against the fingerprint DigitalOcean shows |
| `VERCEL_TOKEN` | https://vercel.com/account/tokens |
| `VERCEL_ORG_ID`, `VERCEL_PROJECT_ID` | from `.vercel/project.json` after running `npx vercel link` inside `frontend/` |

## One-time: Vercel project

- Import the repo, set **Root Directory** to `frontend`.
- Environment variable `VITE_API_URL` = your public API URL (`https://api.example.com`).
- Optional `VITE_SENTRY_DSN` to report browser crashes (a DSN is not secret: it ships in the page).
- `frontend/vercel.json` already contains the SPA rewrite (every path serves
  `index.html`, so a refresh on `/tickets/abc` loads the app instead of a 404) and
  turns off Vercel's own `main` auto-deploy, so production only ships through CI
  after the checks pass.

## Rolling back

Backend: on the droplet, `git reset --hard <good-sha>` in `/opt/deskly` (a
deliberate manual step), then `bash scripts/deploy-backend.sh`. Migrations are
forward-only, so roll the schema forward with a new migration rather than
down. Frontend: promote the previous deployment in the Vercel dashboard.
