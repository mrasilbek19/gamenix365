# Gamenix Backend Agent Instruction

Gamenix is a NestJS GraphQL monorepo migrated from a real estate platform into a multi-shop gaming equipment marketplace and community platform.

## Deployment file restriction

**NEVER modify, delete, rename, regenerate, or restructure `deploy.sh` or `docker-compose.yml` without my explicit permission.**

This restriction applies to all future tasks, including bug fixes, dependency updates, security improvements, deployment preparation, and refactoring.

If an application change requires modifying either deployment file, stop and ask for my permission first.

## Read First

Before changing code, read the current AI handoff docs:

- `docs/ai/BACKEND_MIGRATION.md`
- `docs/ai/DECISIONS.md`
- `docs/ai/COMPLETED_TASKS.md`
- `docs/ai/NEXT_STEPS.md`

Use those files as the source of truth for AI Agent related migration history, accepted decisions, remaining work and validation status.

## Project Shape

- Backend apps are `gamenix-api` and `gamenix-batch`.
- Keep the existing NestJS resolver/service/module pattern based on MVC and DI.
- Keep DTOs, enums, schemas under `apps/gamenix-api/src/libs`.
- Keep shared modules reusable: auth, member, like, view, comment, follow, board article, socket.

## Domain Rules

- Use Gamenix/product terminology for the main catalog entity.
- Do not reintroduce property or real-estate fields.
- Use `MemberType.USER`, `MemberType.SHOP` and `MemberType.ADMIN`.
- Product ownership belongs to `MemberType.SHOP`.
- Product enum values are:
  - `productType`: `KEYBOARD`, `MOUSE`, `MONITOR`, `AUDIO`, `CHAIR`, `DESK`, `CONTROLLER`, `ACCESSORY`, `GPU`, `GAMING_PHONE`
- Support multiple independent shops selling gaming equipment.
- Each order can contain multiple products, but all products must belong to the same shop.
- Shops can organize tournaments and giveaways.
- Users can register for events, interact with shops, and participate in the gaming community.
- Preserve existing community functionality including articles, comments, likes, views, and follows.
- Use NestJS WebSockets for real-time communication.

## Nestar style

Use direct resolver or controller, service, and model calls. Share repeated logic where it removes real duplication. Keep authorization, transaction boundaries, and compatibility checks with the feature that needs them.

- Work directly on `modification`. Create another branch only with the user's permission.
- Follow Nestar's naming and match adjacent code. Keep imports, properties, declarations and methods in their existing order.
- Use single quotes in JavaScript and TypeScript, semicolons, trailing commas where supported and a 120-column formatting target.
- Keep comments for domain rules, security and tooling. Avoid comments that restate code and unnecessary abstractions.
- Keep formatting changes separate from behavior changes. Preserve rendered JSX text, literal values, GraphQL selections and stylesheet order. Format only the files relevant to a feature.
- The formatter uses tabs displayed at two columns by default. Nestar services, resolvers and the related DTO families use four spaces. Most app and feature modules, controllers and bootstrap files use two spaces. Database modules and the Member model use four spaces. Match the repo's Prettier overrides for these file families.
- Keep decorators above the declarations they describe. Separate methods with one blank line. Use the existing formatter for presentation and ESLint without `--fix` for diagnostics.

## Workflow

1. Analyze before editing.
2. Keep changes small and consistent with existing project patterns.
3. Do not remove working logic unless it is replaced safely.
4. Update `docs/ai/COMPLETED_TASKS.md` after major completed work.
5. Add or update focused tests when behavior changes.

## Validation

Use these checks for backend work:

```bash
npx tsc -p apps/gamenix-api/tsconfig.app.json --noEmit
npx tsc -p apps/gamenix-batch/tsconfig.app.json --noEmit
npm run build
```

`npm run lint` runs ESLint with `--fix`, so use it only when file rewriting is acceptable!
