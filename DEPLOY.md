# Self-hosting on a small VPS (optional)

Vercel works fine and stays the default. This is the same app in Docker, for when you want it on your own server
(1 vCPU / 1 GB RAM is enough). The database stays in Supabase, so **nothing important lives on the server**:
it can be wiped and rebuilt any time.

What you get: `app` (the Next.js server, standalone build) + `caddy` (HTTPS certificate and proxy, automatic).

## 1. Prepare the server (once)
Any Ubuntu/Debian VPS. As a sudo user:
```bash
curl -fsSL https://get.docker.com | sh          # installs Docker + the compose plugin
sudo usermod -aG docker $USER                    # log out and in again afterwards
sudo ufw allow OpenSSH && sudo ufw allow 80 && sudo ufw allow 443 && sudo ufw enable
```

## 2. DNS
Create an **A record** for your domain (e.g. `flowercooks.norzah.dev`) pointing to the server's IP.
Caddy can only get the HTTPS certificate once the name already points at the server.

## 3. Get the code and the settings
```bash
git clone https://github.com/Normankita/flower-cooks.git && cd flower-cooks
cp .env.example .env      # then edit it: nano .env
```
`.env` is the **only** settings file. It feeds both the build and the running app. Rules: **no quotes** around values,
one `KEY=value` per line. Beyond the usual ones (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `ADMIN_PIN`,
`ADMIN_SESSION_SECRET`, AzamPay, NextSMS, `CRON_SECRET`, `LIPA_QR_NUMBER`, ...) add:
```
DOMAIN=flowercooks.norzah.dev
NEXT_PUBLIC_SITE_URL=https://flowercooks.norzah.dev
```
`NEXT_PUBLIC_*` values (site URL, brand, WhatsApp number) are baked into the pages **at build time**: if you change
one, rebuild (step 4), not just restart. Do not set `NEXTSMS_TEST` on the server.

## 4. Start it
```bash
docker compose up -d --build
docker compose logs -f app          # Ctrl+C to leave; "Ready" means it is up
```
Open `https://<your domain>`. First visit can take a few seconds while Caddy gets the certificate.

## 5. Moving from Vercel
1. Start and test the server first (by its domain once DNS points to it, or temporarily on a spare subdomain).
2. Switch the domain's A record to the server (remove the Vercel record). Keep the Vercel project: it is your fallback.
3. Nothing else changes: GitHub Actions (`reminders`, `keep-alive`) call `SITE_URL`, and AzamPay's callback URL uses the
   same domain. Keep `CRON_SECRET` the same in `.env` and the GitHub secret.
4. Only one place should send reminders and handle callbacks: after the switch, nobody visits the old Vercel URL.

## Updating and day-to-day
```bash
git pull && docker compose up -d --build     # deploy a new version (a few seconds of downtime)
docker compose logs --tail 100 app            # recent logs
docker compose restart app                    # restart without rebuilding
docker compose ps                             # health: "healthy" next to app
```

## Things that are easy to get wrong
- **HTTPS is required.** The admin login cookie is `Secure` in production; over plain `http://` you cannot log in.
  Caddy provides HTTPS: keep ports 80 and 443 open.
- **Login lockout and client IPs.** The lockout uses the client IP. The provided `Caddyfile` overwrites `X-Real-IP` with the
  real address so a visitor cannot dodge the lockout with a fake header. If you use a different proxy, do the same.
  Do not publish port 3000 directly (compose only exposes it to Caddy).
- **Server Actions behind a proxy.** Next.js checks the request's `Origin` against the host. Caddy passes the original
  `Host`, so no extra setting is needed. Another proxy that rewrites `Host` needs
  `experimental.serverActions.allowedOrigins` in `next.config.ts`.
- **Streaming pages.** Caddy does not buffer responses. With nginx, add `proxy_buffering off;`.
- **One instance only.** The app keeps no state in the server, but running several copies behind a load balancer needs
  the same `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` on all of them (see the Next.js self-hosting guide). Not needed for one VPS.
- **Backups.** Data is in Supabase (enable its backups there). The server only holds `.env`: keep a copy somewhere safe.

## Status of this setup
Verified: the standalone build succeeds with no secrets present, the built server starts and serves pages/assets, and
`docker compose config` accepts the compose file. **Not yet run end to end in Docker** (the image build and Caddy
certificate were not tested). Do the first deployment on a spare subdomain before moving the real one.
