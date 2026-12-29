# Architecture Decisions

Record significant technical decisions here, including context, options considered, decision, and consequences.

## 2026-12-08 Monorepo and container setup

**Context.** We need a Next.js frontend and a NestJS API that run the same way on every machine, with Postgres and local email testing.

**Decision.**
* pnpm workspaces with Turborepo. `apps/web`, `apps/api`, room for `packages/*`.
* Docker Compose with a shared `compose.yaml` and per environment overrides (`compose.dev.yaml`, `compose.prod.yaml`).
* Multi stage Dockerfiles per app with `dev` and `prod` targets, `turbo prune` for small build contexts, non root runtime, Next.js standalone output.
* Postgres 18, Adminer and Mailpit in dev. Mailpit is not part of prod; prod uses a real SMTP provider.
* The NestJS generator's `@nestjs/observe` telemetry module was removed; observability will be chosen separately.

**Open.** Closed on 2026-12-24: the ORM and migration tooling is Drizzle, see D5 below.

**Consequences.** One command brings up the full stack. Changing `NEXT_PUBLIC_*` values needs a web image rebuild.

## 2026-12-24 D1 NestJS is the only public API

**Context.** A Python FastAPI service will later forecast demand, score stockout and expiry risk, and recommend restocking. If it also took requests from clients or wrote to Postgres, authentication, business isolation and schema ownership would be split across two codebases.

**Decision.**
* NestJS is the only public API. It owns authentication, business isolation, the database schema, the migrations and every write.
* The Python service is internal. It reads Postgres through a read only role and returns its results to NestJS, which stores and serves them.
* The web app and the AI assistant never call the Python service.

**Consequences.** Business isolation is enforced in one place. Schema changes happen only through NestJS migrations, and the Python service follows them. The read only role is created together with the Python service in a later phase.

## 2026-12-24 D5 Drizzle ORM with SQL migrations

**Context.** The API needs an ORM and migration tooling, left open on 2026-12-08. The candidates were Prisma, Drizzle and TypeORM. The API already has a `pg` pool with connection and query timeouts and an idle error listener.

**Decision.**
* Drizzle ORM through Nest's first party `@nestjs/drizzle` module, built on the existing `pg` pool, so each app instance has one pool.
* `drizzle-kit` generates SQL migrations from the TypeScript schema in `apps/api/src/database/schema`. They are committed in `apps/api/drizzle` and never written by hand.
* Migrations are applied only by an explicit command: `pnpm docker:db:migrate` for the dev Docker stack, or `pnpm --filter @inventory/api db:migrate` when the API runs on the host. Nothing migrates on container or app start.
* `drizzle-orm` and `drizzle-kit` are pinned to exact versions and upgraded together, because each `drizzle-kit` release only accepts the matching `drizzle-orm` API version.
* e2e tests run on a scratch database (`inventory_test`) on the same server. Each test runs inside a transaction that is rolled back.

**Consequences.** Queries are typed from the schema with no code generation step, and the generated SQL is reviewed in the merge request like any other code. Several app instances never race to migrate on start. After pulling new migrations, run the migrate command.

## 2026-12-24 Exception to the engineering playbook: forward only migrations

**Context.** The engineering playbook asks for a `down()` that undoes exactly what `up()` did, and for migrations that are safe to run twice. Drizzle has no down migrations.

**Decision.** An agreed exception, approved by the founder on 2026-12-24.
* A bad migration is fixed by a new forward migration, or by restoring a dump taken with `pnpm docker:db:dump` (`pnpm docker:db:restore backups/<file>.dump`).
* Drizzle's migrator records every applied migration in `drizzle.__drizzle_migrations` and only applies migrations newer than the last one recorded, all in one transaction. Running the migrate command twice is therefore a no op, which covers the playbook's "safe to run twice" rule without `information_schema` guards inside each migration.
* The migrator also skips any migration whose timestamp is earlier than the last one applied. When two branches both add migrations, the branch merged second deletes its migration and generates it again after merging. Its developer then resets the local database (`pnpm docker:db:reset`) or restores a dump taken before the old migration, because the old migration was already applied there. The `inventory_test` scratch database is simply dropped; the next e2e run creates and migrates it again.

**Consequences.** Take a dump before applying a risky migration. A migration that has run anywhere shared is never edited; write a new one instead.

## 2026-12-28 Snake case column names

**Context.** Postgres folds unquoted names to lower case, so camelCase columns would need quotes in every hand written query, in Adminer and in the Python service's read only SQL. The API's JSON keys are camelCase.

**Decision.** Approved by the founder on 2026-12-28.
* Tables and columns are snake_case in Postgres.
* The TypeScript schema uses camelCase keys with no explicit column names. Drizzle's `casing: 'snake_case'` maps them, set both where the app builds its Drizzle instance and in `drizzle.config.ts`, so queries and generated migrations agree.

**Consequences.** `unitPrice` in code is `unit_price` in SQL. Raw `sql` templates are not mapped and spell columns in snake_case. Changing the casing later would rename every column, so it stays fixed.

## 2026-12-29 Sign in, refresh cookie and throttling

**Context.** FR-01 adds businesses, users and sign in. The API uses Nest's first party `@nestjs/authentication` (short lived JWT access tokens, rotating refresh tokens, scrypt password hashes) and `@nestjs/throttler`, both approved by the founder. Some choices around them are not obvious from the code.

