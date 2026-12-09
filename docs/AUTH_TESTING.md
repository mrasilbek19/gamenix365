# Private VPS authentication testing

The public HTTP storefront is for browsing. To test signup, sign-in, session refresh, and authenticated WebSockets, use a separate stack bound to the VPS loopback interface and access it through SSH. The API runs in production mode on Node.js 20.10.0, with the normal secure cookies and a disposable MongoDB. Use only credentials you can discard.

## Start the isolated stack on the VPS

Update the backend and storefront checkouts first. Substitute their paths below. The commands build copies from Git, so private environment files, existing builds, and uploads are left out.

```bash
set -eu
test_root=$(mktemp -d)
mkdir "$test_root/api" "$test_root/web"
git -C /path/to/gamenix365 archive HEAD | tar -x -C "$test_root/api"
git -C /path/to/gamenix365-next archive HEAD | tar -x -C "$test_root/web"

docker run --rm -v "$test_root/api:/app" -w /app node:20.10.0 \
  sh -ec 'npm ci --engine-strict && npm run build'
docker run --rm -v "$test_root/web:/app" -w /app \
  -e REACT_APP_API_URL=http://localhost:4401 \
  -e REACT_APP_API_GRAPHQL_URL=http://localhost:4401/graphql \
  -e REACT_APP_API_WS=ws://localhost:4401 \
  -e NEXT_PUBLIC_COMMUNITY_ENABLED=false \
  node:20.10.0 sh -ec 'corepack yarn install --frozen-lockfile && corepack yarn build'

docker network create gamenix-auth-test
docker run -d --name gamenix-auth-test-mongo --network gamenix-auth-test \
  mongo:8.0 mongod --replSet authTest --bind_ip_all
until docker exec gamenix-auth-test-mongo mongosh --quiet --eval 'db.adminCommand({ping:1})' >/dev/null 2>&1; do sleep 1; done
docker exec gamenix-auth-test-mongo mongosh --quiet --eval \
  'rs.initiate({_id:"authTest",members:[{_id:0,host:"gamenix-auth-test-mongo:27017"}]})'
until docker exec gamenix-auth-test-mongo mongosh --quiet --eval 'db.hello().isWritablePrimary' | grep -qx true; do sleep 1; done

export SECRET_TOKEN=$(openssl rand -hex 32)
export REFRESH_SECRET_TOKEN=$(openssl rand -hex 32)
docker run -d --name gamenix-auth-test-api --network gamenix-auth-test \
  -p 127.0.0.1:4401:3007 -v "$test_root/api:/app:ro" -w /app \
  --tmpfs /test-uploads \
  -e NODE_ENV=production -e GAMENIX_AUTH_TEST_MODE=true \
  -e BROWSER_ORIGINS=http://localhost:4400 \
  -e 'MONGO_TEST=mongodb://gamenix-auth-test-mongo:27017/gamenix_auth_test?replicaSet=authTest' \
  -e HOST_API=0.0.0.0 -e PORT_API=3007 -e UPLOADS_DIR=/test-uploads \
  -e SECRET_TOKEN -e REFRESH_SECRET_TOKEN -e COMMUNITY_ENABLED=false \
  -e AUTH_ALLOW_REGISTRATION_WITHOUT_POLICIES=true \
  node:20.10.0 node dist/apps/gamenix-api/main.js
unset SECRET_TOKEN REFRESH_SECRET_TOKEN

docker run -d --name gamenix-auth-test-web --network gamenix-auth-test \
  -p 127.0.0.1:4400:3000 -v "$test_root/web:/app" -w /app \
  -e REACT_APP_API_URL=http://localhost:4401 \
  -e REACT_APP_API_GRAPHQL_URL=http://localhost:4401/graphql \
  -e REACT_APP_API_WS=ws://localhost:4401 \
  node:20.10.0 corepack yarn start --hostname 0.0.0.0
```

The test API requires `NODE_ENV=production`, `GAMENIX_AUTH_TEST_MODE=true`, one exact loopback `BROWSER_ORIGINS` value, a fresh `MONGO_TEST` database named `gamenix_auth_test`, two distinct JWT secrets, and an absolute writable `UPLOADS_DIR`. Leave other MongoDB variables, `GAMENIX_ALLOW_HTTP_ORIGINS`, and `LOCAL_DOCKER_ORIGIN` unset in this stack. The signup flag above is for disposable accounts in this stack only.

## Connect from your computer

```bash
ssh -NT -o ExitOnForwardFailure=yes \
  -L 127.0.0.1:4400:127.0.0.1:4400 \
  -L 127.0.0.1:4401:127.0.0.1:4401 \
  YOUR_SSH_USER@189.31.45.139
```

Open `http://localhost:4400/account/join` in a separate Chrome profile. Use `localhost` for the storefront, API, and socket so the browser can use the same-site Secure refresh cookie. Use the IP-based storefront for anonymous browsing and HTTPS for real sign-in. Google sign-in, email recovery, and payments need their own configured test services.

Stop and remove the disposable stack on the VPS when you finish. This deletes the fixture database.

```bash
docker rm -fv gamenix-auth-test-web gamenix-auth-test-api gamenix-auth-test-mongo
docker network rm gamenix-auth-test
```
