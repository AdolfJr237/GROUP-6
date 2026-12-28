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

In this project, `src/main.ts` creates the app, applies `configureApp()` from `src/app.setup.ts` (the `/api` prefix, validation, the error filter and Swagger, shared with the e2e tests) and listens on `PORT` (4000 by default). `src/app.module.ts` is the root module that imports the others, and `src/health` exposes liveness and readiness checks used by Docker. Unit tests sit beside the code as `*.spec.ts`. e2e tests are `test/*.e2e-spec.ts`, and their shared helpers are in `test/support/`. Vitest runs them: `pnpm test` and `pnpm test:e2e` in `apps/api`, or `pnpm --filter @inventory/api test` and `pnpm --filter @inventory/api test:e2e` from the repo root.

When a task says how to test, follow it. When it says nothing, cover the behaviour you change with focused tests rather than adding broad e2e suites.

## Database

`src/database/database.module.ts` owns the `pg` pool (`PG_POOL`) and registers Drizzle on it through `@nestjs/drizzle`. Inject the database with `@InjectDrizzle()` and type it as `Database` from `src/database/database.types.ts`; a service that takes part in a caller's transaction accepts a `Transaction` parameter. Tables live in `src/database/schema/` and are exported from its `index.ts`. Drizzle maps camelCase keys to snake_case columns through `casing: 'snake_case'`, set in both `createDatabase()` and `drizzle.config.ts`, which must stay the same. Write schema keys in camelCase and never pass a column name: `unitPrice: bigint({ mode: 'number' })` becomes `unit_price`. Raw `sql` templates are not mapped, so they spell columns in snake_case. Migrations are generated with `pnpm db:generate --name <name>`, never written by hand, and applied only by `pnpm db:migrate` (`pnpm docker:db:migrate` from the repo root for the Docker stack).

`vitest.config.e2e.ts` points every e2e run at `<database>_test` on the same server, never the dev database. e2e tests call `useTestApp()` from `test/support/test-app.ts`, which refuses to start when the app's `DATABASE_URL` does not name a `_test` database, and injects an open transaction as the Drizzle database, rolled back after each test. `useTestApp({ imports, providers, overrides })` adds test only modules and swaps providers, for example a pool that fails. e2e files run one at a time (`fileParallelism: false`), because they share the scratch database and would block on each other's locks.

`db.transaction()` inside the app becomes a savepoint. Inside a `db.transaction()` callback use only `tx`, never `this.db`: the harness cannot catch that mistake, because in tests `this.db` is the same transaction, while in production it runs on another connection and can deadlock or lose atomicity. Transaction options such as `isolationLevel` or `accessMode` are ignored inside the test transaction, because a nested `transaction()` takes no options. Within one test, send requests one at a time, because everything shares one connection. A statement that fails outside `db.transaction()` aborts the test transaction, so later queries in that test fail too. Queries made directly on `PG_POOL` are outside the test transaction.

## API conventions

Every endpoint follows these. `configureApp()` in `src/app.setup.ts` wires the prefix, the pipe, the filter and Swagger for both `main.ts` and the e2e tests, so never set them anywhere else.

**Paths and bodies.** Every route is under `/api` and JSON keys are camelCase. A single record comes back as the object itself. Create answers 201, read and update 200, and an answer with no body 204.

**Values.**

- IDs are UUID v7 from Postgres. Every id path parameter is validated with `uuid()`, which needs a real version and variant digit.
- Money is an integer in the currency's minor units, stored as bigint: `unitPrice: 1250` means 12.50. Quantities are integers. `nonNegativeInt()` stops at `MAX_INT4` (2,147,483,647) by default, which fits an `integer` column; bigint money uses `nonNegativeInt({ max: Number.MAX_SAFE_INTEGER })`. `queryInt()` has the same default.
- Date only values are `YYYY-MM-DD` strings, validated with `dateOnly()` (2026-02-30 is rejected) and kept as strings, never turned into a `Date`. Date times are ISO 8601 in UTC.
- Missing text or dates come back as `""`, and numbers are never empty. No `null` in responses or in Swagger examples.

**Validation.** `RequestValidationPipe`, a global `StandardSchemaValidationPipe`, validates every parameter that declares a Zod schema. A parameter without a schema is not validated, so every body, query and path parameter declares one. A failure answers 422 `E_VALIDATION` with one `{ "field", "message" }` per problem in `details`; `field` is the dotted path (`lines.0.productId`), or the parameter name for `@Param('id', { schema })`.

