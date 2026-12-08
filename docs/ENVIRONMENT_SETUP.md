# Gamenix365 environment setup

Set backend secrets in the host secret manager or the local backend `.env`. Use the storefront’s `.env.local` locally and deployment build variables for public frontend settings. Use distinct signing secrets and an uploads directory for each backend environment.


## Browser authentication

Set `SECRET_TOKEN` for access JWTs and `REFRESH_SECRET_TOKEN` for refresh JWTs. Generate each separately with `openssl rand -hex 32`. Set `ACCESS_TOKEN_TTL_SECONDS=900` and `REFRESH_TOKEN_TTL_SECONDS=86400`. Both staging and production require these lifetimes and distinct secrets of at least 32 characters. Existing 30-day tokens expire at rollout because the API requires the new access-token claims. Users sign in again once after deployment.

Set `BROWSER_ORIGINS` to the exact storefront HTTPS origins. Build Next.js with the existing `REACT_APP_API_URL`, `REACT_APP_API_GRAPHQL_URL`, and `REACT_APP_API_WS` values targeting the HTTPS API and WSS socket. The storefront and API must share the same HTTPS site, for example `https://gamenix.example` and `https://api.gamenix.example`. For local testing use the same hostname on both ports. The host-only, HttpOnly refresh cookie is scoped to `/graphql` and uses `SameSite=Lax` and `Secure` in staging and production. The browser sends the cookie with credentialed requests. The bearer access JWT stays in browser memory and is sent to the WebSocket in its first authentication message. Nginx uses the existing API proxy and must forward `Set-Cookie` without rewriting the host or path. Keep JWT secrets in the backend environment.

The API records only a hash of the current refresh token in MongoDB's `authsessions` collection. Confirm `db.authsessions.getIndexes()` includes the `expiresAt` TTL index with `expireAfterSeconds: 0`. Authentication checks expiration independently of TTL cleanup. Rotation changes the token hash while retaining the original deadline. Logout, password changes, privileged role changes, and suspension invalidate prior sessions through the member's session version. An ordinary profile edit does not extend the access token's original expiration.

## Community availability

| Setting | Hide Community | Restore Community |
| --- | --- | --- |
| Frontend build environment | `NEXT_PUBLIC_COMMUNITY_ENABLED=false` | `NEXT_PUBLIC_COMMUNITY_ENABLED=true` |
| API runtime environment | `COMMUNITY_ENABLED=false` | `COMMUNITY_ENABLED=true` |

For a hidden rollout, set both flags and deploy the API before publishing the frontend build. The frontend redirects Community board URLs and article tabs to the localized homepage. The API flag restricts public article and article-comment operations and excludes Community notifications. The admin Community dashboard still supports article previews and moderation.

To restore Community, set the API flag to `true` and restart the API. Then set the frontend flag to `true`, rebuild, and redeploy the frontend. The frontend defaults to hidden when its setting is omitted. The API defaults to enabled when its setting is omitted, so set the runtime flag explicitly for the hidden rollout. Existing Community records are retained and require no migration.

## MongoDB and browser origins

| Backend mode | URI variable | Database | Suggested database user |
|---|---|---|---|
| `development` | `MONGO_DEV` | `gamenix_dev` | `gamenix_dev_app` |
| `staging` | `MONGO_STAGING` | `gamenix_staging` | `gamenix_staging_app` |
| `production` | `MONGO_PROD` | `gamenix_prod` | `gamenix_prod_app` |
| `test` | `MONGO_TEST` | `gamenix_test` | Local disposable replica set for automated tests |

1. In Atlas, choose **Database → Create** and provision a replica-set deployment. Separate clusters are unnecessary for logical isolation. Development and staging can share a nonproduction cluster with database-scoped users. Place production in a separate Atlas project and cluster for operational isolation. A standalone local MongoDB server cannot run the order transactions.
2. In **Security → Database Access**, create each user. Assign the built-in `readWrite` role on that user’s database only. Avoid project-wide database roles. If multiple clusters share a project, restrict users to the relevant cluster. In **Network Access**, allow only the host or approved client addresses that need that environment.
3. Under **Database → Connect → Drivers**, use the connection string for the relevant cluster. Set its database path explicitly, for example `/gamenix_staging` before the query string. Use only the applicable mode’s URI in each deployed environment. Start staging with `NODE_ENV=staging`. Set `PORT_API=3007` and `PORT_BATCH=3008` if using the project’s usual ports.
4. Set `BROWSER_ORIGINS` to comma-separated exact storefront origins. Local defaults are `http://localhost:3000` and `http://127.0.0.1:3000`. Staging and production require explicit HTTPS origins. The reverse proxy should forward WebSocket upgrades over WSS.
5. Run the following in the **staging** database before enabling checkout. These indexes are intentionally managed outside the application. Existing collections should be checked for duplicates before adding a unique index.

