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
* Migrations are applied only by an explicit command: `pnpm docker:db:migrate` for the Docker stack, or `pnpm --filter @inventory/api db:migrate` when the API runs on the host. Nothing migrates on container or app start.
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
