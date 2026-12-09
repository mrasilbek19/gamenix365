# Local and private authentication testing

Use a disposable database and test accounts for HTTP testing. Set the browser-visible addresses, including the storefront port. Local Docker uses `http://localhost:4000` for the storefront and `http://localhost:4001` for the API. To reach a loopback stack on a VPS, forward the two ports over SSH and keep the browser URLs on `localhost`.

For an isolated API on a private LAN, build it on Node.js 20.10.0 and run the compiled process directly. The normal Docker production startup sets `NODE_ENV=production`. Private LAN HTTP authentication uses the regular test environment instead.

```dotenv
NODE_ENV=test
HOST_API=0.0.0.0
PORT_API=4001
MONGO_TEST=<disposable-mongodb-uri-with-a-database-name>
BROWSER_ORIGINS=http://192.168.1.10:4000
SECRET_TOKEN=<unique-test-access-secret>
REFRESH_SECRET_TOKEN=<different-test-refresh-secret>
AUTH_ALLOW_REGISTRATION_WITHOUT_POLICIES=true
UPLOADS_DIR=<absolute-test-uploads-directory>
```

Load those values into the process environment. The API skips the backend `.env` file in test mode. With Node.js 20.10.0, run the backend build and start it with `node dist/apps/gamenix-api/main.js`. Use the same private IP for the storefront and API to keep browser cookie requests same-site.

Build the storefront with `REACT_APP_API_URL=http://192.168.1.10:4001`, then run `yarn start --hostname 0.0.0.0 --port 4000`. The GraphQL and socket addresses are derived from the base URL. Use firewall rules to keep both listeners on the private network. HTTP exposes credentials and session traffic to the network, so use test accounts only. Keep production authentication on HTTPS.
