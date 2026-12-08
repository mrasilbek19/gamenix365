# Gamenix365 deployment verification

**December 8, 2026 · 80% ready (8 of 10 checks) · NOT READY FOR DEPLOYMENT**

The two local `modification` branches are prepared. Public release is blocked by high-severity production dependency advisories and verification on the destination VPS. No code was pushed and no deployment ran.

## Cleanup

| Measure | Backend | Storefront |
| --- | ---: | ---: |
| Tracked files deleted | 26 | 23 |
| Generated files deleted locally | 11 | 406 |
| Test specifications deleted | 20 | 0 |
| Standalone test and regression scripts deleted | 1 | 8 |
| Tracked source and asset size before → after, rounded | 1.92 → 1.50 MB | 80.84 → 80.68 MB |
| Local directory size before → after, rounded | 796 → 356 MiB | 2.9 → 1.6 GiB |
| Direct production dependencies before → after | 25 → 24 | 35 → 29 |
| Direct development dependencies before → after | 23 → 17 | 16 → 9 |

The cleanup deleted 466 files in total, including 49 tracked files and 417 generated files. The local directory sizes include Git history, installed dependencies and ignored local files. About 439 MiB of private migration backups were moved outside the project tree to `gamenix365-private-archive-2026-12-08/backend-migration-backups` in a private directory. Existing member, product and event uploads stayed in place. The two recoverable checkpoints are `19f405d` for the backend and `16c1991` for the storefront. Run `git diff --name-status --diff-filter=D <checkpoint> HEAD` in each repository to list the tracked deletions.

- Backend removed the unused request-logging interceptor, development-only currency audit and acceptance scripts, Jest configuration, obsolete prompt notes and routine debug output. Removed direct dependencies are `uuid`, `@nestjs/testing`, `@types/jest`, `@types/supertest`, `jest`, `supertest` and `ts-jest`. [Remaining backend dependencies](../package.json)
- Storefront removed unused type definitions and a utility, superseded development reports, the old changelog generator, regression scripts and routine debug output. Removed direct dependencies are `@mui/styles`, `@toast-ui/editor-plugin-color-syntax`, `@toast-ui/editor-plugin-table-merged-cell`, `assert`, `numeral`, `styled-components`, `view`, `@types/assert`, `@types/axios`, `@types/numeral`, `@types/styled-components`, `babel-plugin-import`, `babel-plugin-styled-components` and `standard-version`. Added `prop-types` for an existing component's peer dependency. The remaining storefront dependencies are listed in `gamenix365-next/package.json`.
- Kept the Pages Router, Material UI, Apollo, SCSS, Nestar module structure and Community implementation. Retained GraphQL operations, selectors and images where runtime, route, administrative or database references could still use them.

## Build and runtime results

| Check | Result |
| --- | --- |
| Tests before deletion | 393 backend tests in 18 suites passed, with zero skipped. All 8 storefront regression scripts passed. Database-backed marketplace acceptance passed with fixture PortOne responses. |
| Clean lockfile installs | `npm ci` and `yarn install --frozen-lockfile --non-interactive --check-files` passed in isolated copies using Node 22.23.5, npm 10.8.2 and Yarn 1.22.22. |
| Production builds | `npm run build`, `npm run build -- gamenix-batch`, and `yarn build` passed. Both NestJS application TypeScript checks passed. Next.js reported roughly 139 kB of data for several pages, above its 128 kB warning threshold. Yarn reported existing peer version warnings. |
| Local production startup | PM2 ran the compiled API, batch and Next.js server with an isolated MongoDB replica set and a local TLS reverse proxy. Both HTTP and WebSocket flows responded. |
| Production GraphQL and authorization | Registration, login, shop and admin role checks, profile updates, member/product/event image uploads, product creation and review submission, order creation and buyer order history, and Community and production payment restrictions passed. Allowed and rejected origins were checked across HTTP and WebSockets. Missing Gemini credentials returned the expected unavailable message. |
| Browser | Chrome at 1440px and 390px exercised the catalog category filter and loaded the home page, product and review, cart, checkout, My Orders, tracking, shop profile, account profile, event list and giveaway detail, and shopping assistant. SHOP product and event management and ADMIN Community moderation routes loaded. The API also verified giveaway creation, ADMIN approval and buyer registration. |
| Persistent storage | A fixture upload was served byte-for-byte over HTTPS after restarting the API through PM2. The production release plan stores uploads outside versioned releases. |

The test database and fixtures were disposable. Real PortOne charges, real Gemini requests, Google sign-in, SMTP delivery and production MongoDB connectivity were outside local verification. The staging payment checks covered verification, failure handling and routing without live charges.

## Security review

Production uses exact HTTPS browser origins, loopback process listeners, and environment-supplied database settings. JWT and role restrictions, ownership, upload validation, HTTP/upload size limits, and chatbot rate and token limits remain in place. The API disables GraphQL introspection and Playground in production, requires a strong-length JWT secret, and returns generic unexpected-error and invalid-input messages while preserving expected application errors. Runtime credentials remain in ignored environment files.

| Audit scope | Before | Final |
| --- | --- | --- |
| Backend production | 34 total, 2 critical, 19 high | 28 total, 0 critical, 16 high |
| Storefront production | 137 total, 9 critical, 53 high | 47 total, 0 critical, 15 high |
| Backend including development tooling | | 53 total, 0 critical, 28 high |
| Storefront including development tooling | | 100 total, 0 critical, 49 high |

Next.js moved from 14.2.0 to 15.5.29. Targeted fixes also updated Swiper, Axios, js-cookie, Mongoose, Nodemailer, ws and selected transitive packages including cross-spawn. Remaining production advisories involve the Apollo/Nest GraphQL and upload stack and the storefront editor and its dependencies. Fixes to those packages need coordinated upgrades and regression checks for uploads, GraphQL operations and editor moderation.

## Configuration and release gates

- Backend production requires `MONGO_PROD`, `SECRET_TOKEN`, `REFRESH_SECRET_TOKEN`, `BROWSER_ORIGINS` and an absolute writable `UPLOADS_DIR`. The template pins the loopback hosts and ports and sets `COMMUNITY_ENABLED=false`.
- Storefront production needs `REACT_APP_API_URL`, `REACT_APP_API_GRAPHQL_URL`, and `REACT_APP_API_WS` at build time, with `NEXT_PUBLIC_COMMUNITY_ENABLED=false`. Configure Google client IDs, SMTP or Gemini only for services in use. Keep PortOne credentials in isolated test staging and production payment execution disabled. [Environment variable reference](ENVIRONMENT_SETUP.md)
- Hostinger files are `DEPLOYMENT.md`, `deploy/nginx.conf`, `ecosystem.config.js`, and `.env.production.example` in both repositories. The guide covers provisioning, DNS and HTTPS, persistent uploads, process and log management, release updates and rollback. [Manual Hostinger deployment guide](../DEPLOYMENT.md)

The score gives equal weight to ten checks. Eight passed: recoverable cleanup, environment templates, persistent upload verification, clean installs, three production builds, PM2 startup, local browser and API smoke tests, and deployment artifacts. The two open checks are production dependency remediation and destination VPS verification. The latter covers Nginx syntax and proxy behavior, DNS, certificate issuance and renewal, MongoDB access and backups, upload import and restoration, and restart and rollback on Ubuntu.
