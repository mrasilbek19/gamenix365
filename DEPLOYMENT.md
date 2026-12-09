# Deploy Gamenix365 to a Hostinger VPS

Use an Ubuntu 24.04 VPS, an SSH account with sudo, and two DNS names. Start with at least 2 vCPUs, 4 GB RAM, and enough disk for both builds, retained releases, and upload backups. Use Node.js 20.10.0, npm 10.8.2 for the backend, and Yarn Classic 1.22.22 for the storefront. Review the [deployment verification report](docs/DEPLOYMENT_REPORT.md) and resolve its release blockers before enabling public traffic.

## Docker on Ubuntu 24.04

The published ports are 4000 for the storefront, 4001 for the API, and 4002 for batch. The existing Compose files pin Node.js 20.10.0 and preserve the API upload volume. Keep the database URI and existing JWT secrets in the backend's protected `.env`.

```dotenv
# Backend .env
MONGO_PROD=<existing-production-mongodb-uri>
SECRET_TOKEN=<existing-access-secret>
REFRESH_SECRET_TOKEN=<existing-refresh-secret>
BROWSER_ORIGINS=https://gamenix.example
```

```dotenv
# Frontend .env.production.local, read when Next.js builds
REACT_APP_API_URL=https://api.gamenix.example
```

Use the actual public HTTPS hostnames under the same site. The storefront derives `/graphql` and the WSS address from the API URL. Existing `REACT_APP_API_GRAPHQL_URL` and `REACT_APP_API_WS` settings still override these defaults. Set signup policy settings as described in the registration row below. Token lifetimes default to 900 and 86400 seconds. Keep any existing Google, SMTP, and other feature settings that you use.

For an existing HTTP storefront on port 4000, include its exact HTTP origin in `BROWSER_ORIGINS` to serve the catalog. Public browser authentication and authenticated WebSockets require HTTPS. For local Docker, put `http://localhost:4000` in `BROWSER_ORIGINS` and use `REACT_APP_API_URL=http://localhost:4001`. Migrate any existing `LOCAL_DOCKER_ORIGIN` value into the same list. Isolated LAN testing uses the regular test mode. [Private authentication testing](docs/AUTH_TESTING.md)

Use the Docker Nginx template to route HTTPS to port 4000 for the storefront and 4001 for the API, including WebSocket upgrades. Keep batch and the upstream ports private. After you check out the reviewed revisions, run the existing Compose services directly. Recreating the containers reruns the install and build commands even when the Compose configuration is unchanged, and keeps the upload volume.

```bash
cd /path/to/gamenix365
docker compose up -d --force-recreate
cd /path/to/gamenix365-next
docker compose up -d --force-recreate
sudo nginx -t
sudo systemctl reload nginx
```

Check `docker compose logs --tail=60` and verify that the browser calls the intended HTTPS API. The login response should set a host-only, HttpOnly, Secure, SameSite=Lax refresh cookie scoped to `/graphql`. Reload to confirm it restores the session.

## Set up the VPS

Run these commands as a non-root deployment user. Replace **gamenix.example** and **api.gamenix.example** throughout.

    sudo apt update
    sudo apt install -y git curl rsync nginx certbot python3-certbot-nginx ufw
    sudo ufw allow OpenSSH
    sudo ufw allow 'Nginx Full'
    sudo ufw enable

If SSH uses a custom port, allow that port before enabling the firewall. In Hostinger's VPS firewall, allow SSH and TCP 80 and 443. Keep ports 3000, 3007, 3008, and MongoDB closed to the public.

    git clone --depth 1 --branch v0.40.3 https://github.com/nvm-sh/nvm.git "$HOME/.nvm"
    . "$HOME/.nvm/nvm.sh"
    nvm install 20.10.0
    nvm alias default 20.10.0
    npm install -g npm@10.8.2 yarn@1.22.22 pm2
    node --version
    sudo install -d -m 0755 -o "$USER" /opt/gamenix/releases
    sudo install -d -m 0700 -o "$USER" /var/lib/gamenix/config /var/lib/gamenix/uploads

If NVM is already installed, start with sourcing it. If PM2 already runs services under this account, keep their saved process list.

## Prepare a release

Create a new release directory under /opt/gamenix/releases with sibling gamenix365 and gamenix365-next checkouts. Use the reviewed release commits on modification. For a Git remote with those commits, clone the two approved repositories with git clone --branch modification and check out their specific commits. You can also upload an archive from each local release commit with git archive and scp. Git archives exclude local environment files, node_modules, and ignored uploads.

Set up each protected configuration file once, then link it into each release. Create storefront.env with the frontend settings shown above. Substitute your release ID below.

    release=/opt/gamenix/releases/RELEASE_ID
    umask 077
    cp -n "$release/gamenix365/.env.production.example" /var/lib/gamenix/config/api.env
    ln -s /var/lib/gamenix/config/api.env "$release/gamenix365/.env"
    ln -s /var/lib/gamenix/config/storefront.env "$release/gamenix365-next/.env.production.local"

