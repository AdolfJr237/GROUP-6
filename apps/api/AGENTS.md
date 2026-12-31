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

In this project, `src/main.ts` creates the app, applies `configureApp()` from `src/app.setup.ts` (the `/api` prefix, validation, the error filter, Swagger, CORS, the CSRF check and the trusted proxy count, shared with the e2e tests) and listens on `PORT` (4000 by default). `src/app.module.ts` is the root module that imports the others, and `src/health` exposes liveness and readiness checks used by Docker. Unit tests sit beside the code as `*.spec.ts`. e2e tests are `test/*.e2e-spec.ts`, and their shared helpers are in `test/support/`. Vitest runs them: `pnpm test` and `pnpm test:e2e` in `apps/api`, or `pnpm --filter @inventory/api test` and `pnpm --filter @inventory/api test:e2e` from the repo root.

When a task says how to test, follow it. When it says nothing, cover the behaviour you change with focused tests rather than adding broad e2e suites.

## Database

`src/database/database.module.ts` owns the `pg` pool (`PG_POOL`) and registers Drizzle on it through `@nestjs/drizzle`. Inject the database with `@InjectDrizzle()` and type it as `Database` from `src/database/database.types.ts`; a service that takes part in a caller's transaction accepts a `Transaction` parameter. Tables live in `src/database/schema/` and are exported from its `index.ts`. Drizzle maps camelCase keys to snake_case columns through `casing: 'snake_case'`, set in both `createDatabase()` and `drizzle.config.ts`, which must stay the same. Write schema keys in camelCase and never pass a column name: `unitPrice: bigint({ mode: 'number' })` becomes `unit_price`. Raw `sql` templates are not mapped, so they spell columns in snake_case. Migrations are generated with `pnpm db:generate --name <name>`, never written by hand, and applied only by `pnpm db:migrate` (`pnpm docker:db:migrate` from the repo root for the dev Docker stack).

A name that must be unique within a business, ignoring case, goes through `uniqueName(maxLength)` in its request schema, which applies Unicode NFC, turns every run of whitespace (U+0085 included, which `\s` misses) into one space and trims, so two names that look the same are stored the same. It also gets a unique index on the business id and the lowercased name, named `<table>_business_id_name_unique`, as `units` does: ``uniqueIndex('units_business_id_name_unique').on(table.businessId, sql`lower(${table.name})`)``. It leads with `business_id`, so it also serves the business's own queries without a second index. The write maps its violation to 409 `E_NAME_TAKEN` with `isUniqueViolation()` from `src/database/database-errors.ts`, with no SELECT first, so two requests at once get the same answer as two in a row. A deactivated record keeps its name. `drizzle-kit` writes a value bound in a check constraint as `$1`, so a check built from constants writes them into the SQL with ``sql`...`.inlineParams()``, as `businesses_expiry_warning_days_range` does. Never use `sql.raw` for it, because it quotes nothing.

A row that points at a record of the same business carries the business id in its foreign key, so the database itself refuses a link to another business's record. `products` references units, categories and suppliers through composite keys such as `(business_id, unit_id)` to `units (business_id, id)`, written with `foreignKey({ name, columns, foreignColumns })`, and the referenced table gets `unique('<table>_business_id_id_unique').on(table.businessId, table.id)`. Name the key yourself when the default would pass Postgres's 63 characters. The service still checks every reference in its own scoped query; the key is defence in depth. `drizzle-kit` writes a new table's foreign keys before the constraints it adds to existing tables, so a unique constraint that a new table's key needs goes into a migration of its own first, as 0009 does for 0010. Read every generated migration before it runs.