- Shared schemas live in `src/common/validation`: `paginationQuery`, `uuid()`, `dateOnly()`, `nonNegativeInt({ max })`, `requiredText(maxLength)` and `queryInt({ min, max })`. They also reject what Postgres would refuse with a 500: `requiredText()` refuses the `\u0000` character and `dateOnly()` the year 0000.
- Bodies and queries are `z.strictObject`, so an unknown key answers 422.
- Every array in a request schema takes a `.max()`. `details` stops after 50 entries and then ends with `{ "field": "", "message": "Further validation errors were omitted" }`.
- Query values are strings. Never use `z.coerce.number()`, which turns `?limit=` into 0. Use `queryInt()`, which rejects blanks.
- A module keeps its request schemas in `<module>.validator.ts` and its response schemas and types in `<module>.types.ts`, and re-exports both from its `index.ts`. That barrel never exports the module, controller or service, so the controller imports from it without an import cycle, and `AppModule` imports `<module>.module.js` directly.
- The validated body or query is named `payload`. A path parameter keeps its own name.

```ts
// suppliers/suppliers.validator.ts
export const listSuppliersQuery = paginationQuery.extend({ search: requiredText(100).optional() });
export type ListSuppliersQuery = z.output<typeof listSuppliersQuery>;

// suppliers/suppliers.controller.ts
import { listSuppliersQuery, type ListSuppliersQuery } from './index.js';

@Get()
list(@Query({ schema: listSuppliersQuery }) payload: ListSuppliersQuery) {
  return this.suppliers.list(payload);
}

@Get(':id')
get(@Param('id', { schema: uuid() }) id: string) {
  return this.suppliers.get(id);
}
```

**Lists.** Lists take `?page=1&limit=20`. `limit` is 1 to 100 and defaults to 20; `page` is 1 to 1,000,000 and defaults to 1, so the offset `(page - 1) * limit` stays an exact integer below 100 million. Ordering, limit, offset and the total count run in SQL, with `pageOffset(payload)` for the offset. Postgres returns `count(*)` as a string, so count with `db.$count()` or `count(*)::int`. `toPaginated(rows, total, payload)` builds `{ "data": [...], "meta": { "page", "limit", "total" } }`. A page past the end answers 200 with an empty list and the real total.

**Errors.** Every error answers `{ "statusCode", "code", "message", "details" }`, and `details` is always an array. `ApiExceptionFilter` builds it.

- Throw `new AppException(code, { message, details })`; both options are optional and the status comes from the code. `src/common/errors/error-codes.ts` holds the closed list with each code's status, default message and Swagger description, in maps typed `Record<ErrorCode, ...>`, so a code missing from one does not compile. Domain codes such as `E_INSUFFICIENT_STOCK` are added there.
- Nest's built in exceptions (an unknown route, a malformed JSON body, guards, the throttler) keep their status and get that status's code and fixed message. Their own message is dropped. `E_BAD_REQUEST` also covers 413 and 415 from the body parser, which keep those statuses.
- Anything else, database and driver errors included, answers 500 `E_INTERNAL` with fixed text. The filter logs the error with its stack, the method and the path, never the query string or the body.
- Another business's record answers 404 `E_NOT_FOUND`, never 403.

**The health exception.** Agreed with the founder: `GET /api/health` answers `{ "status": "ok", "database": "up" }`, or 503 `{ "status": "error", "database": "down" }` when the database does not answer, because the web status card reads both fields even on a 503. The controller sets that 503 itself instead of throwing, so the filter never sees it. `GET /api/health/live`, the Docker healthcheck, answers `{ "status": "ok" }`. No other endpoint answers errors outside the error shape.

**Swagger.** The UI is at `/api/docs` and the JSON at `/api/docs-json`. `SWAGGER_ENABLED` turns both on or off; when it is unset they are on, except with `NODE_ENV=production`. Swagger reads the same Zod schemas as the pipe.

- Every endpoint has `@ApiOperation` with a summary and a description, and one response with an example per status. No example contains `null`.
- Response bodies use `standardSchema` with a Zod schema named through `.meta({ id })`.
- Errors use `@ApiErrorResponses('E_UNAUTHENTICATED', 'E_NOT_FOUND', 'E_VALIDATION')`. 500 is already documented on every route. Lists use `@ApiPaginatedResponse({ description, item, example })`.
- The default `E_VALIDATION` example names `limit`, which only fits list routes. Every other route passes its own field in the object form: `@ApiErrorResponses({ code: 'E_VALIDATION', details: [{ field: 'name', message: 'Must not be blank' }] })`. The same form sets a route specific `message`.
- Routes that need a token add `@ApiBearerAuth()`; the scheme is registered as `bearer`.
- `src/health/health.controller.ts` is the reference. `test/swagger.e2e-spec.ts` builds the whole document and fails on any `null`.