**Decision.** Approved by the founder with the task on 2026-12-29.
* Passwords are 12 to 128 characters, never trimmed, and may not contain the null character. There is no rule about character classes. They must also fit in the 4096 bytes the hasher takes after NFKC normalization, which only exotic characters reach. Emails are trimmed and lowercased before they are stored or compared, and the `users_email_normalized` check keeps them that way.
* Passwords are hashed with scrypt at N=2^15, r=8, p=3, one of OWASP's recommended settings, instead of the package's N=2^17, r=8, p=1. It costs about 200 ms and 32 MiB a hash instead of 260 ms and 128 MiB: four logins at once took the API to 568 MiB at the old cost, past the 512 MiB production limit. A hash stored with other parameters is replaced at its owner's next login.
* A business's currency must be in Node's list and in ISO 4217 List One with a minor unit, because it never changes after sign up and money is stored in integer minor units. Node's list still has six codes ISO has withdrawn (ANG, BGN, CUC, HRK, SLL and ZWL) and two that have no minor unit (XDR and XSU), and the API refuses them, along with the other codes ISO gives no minor unit.
* A time zone is accepted when it is `UTC`, in Node's list (`Intl.supportedValuesOf('timeZone')`), or one of 19 current IANA names that this list carries only under an old one (`Asia/Kolkata` for `Asia/Calcutta`, `Europe/Kyiv` for `Europe/Kiev`). Old names Node itself lists, such as `Asia/Calcutta`, are still accepted. The short list is hard coded in the validator, built from tzdata 2026f against Node 22 and 24, and the value is stored as sent. It must match exactly, in its IANA spelling (`America/New_York`, never `America/NEW_YORK` or `America/New_york`), because the Python service reads it with zoneinfo, which is case sensitive on Linux, while Node matches any case. Other old aliases, such as `Asia/Tel_Aviv`, `US/Eastern`, `Australia/NSW` and `EST`, are refused, so a zone is stored only under its current name or the name Node lists, never under any other alias. Offsets such as `+01:00` are refused because Postgres reads an offset with the opposite sign to Node, and the same business would get two different clocks.
* The access token is returned in the response body. The refresh token is only ever in the httpOnly `__Host-refresh_token` cookie: `Secure` in every environment, `Path=/`, no `Domain`, `SameSite=Lax` and a `Max-Age` equal to `REFRESH_TOKEN_TTL`, so page scripts cannot read it. The `__Host-` prefix is there because a sibling subdomain could otherwise plant `refresh_token` with `Domain=example.com` and a longer path such as `/api/auth/refresh`, which the browser would send first, so the trusted app would refresh into the attacker's session; browsers let no other site set a `__Host-` cookie. As a second guard, a request that carries the cookie twice counts as carrying none. The trade off of `Path=/` is that the cookie now goes with every request to the API, though only refresh and logout read it. Chrome and Firefox accept a Secure cookie from `http://localhost`, so dev needs no HTTPS. Because the cookie is `SameSite=Lax`, the web app and the API must share a registrable domain, such as `app.example.com` and `api.example.com`. CORS allows credentials, so `CORS_ORIGIN` must list exact origins and the API refuses `*`; it is required in production.
* A sign in lasts at most 30 days, however often it refreshes (the package's `refreshToken.absoluteTtl`, down from its 90 day default), so a stolen refresh token cannot be kept alive forever. `REFRESH_TOKEN_TTL` may not be longer than that.
* Nest's built in CSRF protection is on, with the `CORS_ORIGIN` list as trusted origins. SameSite=Lax already keeps the cookie off cross site requests from other sites, but not from sibling subdomains, which count as the same site. The check refuses any write a browser marks as cross origin and not trusted with 403 `E_FORBIDDEN`. Same origin pages such as Swagger UI and clients that send no browser headers, such as curl, are not affected.
* A wrong password and an unknown email give the same 401 `E_INVALID_CREDENTIALS`, and the unknown email still pays for a hash, so neither the answer nor its timing tells whether an account exists.
* A deactivated user who gives the right password gets 403 `E_ACCOUNT_DEACTIVATED`, so they know to contact their business owner. With a wrong password they get the generic 401, so the 403 only tells someone who already knows the password. Their access tokens stop working on the next request, and refresh refuses them without spending the token.
* Registering an email that is already used answers 409 `E_EMAIL_TAKEN`. This does reveal that the account exists; we accept that for a clear sign up, and register is limited to 5 an hour per IP.
* Login is limited to 5 a minute per IP. The counters are in memory, which is correct for the single API instance we run; more instances would need shared storage.
* Behind the reverse proxy every request comes from the proxy's address, so `TRUST_PROXY_HOPS` tells Express how many proxies to look past in `X-Forwarded-For`: 1 in production, 0 by default. It is a count, never `true`, which would believe whatever address a client writes. The proxy must put the client's address last in that header.
* Refresh tokens live in one `refresh_tokens` table that follows the package's reference store, with no separate family table. Its `user_id` is text with no foreign key, so the package's store contract tests run against it unchanged. The contract's concurrent cases are deferred to Task 4: they need several connections writing at once, and the e2e harness runs every test on one connection inside a transaction it rolls back.

**Consequences.** Clients keep the access token in memory and call `POST /api/auth/refresh` when it expires; a refresh token used twice revokes its whole family. `JWT_SECRET` is required everywhere and the API will not start without it. A refresh token used twice is logged as a warning with the user id and the family id, never the token. Deactivating a user or resetting a password (Task 4) must call `TokenService.revokeAll(userId)` after the transaction commits, never inside its callback, and a reset fails loudly if the revoke fails.