A record that products use, a unit or a category, cannot be deactivated while any product, active or deactivated, points at it: 409 `E_IN_USE`. Two rules keep that true when writes overlap. The deactivate runs in one `db.transaction()`: `UPDATE ... SET is_active = false WHERE id = $1 AND business_id = $2 AND is_active RETURNING`, then `SELECT 1 FROM products WHERE business_id = $1 AND unit_id = $2 LIMIT 1`, and it throws `E_IN_USE` when a row comes back, so the update rolls back. A record that is already inactive is read back as stored with 200, and activate has no check. A product write reads each unit, category and supplier it references inside its transaction with `SELECT id FROM <table> WHERE id = $1 AND business_id = $2 AND is_active FOR SHARE`, and answers 422 on that field when no row comes back. `FOR SHARE` is needed because the foreign key's own `FOR KEY SHARE` does not conflict with the deactivate's `FOR NO KEY UPDATE`. A product saved at the same moment as a deactivate then either waits and sees the record inactive (422), or commits first and the deactivate sees it (409). Any new record that rows depend on in the same way follows both rules.

A product's unit cannot change once the product has any batch, even an empty one, because every stored quantity of it was counted in that unit: 409 `E_PRODUCT_HAS_STOCK`. The PATCH follows the deactivate rule above. It updates the row with `RETURNING old.unit_id`, which needs Postgres 18, so it reads the unit it replaced from the row its own update locked and no other write can slip in between. Then, when the unit changed, it runs `SELECT 1 FROM batches WHERE business_id = $1 AND product_id = $2 LIMIT 1` in the same transaction and throws when a row comes back, so the update rolls back. Sending the current unit is not a change. A receipt reads its product with `FOR SHARE` inside its transaction, so either the unit change commits first and the receipt counts in the new unit, or the receipt commits first and the unit change answers 409.

`stock_movements` is the stock ledger, and it is append only: code inserts rows and never updates or deletes them. Every write that changes a batch's `quantity_remaining`, or creates a batch, inserts one movement in the same transaction, with a signed quantity (positive for stock in, negative for stock out), the batch, the product and the user from the token, so a batch's movements always add up to its remaining quantity. A correction is a new `adjustment` row, never an edit of an old one. The type is the `stock_movement_type` enum: `receipt`, `adjustment` and `sale`.

`vitest.config.e2e.ts` points every e2e run at `<database>_test` on the same server, never the dev database, and pins the token lifetimes, `TRUST_PROXY_HOPS`, `CORS_ORIGIN` and `SWAGGER_ENABLED`, so a developer's `apps/api/.env` cannot change what the tests expect. e2e tests call `useTestApp()` from `test/support/test-app.ts`, which refuses to start when the app's `DATABASE_URL` does not name a `_test` database, and injects an open transaction as the Drizzle database, rolled back after each test. `useTestApp({ imports, providers, overrides })` adds test only modules and swaps providers, for example a pool that fails. e2e files run one at a time (`fileParallelism: false`), because they share the scratch database and would block on each other's locks.

`db.transaction()` inside the app becomes a savepoint. Inside a `db.transaction()` callback use only `tx`, never `this.db`: the harness cannot catch that mistake, because in tests `this.db` is the same transaction, while in production it runs on another connection and can deadlock or lose atomicity. Transaction options such as `isolationLevel` or `accessMode` are ignored inside the test transaction, because a nested `transaction()` takes no options. Within one test, send requests one at a time, because everything shares one connection. A statement that fails outside `db.transaction()` aborts the test transaction, so later queries in that test fail too. Queries made directly on `PG_POOL` are outside the test transaction.

