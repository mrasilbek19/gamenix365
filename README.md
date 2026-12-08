# Gamenix365 API and batch

Gamenix365 is a NestJS/Apollo marketplace. The API handles accounts, products, orders, fulfillment and community. The batch app recomputes rankings. [Order System 2.0](docs/ai/ORDER_SYSTEM_2.md) documents the lifecycle.

[Hostinger deployment](DEPLOYMENT.md) · [Environment setup](docs/ENVIRONMENT_SETUP.md)

## Isolate MongoDB before running the app

API and batch use the same settings in `.env` or the host's secret configuration. Include an explicit, distinct database name in each URI. The application refuses missing targets and reused database names before it connects. Keep production credentials off development machines and CI runners.

| `NODE_ENV` | URI variable | Example database name |
|---|---|---|
| omitted or `development` | `MONGO_DEV` | `gamenix_dev` |
| `staging` | `MONGO_STAGING` | `gamenix_staging` |
| `production` | `MONGO_PROD` | `gamenix_prod` |
| `test` | `MONGO_TEST` | `gamenix_test` |

### MongoDB Atlas staging

1. In Atlas, create a separate project and choose **Database → Create**. Create a staging cluster with replica-set transaction support.
2. In **Security → Database Access**, create a staging database user. Grant `readWrite` for `gamenix_staging` only. Create a different user for development if you host development in Atlas.
3. In **Security → Network Access**, allow the staging host's outbound IP and any development IP that needs access.
4. In **Database → Connect → Drivers**, copy the URI and put `/gamenix_staging` before the query string. Replace the password placeholder privately. Store the URI as `MONGO_STAGING` on the staging backend. Use the same process with a distinct name and separate credentials for `MONGO_DEV` if needed.
5. Set a staging-only `SECRET_TOKEN` and `PORT_API=3007`. Start the API with `NODE_ENV=staging`. Keep the staging uploads directory separate.
6. For fresh sandbox payment databases, create these indexes in **the staging database** before opening checkout. The app checks both indexes and does not create payment indexes automatically.

```javascript
db.kakaoPayPayments.createIndex({ orderId: 1 }, { unique: true, name: 'kakao_order_unique' })
db.kakaoPayPayments.createIndex({ paymentId: 1 }, { unique: true, name: 'kakao_payment_unique' })
```

[Atlas driver connection instructions](https://www.mongodb.com/docs/atlas/driver-connection/)

### Local transactions

With MongoDB and `mongosh` installed, start a dedicated local replica set. In the commands below, use a new directory owned by your user.

```bash
mkdir -p /tmp/gamenix-local-replica-data
mongod --dbpath /tmp/gamenix-local-replica-data --bind_ip 127.0.0.1 --port 27018 --replSet gamenixDev
```

In a second terminal:

```bash
mongosh --port 27018 --eval 'rs.initiate({_id:"gamenixDev",members:[{_id:0,host:"127.0.0.1:27018"}]})'
```

Set `MONGO_DEV=mongodb://127.0.0.1:27018/gamenix_dev?replicaSet=gamenixDev` in the private backend environment. Store the replica data outside Git. See [.env.example](.env.example) for the remaining keys.

## Run and verify

```bash
npm run start:dev
npm run start:dev:batch
npx tsc -p apps/gamenix-api/tsconfig.app.json --noEmit
npx tsc -p apps/gamenix-batch/tsconfig.app.json --noEmit
npx nest build gamenix-api
npx nest build gamenix-batch
```
The pre-cleanup test tooling is recoverable from checkpoint 19f405d. See the [deployment verification report](docs/DEPLOYMENT_REPORT.md) for baseline results and local production smoke checks.

## Run the backend with Docker Compose

Compose loads `.env` by default. Set `GAMENIX_ENV_FILE` to use a separate private file based on [the production template](.env.production.example). Both services run in production mode. Set a reachable replica-set `MONGO_PROD` URI, two distinct JWT secrets of at least 32 characters, and the exact HTTPS storefront origin in `BROWSER_ORIGINS`.

```bash
docker compose up --build --force-recreate -d
docker compose logs -f gamenix-api gamenix-batch
```

The API listens on host port `4001` and batch on `4002`, both on loopback. If you serve the API through host Nginx, point its upstream to `127.0.0.1:4001`. New uploads go to the Docker-managed `gamenix365_uploads` volume. The volume starts empty and persists across container replacements. Keep it when removing containers if you want to retain those uploads.

## Google and SMTP

In Google Cloud Console, open **Google Auth Platform → Branding** and configure the app. Set the audience and add test users if the app is in testing. Under **Clients**, create a **Web application** client and add each frontend's exact scheme, host and port under **Authorized JavaScript origins**. For local development include `http://localhost` and `http://localhost:3000`. Put the same client ID in backend `GOOGLE_CLIENT_ID` and frontend `NEXT_PUBLIC_GOOGLE_CLIENT_ID`. Rebuild the frontend when its public variables change. The existing flow verifies ID tokens and only needs the client ID. [Google setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid)

Use your email provider's SMTP credentials and verify a sender mailbox or domain in that provider. Set `SMTP_HOST`, `SMTP_PORT` (usually 587 for STARTTLS or 465 for implicit TLS), `SMTP_USER`, `SMTP_PASS`, and `MAIL_FROM` to the verified sender. Use test email addresses for a password reset and a staging invoice. [Nodemailer SMTP options](https://nodemailer.com/smtp.html)