```javascript
db.kakaoPayPayments.createIndex({ orderId: 1 }, { unique: true, name: 'kakao_order_unique' })
db.kakaoPayPayments.createIndex({ paymentId: 1 }, { unique: true, name: 'kakao_payment_unique' })
db.kakaoPayPayments.getIndexes()
db.order.getIndexes()
db.members.getIndexes()
db.passwordResets.getIndexes()
```

Checkout derives `order._id` from the buyer ID and checkout key and relies on MongoDB’s unique `_id_` index. Verify the `members` unique indexes for `memberNick`, `memberPhone`, `memberEmail`, and `googleSubject` and the `passwordResets.expiresAt` TTL index (`expireAfterSeconds: 0`) after API initialization. The email and Google indexes apply only to string values. Never build or synchronize indexes on production during acceptance.

To verify separation, connect privately with each environment’s own URI. In `mongosh`, compare `db.getName()` and the cluster in Atlas. Check `db.runCommand({ connectionStatus: 1 }).authInfo.authenticatedUserRoles` for the database scope. A replica set returns `setName` from `db.adminCommand({ hello: 1 })`. A transaction-capable sharded deployment returns `msg: 'isdbgrid'`. A staging credential should receive an authorization error for a read of the production database. The application also rejects missing database names and collisions among its configured URIs before opening a connection.