Concurrency tests cannot use `useTestApp()`, because it runs each test on one connection inside a transaction that is rolled back. They use `useRealDatabase(cleanUp)` from `test/support/real-pool.ts`, which opens its own pool on the same `_test` database and exposes it as `pool`, beside `db`, for a test that wraps connections. It refuses any other database name. Its statements commit, so `cleanUp` must delete every row the file writes. It runs before and after the file, which also clears what a crashed run left behind, so each file cleans by its own email prefix or id pattern. To force a real race, wrap the database so each `transaction()` waits at `barrier(n)` after BEGIN; every transaction is then open before any check runs. `barrier(n, timeoutMs = 2000)` rejects every waiting party with `barrier: k of n arrived within <ms> ms` when the rest are late, counting from the first arrival, so a party that throws before BEGIN fails the test quickly instead of leaving `pool.end()` hanging. To force an order between statements, the three way case in `test/last-owner-race.e2e-spec.ts` pauses a transaction before a statement and waits until another backend is blocked, read from `pg_blocking_pids`. Show once that the test fails when the lock is removed. `test/refresh-token-store-concurrency.e2e-spec.ts`, the store contract's concurrent cases, and `test/last-owner-race.e2e-spec.ts` are the examples.

## API conventions

Every endpoint follows these. `configureApp()` in `src/app.setup.ts` wires the prefix, the pipe, the filter, Swagger, CORS and the CSRF check for both `main.ts` and the e2e tests, so never set them anywhere else.

**Paths and bodies.** Every route is under `/api` and JSON keys are camelCase. A single record comes back as the object itself. Create answers 201, read and update 200, and an answer with no body 204.

**Values.**

- IDs are UUID v7 from Postgres. Every id a request carries, in the path, the body or the query, goes through our `uuid()`, which needs a real version and variant digit. Never use Zod's own `z.uuid()` in a request schema: it keeps capitals and accepts the nil UUID. `uuid()` lowercases the id, so code can compare ids as strings and use them as `Map` keys. Postgres matches a uuid column in any case, but JavaScript `===` and text columns such as `refresh_tokens.user_id` do not, so without it an Owner's own id in capitals would slip past a check such as the self reset refusal.
- Money is an integer in the currency's minor units, stored as bigint: `unitPrice: 1250` means 12.50. Quantities are integers. `nonNegativeInt()` stops at `MAX_INT4` (2,147,483,647) by default, which fits an `integer` column; bigint money uses `nonNegativeInt({ max: Number.MAX_SAFE_INTEGER })`. `queryInt()` has the same default. The business in sign up, login, `me` and `GET /api/business` carries `currencyDigits`, the ISO 4217 exponent from 0 to 4, so clients know to divide by 10 to that power. `currencyDigits(code)` from `src/common/currency` computes it from a static table of ISO 4217 list one and throws for a code with no entry; it is never stored. Never take the digits from `Intl.NumberFormat`, which differs from ISO 4217 for 16 accepted currencies, such as HUF (ISO 2, Intl 0). A new currency that sign up accepts needs its row in the table, and `currency.spec.ts` fails until it has one.
- Date only values are `YYYY-MM-DD` strings, validated with `dateOnly()` (2026-02-30 is rejected) and kept as strings, never turned into a `Date`. Date times are ISO 8601 in UTC.
- "Today" is today in the business's time zone. Take it from `businessToday(businessId)` in `src/database/business-today.ts`, a SQL expression that reads the database clock in the business's IANA zone, and use it inside the query, such as `lt(batches.expiryDate, businessToday(businessId))`. Never take a date from the server's clock, `new Date()` or `current_date`: the server runs in UTC, so for part of every day it is on another date than the shop.
- Missing text or dates come back as `""`, and numbers are never empty. No `null` in responses or in Swagger examples.

**Validation.** `RequestValidationPipe`, a global `StandardSchemaValidationPipe`, validates every parameter that declares a Zod schema. A parameter without a schema is not validated, so every body, query and path parameter declares one. A failure answers 422 `E_VALIDATION` with one `{ "field", "message" }` per problem in `details`; `field` is the dotted path (`lines.0.productId`), or the parameter name for `@Param('id', { schema })`.