| Where | Required configuration |
| --- | --- |
| API | MONGO_PROD names the existing production database on a transaction-capable cluster. SECRET_TOKEN is a unique random value from openssl rand -hex 32. BROWSER_ORIGINS is the exact HTTPS storefront origin. UPLOADS_DIR is /var/lib/gamenix/uploads. Set COMMUNITY_ENABLED=false. |
| Storefront | REACT_APP_API_URL=https://api.gamenix.example, REACT_APP_API_GRAPHQL_URL=https://api.gamenix.example/graphql, and REACT_APP_API_WS=wss://api.gamenix.example. Set NEXT_PUBLIC_COMMUNITY_ENABLED=false before building. |
| Registration | Set `AUTH_TERMS_URL`, `AUTH_PRIVACY_URL`, and `AUTH_POLICY_VERSION` together to require consent. To enable registration before those documents are published, explicitly set `AUTH_ALLOW_REGISTRATION_WITHOUT_POLICIES=true` and leave all three policy settings empty. Complete policy settings always require consent. |
| Optional | Set matching GOOGLE_CLIENT_ID and NEXT_PUBLIC_GOOGLE_CLIENT_ID for Google sign-in. Configure SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, and MAIL_FROM for mail. Set GEMINI_API_KEY, optionally GEMINI_MODEL, and leave CHATBOT_MAX_TOKENS at 200. |
| Payments | Leave all PortOne values blank in production. Keep PORTONE_STORE_ID, PORTONE_CHANNEL_KEY, PORTONE_V2_API_SECRET, PORTONE_TEST_PROOF_PAYMENT_ID, PORTONE_WEBHOOK_SECRET, and the matching public IDs in the isolated staging environment for TEST checkout. |

Allowlist the VPS address at your MongoDB provider and use a dedicated least-privilege database account. Keep development and production databases separate. Confirm the order/payment and account indexes before checkout. [MongoDB and environment setup](docs/ENVIRONMENT_SETUP.md#mongodb-and-browser-origins)

## Import uploads once

Copy the contents of the existing backend uploads directory into /var/lib/gamenix/uploads. Keep the original names and subdirectories, especially member, product, and event. Use rsync -a --ignore-existing without --delete, then verify the files and their stored URLs. Back up this directory independently of code releases. The API serves and writes through UPLOADS_DIR and continues returning the same uploads/... paths. Later code releases share the directory.

## Build and start

    cd "$release/gamenix365"
    npm ci
    npm run build
    npm run build -- gamenix-batch

    cd "$release/gamenix365-next"
    yarn install --frozen-lockfile --non-interactive
    yarn build

The build outputs are dist/apps/gamenix-api/main.js, dist/apps/gamenix-batch/main.js, and .next. The ecosystem file binds the storefront to 127.0.0.1:3000 and uses the API on 3007 and batch on 3008. Start only one batch instance to avoid duplicate scheduled work.

    cd /opt/gamenix
    ln -s "$release" current.next
    mv -Tf current.next current
    pm2 start /opt/gamenix/current/gamenix365/ecosystem.config.js
    pm2 startup
    pm2 save

Run the sudo command printed by pm2 startup, then run pm2 save as the deployment user. Verify pm2 status and check each process locally before setting up public traffic.

## DNS, Nginx, and HTTPS

Create A records for both names pointing to the VPS, and add AAAA records only if IPv6 is configured. Edit both server_name values before enabling the template. For the PM2 layout below, change the Docker upstream ports to 3000 and 3007.

    sudo install -m 0644 /opt/gamenix/current/gamenix365/deploy/nginx.conf /etc/nginx/sites-available/gamenix365
    sudoedit /etc/nginx/sites-available/gamenix365
    sudo ln -s /etc/nginx/sites-available/gamenix365 /etc/nginx/sites-enabled/gamenix365
    sudo nginx -t
    sudo systemctl reload nginx
    sudo certbot --nginx -d gamenix.example -d api.gamenix.example
    sudo certbot renew --dry-run

Verify HTTPS on the storefront, a GraphQL request on the API, an existing /uploads URL, and a WebSocket connection over WSS. Confirm order history and tracking with a test account. [Hostinger VPS HTTPS](https://www.hostinger.com/support/6360129-how-to-install-ssl-on-vps-at-hostinger/)

## Restart, inspect, and roll back

    pm2 status
    pm2 logs gamenix-api --lines 100
    pm2 logs gamenix-web --lines 100
    pm2 logs gamenix-batch --lines 100
    sudo journalctl -u nginx -n 100 --no-pager
    pm2 restart gamenix-api gamenix-batch gamenix-web --update-env

For a future update, build in a fresh release directory, link the same protected env files, and record readlink /opt/gamenix/current. In a short maintenance window, switch current with the same symlink commands, delete just the three Gamenix processes, and start the current ecosystem file again. Run pm2 save after checks pass.

For rollback, point current to the previous known-good release using the same symlink commands and restart the three apps from its ecosystem file. Keep the same uploads directory and database. Review database and configuration compatibility before rollback if those changed.
