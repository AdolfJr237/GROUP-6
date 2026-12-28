# AGENTS.md

## NestJS

This app's version of NestJS is likely newer than what you know. https://docs.nestjs.com/llms.txt indexes its documentation, with a markdown page per chapter.

The official NestJS agent skills are installed with `npx @nestjs/skills add --agent all`, which also updates them: the mistakes agents make in Nest apps, with recipes checked on the released packages. An agent loads a skill when a task matches it.

Nest has first-party packages for these, so check them before adding another library or writing your own:

- Databases: [`@nestjs/typeorm`](https://docs.nestjs.com/data/typeorm.md), [`@nestjs/drizzle`](https://docs.nestjs.com/data/drizzle.md), [`@nestjs/mongoose`](https://docs.nestjs.com/data/mongodb.md), [`@nestjs/sequelize`](https://docs.nestjs.com/data/sequelize.md).
- OpenAPI: [`@nestjs/swagger`](https://docs.nestjs.com/openapi/introduction.md). GraphQL: [`@nestjs/graphql`](https://docs.nestjs.com/graphql/quick-start.md). WebSockets: [`@nestjs/websockets`](https://docs.nestjs.com/websockets/gateways.md). Microservices: [`@nestjs/microservices`](https://docs.nestjs.com/microservices/basics.md).
- Sign-in: [`@nestjs/authentication`](https://docs.nestjs.com/security/authentication.md). Permissions: [`@nestjs/authorization`](https://docs.nestjs.com/security/authorization.md). Rate limiting: [`@nestjs/throttler`](https://docs.nestjs.com/security/rate-limiting.md).
- Configuration: [`@nestjs/config`](https://docs.nestjs.com/application/configuration.md). Caching: [`@nestjs/cache-manager`](https://docs.nestjs.com/data/caching.md). Health checks: [`@nestjs/terminus`](https://docs.nestjs.com/reliability/terminus.md). Events inside the app: [`@nestjs/event-emitter`](https://docs.nestjs.com/application/events.md).
- Email: [`@nestjs/mail`](https://docs.nestjs.com/application/mail.md). Files, S3 included: [`@nestjs/storage`](https://docs.nestjs.com/application/file-storage.md). Translations: [`@nestjs/i18n`](https://docs.nestjs.com/application/i18n.md).
- Retries, timeouts and circuit breakers: [`@nestjs/resilience`](https://docs.nestjs.com/reliability/resilience.md).
- Idempotency keys: [`@nestjs/idempotency`](https://docs.nestjs.com/reliability/idempotency.md). Transactional outbox: [`@nestjs/outbox`](https://docs.nestjs.com/reliability/outbox.md). Sending and receiving webhooks: [`@nestjs/webhooks`](https://docs.nestjs.com/http/webhooks.md).
- Queues: [`@nestjs/bullmq`](https://docs.nestjs.com/application/queues.md). Scheduled jobs: [`@nestjs/schedule`](https://docs.nestjs.com/application/task-scheduling.md).
- Running a scheduled job on one instance, and locks: [`@nestjs/locks`](https://docs.nestjs.com/reliability/locks.md). Processes that take days: [`@nestjs/workflows`](https://docs.nestjs.com/reliability/workflows.md).
- Language models, tools and agents: [`@nestjs/ai`](https://docs.nestjs.com/ai/overview.md). MCP servers: [`@nestjs/mcp`](https://docs.nestjs.com/mcp/overview.md).

Validation works with Zod, Valibot, ArkType or any other Standard Schema library, with no classes or decorator metadata: `StandardSchemaValidationPipe` with `@Body({ schema })` or `@Param('id', { schema })` (https://docs.nestjs.com/application/validation.md). `class-validator` still works, through `ValidationPipe`.

`NodeAdapter` from `@nestjs/platform-node` is the fastest HTTP adapter, ahead of Fastify (https://docs.nestjs.com/http/performance.md).

A route handler can return a web `Response`, a `ReadableStream` or an async generator, and Nest streams it as it's produced (https://docs.nestjs.com/http/streaming-responses.md).

Nest's packages are ESM only, and this project is ESM too: relative imports end in `.js`, `__dirname` doesn't exist (use `import.meta.dirname`), and tests run on Vitest, so mocks are `vi.fn()`, not `jest.fn()`.

In this project, `src/main.ts` creates the app and listens on `PORT` (4000 by default) under the `/api` prefix, `src/app.module.ts` is the root module that imports the others, and `src/health` exposes liveness and readiness checks used by Docker. Unit tests sit beside the code as `*.spec.ts`. e2e tests are `test/*.e2e-spec.ts`, and their shared helpers are in `test/support/`. Vitest runs them: `pnpm test` and `pnpm test:e2e` in `apps/api`, or `pnpm --filter @inventory/api test` and `pnpm --filter @inventory/api test:e2e` from the repo root.

When a task says how to test, follow it. When it says nothing, cover the behaviour you change with focused tests rather than adding broad e2e suites.

## Database

`src/database/database.module.ts` owns the `pg` pool (`PG_POOL`) and registers Drizzle on it through `@nestjs/drizzle`. Inject the database with `@InjectDrizzle()` and type it as `Database` from `src/database/database.types.ts`; a service that takes part in a caller's transaction accepts a `Transaction` parameter. Tables live in `src/database/schema/` and are exported from its `index.ts`. Migrations are generated with `pnpm db:generate --name <name>`, never written by hand, and applied only by `pnpm db:migrate` (`pnpm docker:db:migrate` from the repo root for the Docker stack).

`vitest.config.e2e.ts` points every e2e run at `<database>_test` on the same server, never the dev database. e2e tests call `useTestApp()` from `test/support/test-app.ts`, which refuses to start when the app's `DATABASE_URL` does not name a `_test` database, and injects an open transaction as the Drizzle database, rolled back after each test. e2e files run one at a time (`fileParallelism: false`), because they share the scratch database and would block on each other's locks.

`db.transaction()` inside the app becomes a savepoint. Inside a `db.transaction()` callback use only `tx`, never `this.db`: the harness cannot catch that mistake, because in tests `this.db` is the same transaction, while in production it runs on another connection and can deadlock or lose atomicity. Transaction options such as `isolationLevel` or `accessMode` are ignored inside the test transaction, because a nested `transaction()` takes no options. Within one test, send requests one at a time, because everything shares one connection. A statement that fails outside `db.transaction()` aborts the test transaction, so later queries in that test fail too. Queries made directly on `PG_POOL` are outside the test transaction.