- Shared schemas live in `src/common/validation`: `paginationQuery`, `uuid()`, `dateOnly()`, `nonNegativeInt({ max })`, `intRange({ min, max })`, `requiredText(maxLength)`, `optionalText(maxLength)`, `tidyText(maxLength)`, `optionalTidyText(maxLength)`, `uniqueName(maxLength)`, `searchText(maxLength)`, `queryInt({ min, max })` and `queryBoolean()`. They also reject what Postgres would refuse with a 500: the text schemas refuse the `\u0000` character and `dateOnly()` the year 0000.
- `requiredText()` and `optionalText()` trim U+0085 as well, which `String.prototype.trim()` keeps, so a value made only of it is blank. They keep everything inside the value as it is.
- Optional text goes through `optionalText(maxLength)`, which trims and accepts `""`. `""` means no value, so its column is `text().notNull().default('')`, never nullable, and sending `""` clears the field.
- Short text that people search for or compare by eye, such as a product name, a unit abbreviation or a supplier's contact name, goes through `tidyText(maxLength)`, or `optionalTidyText(maxLength)` when `""` is allowed. Both tidy exactly as `uniqueName()` does (NFC, every run of whitespace to one space, trimmed), so a search for the exact phrase finds it. `uniqueName()` is `tidyText()` for a value that also has a unique index. Longer free text such as a description, an address or notes keeps its line breaks through `requiredText()` or `optionalText()`.
- Bodies and queries are `z.strictObject`, so an unknown key answers 422.
- Every array in a request schema takes a `.max()` with our own wording, such as `.max(100, 'Must have at most 100 items')`, because Zod's default reads `Too big: expected array to have <=100 items`. `details` stops after 50 entries and then ends with `{ "field": "", "message": "Further validation errors were omitted" }`.
- Query values are strings. Never use `z.coerce.number()`, which turns `?limit=` into 0. Use `queryInt()`, which rejects blanks. In the same way, never use `z.coerce.boolean()`, which turns `"false"` into true. Use `queryBoolean()`, which takes exactly `true` or `false` and rejects a blank.
- A list's `search` parameter goes through `searchText()`, 100 characters by default, which tidies it exactly as `uniqueName()` tidies a name (NFC, every run of whitespace to one space, trimmed, not blank), so a pasted double space or a decomposed accent still finds the stored name.
- A search filter goes through `escapeLike()` from `src/database/escape-like.ts` before it goes into `ilike`. It escapes `%`, `_` and `\`, so a user who types them matches them literally.
- A module keeps its request schemas in `<module>.validator.ts` and its response schemas and types in `<module>.types.ts`, and re-exports both from its `index.ts`. That barrel never exports the module, controller or service, so the controller imports from it without an import cycle, and `AppModule` imports `<module>.module.js` directly.
- The validated body or query is named `payload`. A path parameter keeps its own name.

```ts
// suppliers/suppliers.validator.ts
export const listSuppliersQuery = paginationQuery.extend({ search: searchText().optional() });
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

**Lists.** Lists take `?page=1&limit=20`. `limit` is 1 to 100 and defaults to 20; `page` is 1 to 1,000,000 and defaults to 1, so the offset `(page - 1) * limit` stays an exact integer below 100 million. Ordering, limit, offset and the total count run in SQL, with `pageOffset(payload)` for the offset. Postgres returns `count(*)` as a string, so count with `db.$count()` or `count(*)::int`. `toPaginated(rows, total, payload)` builds `{ "data": [...], "meta": { "page", "limit", "total" } }`. A page past the end answers 200 with an empty list and the real total. A list ordered by a name sorts by `lower(name)`, then the id, because the Alpine Postgres image sorts text by code point and would put every lowercase name after every capital.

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
- The default `E_VALIDATION` example names `limit`, which only fits list routes. Every other route passes its own field in the object form: `@ApiErrorResponses({ code: 'E_VALIDATION', details: [{ field: 'name', message: 'Must not be blank' }] })`. The same form sets a route specific `message`. When one status has more than one example, each is named `<code>_<field>` and summarised `<field>: <message>` from its first detail, so the list in Swagger UI tells them apart. An example whose first detail has no field is named by its code and summarised by that detail's message, and one with no details is named by its code and summarised by its message. A name that repeats gets the first of `_2`, `_3` and so on that no other example on that status already uses.
- The object form also takes a `description`, which replaces that code's default from `ERROR_DESCRIPTIONS` in the response, even when another example of the same code gives none. Refresh uses it for its 401, because the default describes a bearer token and refresh reads the cookie.
- Routes that need a token add `@ApiBearerAuth()`; the scheme is registered as `bearer`.
- `src/health/health.controller.ts` is the reference. `test/swagger.e2e-spec.ts` builds the whole document and fails on any `null`.