[Atlas database users](https://www.mongodb.com/docs/atlas/security-add-mongodb-users/) · [MongoDB production transaction considerations](https://www.mongodb.com/docs/manual/core/transactions-production-consideration/)

## PortOne V2 and KakaoPay TEST

1. In the PortOne Korea console, open **결제 연동 → 연동 정보 → 채널 관리 → 테스트**. Select the staging store and create or confirm a **카카오페이** TEST channel. Copy its Channel Key. Under **식별코드 · API Keys → V2 API**, copy the Store ID and provision the V2 API Secret.
2. In **통합 조회 → 통합 결제**, enable the test-transaction filter. Open a KakaoPay test transaction from that exact store and channel and copy **가맹점 거래번호** (the V2 `paymentId`). If the list is empty, generate a test transaction through the merchant’s approved test integration outside Gamenix checkout. Set its ID as `PORTONE_TEST_PROOF_PAYMENT_ID`. The API retrieves this record and requires the configured store, channel key, `TEST` type, and KakaoPay provider before checkout can open.
3. In **결제 연동 → 연동 정보 → 결제알림(Webhook) 관리 → V2 테스트**, set the URL to the staging API’s HTTPS origin plus `/webhooks/portone`. Select JSON and save. Put the TEST signing secret in `PORTONE_WEBHOOK_SECRET`. This is separate from the REST API secret. Check the console’s delivery report and verify a paid and a cancelled delivery using fresh staging orders.
4. Roll out the API first, then build and deploy the storefront with matching public IDs. Test one purchase with the browser closed and a separate full refund before shipment. Confirm the provider state and the local order state, stock, and points before and after retrying. The API disables checkout in production mode.

Local development can use browser return and **Check payment status** with the same verified KakaoPay TEST channel. The webhook signing secret is optional for local browser checkout and required in staging. For a localhost payment interrupted after authorization, reopen the saved order and check its payment status.

| Backend variables | Frontend build variables |
|---|---|
| `PORTONE_V2_API_SECRET`, `PORTONE_STORE_ID`, `PORTONE_CHANNEL_KEY`, `PORTONE_TEST_PROOF_PAYMENT_ID`, `PORTONE_WEBHOOK_SECRET` | `NEXT_PUBLIC_PORTONE_STORE_ID`, `NEXT_PUBLIC_PORTONE_CHANNEL_KEY` |
| `BROWSER_ORIGINS` | `REACT_APP_API_URL`, `REACT_APP_API_GRAPHQL_URL`, `REACT_APP_API_WS` |

[PortOne test payment lookup](https://developers.portone.io/opi/ko/console/guide/payments?v=v2) · [PortOne channel setup](https://developers.portone.io/opi/ko/console/guide/channel-manage?v=v2) · [PortOne V2 webhooks](https://developers.portone.io/opi/ko/integration/webhook/readme-v2?v=v2)

## Registration policies

Publish the storefront's approved Terms of Service and Privacy Policy on HTTPS URLs and configure `AUTH_TERMS_URL`, `AUTH_PRIVACY_URL`, and `AUTH_POLICY_VERSION` on the API. Increase the version when publishing updated policies. The API exposes the document URLs to the signup form and stores the policy version and acceptance timestamp when creating a password or Google account. New registration stays unavailable until all three settings are present. Existing users can still sign in.

## Google OAuth

1. In **Google Cloud Console → Google Auth Platform → Branding**, set the app name to Gamenix365, choose the support and contact emails, and add the verified storefront domain. Set the homepage and published terms and privacy URLs.
2. Under **Audience**, choose External for public customers. While the app is in Testing, add the Google accounts that will exercise staging signup, sign-in, and account linking. Complete Google's publication and verification steps when the console requires them.
3. Under **Clients → Create client**, select **Web application**. In **Authorized JavaScript origins**, add `http://localhost` and `http://localhost:3000` for local development, the exact HTTPS staging origin if used, and the production HTTPS storefront origin on the Hostinger VPS. If the bare domain and `www` both serve the storefront, add both or redirect one to the canonical origin. Use the page's origin, including the scheme and any local port. The GIS popup returns to a JavaScript callback, so leave **Authorized redirect URIs** empty.
4. Set the Web client ID as both backend `GOOGLE_CLIENT_ID` and frontend `NEXT_PUBLIC_GOOGLE_CLIENT_ID`. Restart the API and rebuild the Next.js app. This flow does not require `GOOGLE_CLIENT_SECRET`. Keep the existing `BROWSER_ORIGINS` allowlist and credentialed HTTPS setup. If the VPS applies a CSP or a restrictive COOP header, use Google's documented GIS directives and popup policy.
5. On staging, verify first-time Google signup with the policy consent step, returning sign-in, and connecting Google from **My Profile** with a password before signing in with the linked Google account. Use separate Google accounts for signup and linking.

Existing accounts link from a signed-in profile with the current password and an explicit confirmation. Google identities are looked up by subject. Matching email alone cannot link accounts. The account's email, role, status, and purchase history stay attached to its existing member ID. [Google Web client setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) · [Google ID-token verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)

## SMTP

Verify a sender mailbox or domain in the SMTP provider console. Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `MAIL_FROM` privately on the API. Port 587 uses mandatory STARTTLS. Port 465 uses implicit TLS. The sign-in page shows password recovery only when the API has SMTP settings. Use a mailbox you control to verify delivery on staging. The reset uses a six-digit code followed by a single-use reset token. Resetting the password revokes previous sessions. [Nodemailer SMTP settings](https://nodemailer.com/smtp)

## Archived acceptance tests

The deployment cleanup removed the local test tooling. The pre-cleanup backend checkpoint is `19f405d`. Use that recorded source and a disposable loopback MongoDB replica set if you need to reproduce the acceptance suite. See the [deployment verification report](DEPLOYMENT_REPORT.md) for the recorded results.

## AI shopping assistant

Create a Gemini key for a free-tier project in [Google AI Studio](https://aistudio.google.com/apikey). Paste it after `GEMINI_API_KEY=` in the backend's private `gamenix365/.env`, or set it in the backend host's secret manager. The example file leaves the key blank. Gemini 3.5 Flash-Lite has free-tier standard input and output. [Gemini pricing](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite)

```dotenv
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite
CHATBOT_MAX_TOKENS=200
```

An empty model setting defaults to `gemini-3.5-flash-lite`. The backend sends the key in the Gemini request header and caps output at 200 tokens. It sends up to six recent messages for general advice. Google lists free-tier API content as eligible for use in product improvement. Product recommendations come from read-only catalog queries. [Gemini API reference](https://ai.google.dev/api/generate-content) · [Gemini pricing and data use](https://aistudio.google.com/docs/pricing#gemini-3.5-flash-lite)

1. Start or restart the backend from `gamenix365` with `npm run start:dev`.
2. Set `REACT_APP_API_GRAPHQL_URL=http://localhost:3007/graphql` in the storefront's `gamenix365-next/.env.local`. Run `yarn dev` from the storefront directory.
3. Open the storefront at `http://localhost:3000`, sign in and click the cyan sparkle. Ask “How does delivery work?” to test a Gemini reply. Ask “Gaming mouse under ₩50,000” to test catalog matches.

The per-account limits are five requests in a rolling minute and 30 in a rolling 24-hour window. Limits are held in backend memory and reset when the process restarts. Questions can contain up to 500 characters. With an empty key, the assistant shows a brief offline message.