## Authentication

`src/auth` signs people in with `@nestjs/authentication` (https://docs.nestjs.com/security/authentication.md). Its guard is global, so every route needs a valid access token unless its controller or handler is marked `@Public()` from `@nestjs/authentication`. Health, register, login, refresh and logout are public. A test only controller that needs no token marks itself `@Public()` too, as `test/support/conventions-probe.ts` does.

On every request the guard checks the token, then `JwtAuth.validate()` calls `AuthService.findPrincipal()`, which loads the user in one query by the token's user id, business id and credentials version, and answers 401 `E_UNAUTHENTICATED` when no active user matches. The role comes from that row, never from the token, so a role change or a deactivation applies on the next request.

Every user has `credentialsVersion`, an integer that starts at 0. Changing a password, resetting one and deactivating a user each add one to it in the same UPDATE that makes the change, with ``credentialsVersion: sql`${users.credentialsVersion} + 1` ``. Any new write that changes or ends a user's credentials does the same. Access tokens and refresh token families carry the version they were issued with as the `credentialsVersion` claim, beside `businessId`. The guard and refresh both refuse a token whose version is missing, is not a whole number from 0 to `MAX_INT4`, or is not the row's current one, so change password, reset and deactivate end existing access tokens at once instead of when they expire. Login reads the version before it verifies the password and issues with that value, so a reset that lands during the verify refuses the new session the first time it is used. `revokeAll` still runs after each of those writes; the version is a second line of defence, not a replacement.

`@CurrentUser()` from `@nestjs/authentication` gives the handler a `Principal`, `{ userId, businessId, role }`. `businessId` comes only from the token. The controller passes it to the service as a parameter, and every query filters by it in the same statement. Never take a business id from the body, the query or the path.

```ts
@ApiBearerAuth()
@Get()
list(@CurrentUser() principal: Principal, @Query({ schema: listSuppliersQuery }) payload: ListSuppliersQuery) {
  return this.suppliers.list(principal.businessId, payload);
}
```

Register and login answer the access token in the body. The refresh token travels only in the `__Host-refresh_token` cookie: `HttpOnly`, `Secure` in every environment, `SameSite=Lax`, `Path=/`, no `Domain`, and a `Max-Age` of `REFRESH_TOKEN_TTL`. The `__Host-` prefix makes browsers refuse that cookie from any other site or subdomain, and a request that carries it twice counts as carrying none. With `Path=/` the browser sends it with every request to the API, but only refresh and logout read it. `RefreshCookie` in `src/auth/refresh-cookie.ts` sets and clears it with the same attributes, and nothing else touches it. `POST /api/auth/refresh` trades the cookie for a new access token and a new cookie, and a refresh token used twice revokes its whole family and logs a warning with only the user id and the family id. However often it refreshes, a sign in ends 30 days after it started (`SESSION_ABSOLUTE_TTL`), so `REFRESH_TOKEN_TTL` is at most 30d.

Because the browser sends a cookie, CORS allows credentials and `CORS_ORIGIN` must list exact origins, never `*`. `env.ts` parses it once into a trimmed list, which both CORS and the CSRF check use. `configureApp()` turns on Nest's CSRF protection (`app.enableCsrfProtection()`) with those origins trusted: a POST, PUT, PATCH or DELETE that a browser marks cross origin (`Sec-Fetch-Site`, or an `Origin` that is neither this host nor trusted) answers 403 `E_FORBIDDEN` before any guard runs. Same origin pages such as Swagger UI, the trusted web app, and clients that send neither header (curl, other servers) pass. Reads are never blocked, so a GET must never change anything.

Refresh tokens are stored in `refresh_tokens` by `DrizzleRefreshTokenStore`, which `test/refresh-token-store.e2e-spec.ts` runs against the package's store contract. Its `user_id` is text with no foreign key, because that contract uses ids that are not UUIDs. The contract's concurrent cases run on a real pool in `test/refresh-token-store-concurrency.e2e-spec.ts`.

Register (5 an hour), login and change password (5 a minute each) are throttled per IP with `@nestjs/throttler` and answer 429 `E_RATE_LIMITED` with `Retry-After`. Each throttled route counts on its own, because the throttler keys its counter by class, handler and IP, so five logins leave change password untouched. The counters are in memory, so each instance counts on its own. No other route is throttled; a route opts in with `@UseGuards(ThrottlerGuard)` and `@Throttle()`. The IP is `req.ip`: with `TRUST_PROXY_HOPS` set to the number of reverse proxies in front (0 by default, 1 in production), Express reads it from `X-Forwarded-For` past exactly that many proxies. It is never `true`, which would let a client pick its own address.

Passwords are hashed with scrypt at N=2^15, r=8, p=3 (`PASSWORD_HASHING` in `src/auth/auth.options.ts`), about 200 ms and 32 MiB a hash. A hash stored with other parameters is replaced the next time its owner logs in. Hash a password before opening a transaction, never inside one.

Every user has `passwordChangeRequired`. Creating a user and resetting a password set it, changing the password clears it, and register, login and `me` return it on the user. The API never blocks a route because of it; the web app sends the user to its change password screen.

`POST /api/auth/change-password` takes `{ "currentPassword", "newPassword" }` with a bearer token, from any role. `currentPassword` has the same bounds as the login password, and `newPassword` follows `newPassword()`.

- A wrong current password answers 422 `E_VALIDATION` with `{ "field": "currentPassword", "message": "Is incorrect" }`.
- A new password equal to the current one answers 422 on `newPassword` with "Must differ from the current password". The two are compared after NFKC, as the hasher compares them.
- On success it stores the new hash, clears the flag and adds one to the credentials version in one statement that only matches the hash it checked, so it cannot undo an Owner's reset that landed in between. Then it ends every sign in of the user and starts a fresh one with the version that statement returned: 200 with the `AccessToken` body and a new refresh cookie.
- Every access token issued before the change answers 401 from then on, the one that made the call included, so the client swaps its own for the new one.

Deactivating a user, resetting a password and changing a password call `TokenService.revokeAll(userId)` only after the write has committed, never inside a `db.transaction()` callback. If the revoke fails the request answers 500 and the change stays; repeating a deactivate revokes again.

The auth error codes:

- `E_INVALID_CREDENTIALS` (401): a wrong password and an unknown email get the same answer, and the unknown email still pays for a hash.
- `E_ACCOUNT_DEACTIVATED` (403): only when the password is right. A wrong password gets the 401 above.
- `E_EMAIL_TAKEN` (409): emails are trimmed and lowercased before the unique check. The `users_email_normalized` check only refuses surrounding spaces and capitals, because `btrim` strips nothing else, so any other code that writes emails must normalize them with the same rule as `accountEmail()`.
- `E_UNAUTHENTICATED` (401): a missing, malformed, forged or expired access token, an unknown or deactivated user, a token issued before its user was deactivated or had their password changed or reset, and every refresh that fails.
- `E_FORBIDDEN` (403): also a cross origin write refused by the CSRF check.

Passwords, hashes, tokens and `JWT_SECRET` never appear in a response or a log line, and `test/auth-logging.e2e-spec.ts` checks it.

e2e tests that sign in use `test/support/auth.ts`. Pass `useTestApp({ overrides: [FAST_PASSWORD_HASHER] })`, because a hash at the real cost takes about 200 ms and 32 MiB. `registerOwner(app)` creates a business with its owner and returns the session with its `refreshCookie`. Like every new business, it starts with the seven active units in `src/units/default-units.ts`, which register inserts in the same transaction, so a test that counts a business's units allows for them. `login(app, email)` signs in an existing user the same way, and `bearer(accessToken)` builds the `Authorization` header. `signAccessToken(claims)` signs a token the API would never issue, for forged, expired or cross business cases; a signed token meant to be accepted carries `businessId` and the user's current `credentialsVersion`. `addUser(app, businessId, { role, email, isActive, passwordChangeRequired })` from `test/support/users.ts` inserts a user of any role through the test transaction and returns `{ id, email, password }`, ready for `login()`. Each e2e file uses its own email prefix, such as `roles-<uuid>@example.com`.

## Roles

There are three roles, `owner`, `manager` and `staff`, and the Roles matrix in `docs/plans/core-api.md` says who may do what. A route without `@Roles` lets every signed in role through, so restrict anything the matrix keeps from some roles. `@Roles('owner', 'manager')` on a controller or a handler lists the roles allowed, and a handler's `@Roles` replaces its controller's. Any other role answers 403 `E_FORBIDDEN`. Import it from `src/auth/roles.decorator.ts` by that path, not from the auth barrel.

`@Roles` and `RolesGuard` are written by hand on purpose, even though the top of this file sends you to `@nestjs/authorization` first. Three fixed roles read from the user's row need nothing more; the DECISIONS.md entry "Roles guard, password change and repeatable deactivate" (2026-12-29) has the reasons.

```ts
@ApiTags('users')
@ApiBearerAuth()
@Roles('owner')
@Controller('users')
export class UsersController {}
```

The decorator attaches `RolesGuard` at route level, so it always runs after the global authentication guard and checks the role that guard just loaded from the database. A role change therefore needs no sign out. The decorator also documents the 403 in Swagger, naming only the roles allowed; the CSRF 403 is described once in the Swagger info block, because reads never get it. Swagger keeps one 403 per route, so a `@Roles` route does not document another 403 of its own. Never put `@Public()` and `@Roles` on the same route: `@Public` stops the user from being loaded, so the route answers 401 to everyone. `test/support/roles-probe.ts` and `test/roles.e2e-spec.ts` show the checks. The routes under `/api/users` are for the Owner only. An Owner cannot reset their own password through them: `POST /api/users/:id/reset-password` with their own id answers 422 `E_VALIDATION` on `id`, before any hash or write, and they use change password instead.

A business always keeps at least one active Owner. A write that could remove one, such as a role change away from owner or a deactivation, first calls `assertOtherActiveOwner(tx, businessId, userId)` from `src/users/last-owner.ts` in its transaction, before any write to the user's row. That answers 409 `E_LAST_OWNER` when `userId` is the only active Owner. It locks the target's row and the business's active Owner rows together, with one `SELECT ... FOR NO KEY UPDATE` in id order, so those writers queue on the same rows in the same order and one Owner always stays active. The check uses `FOR NO KEY UPDATE` rather than `FOR UPDATE` because it does not block the foreign key checks on rows that reference users, such as sales, once they exist, recorded while the check holds its locks. Deactivate calls it every time, even on a user who is already inactive. Every other write to a user skips it, such as register, create, activate, reset password, change password, the rehash at login and a PATCH that sets no role or sets `owner`: each writes in one statement that cannot lower the number of active Owners. A target outside the business passes, and the caller's own write answers 404.
