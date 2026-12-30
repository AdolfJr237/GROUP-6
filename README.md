# Group 6 Inventory Restocking System

An explainable, AI-assisted inventory management and restocking prototype for small businesses.

## Project scope

The prototype will:

- Manage products, batches, sales, suppliers, and stock movements.
- Forecast short-term demand with a baseline and one machine-learning model.
- Estimate stock-out and expiry risk.
- Recommend manager-approved reorder dates and quantities under supplier lead-time and budget constraints.
- Provide a read-only AI assistant grounded in validated inventory data.

## Stack

| Part | Tech | Port (dev) |
|---|---|---|
| `apps/web` | Next.js 16 (App Router, Tailwind) | http://localhost:3000 |
| `apps/api` | NestJS 12 (ESM, Vitest) | http://localhost:4000/api |
| Database | Postgres 18 | localhost:5432 |
| DB admin | Adminer | http://localhost:8080 |
| Mail catcher | Mailpit | UI http://localhost:8025, SMTP 1025 |

The monorepo uses pnpm workspaces and Turborepo. Shared packages go in `packages/`.

## Getting started

First time here? Follow the step by step **[Setup Guide](docs/SETUP.md)** for local development and production. The short version:

Requirements: Docker Desktop (or Docker Engine with Compose v2), Node 24 and corepack (`corepack enable`). On Windows, use WSL 2.

```bash
pnpm install          # installs workspace deps on the host (editor types, lint)
pnpm docker:init      # creates .env files from the examples and builds images
openssl rand -base64 48  # paste it after JWT_SECRET= in .env (the API will not start without it)
pnpm docker:up        # starts everything in the background
pnpm docker:ps        # all services should be healthy
pnpm docker:db:migrate  # applies database migrations
```

Open http://localhost:3000. The status card shows whether the web app can reach the API and the API can reach Postgres.

Source is bind mounted, so edits in `apps/api/src` and `apps/web/src` hot reload inside the containers. After changing dependencies run `pnpm docker:up` again; it rebuilds and refreshes the container `node_modules`.

### Adminer login

System `PostgreSQL`, server `postgres`, and the user, password and database from `.env` (defaults `inventory` / `inventory_dev_password` / `inventory`).

## Commands

### Workspace (runs on the host)

| Command | What it does |
|---|---|
| `pnpm dev` | Runs both apps locally without Docker (start `pnpm docker:services` first) |
| `pnpm build` / `lint` / `typecheck` / `test` | Turborepo tasks across all apps, cached |
| `pnpm test:e2e` | API e2e tests on the scratch database (Postgres must be running) |
| `pnpm format` | Prettier over the repo |
| `pnpm --filter @inventory/api db:generate --name <name>` | Generate a SQL migration from schema changes |
| `pnpm --filter @inventory/api db:migrate` | Apply migrations to the database in `apps/api/.env` (API running on the host) |

### Docker, development

| Command | What it does |
|---|---|
| `pnpm docker:up` | Build and start the full dev stack in the background |
| `pnpm docker:dev` | Same, but attached so you see logs; Ctrl+C stops it |
| `pnpm docker:services` | Only Postgres, Mailpit and Adminer (for running apps on the host) |
| `pnpm docker:down` | Stop and remove containers, keep data |
| `pnpm docker:stop` / `docker:restart` | Stop or restart without removing |
| `pnpm docker:restart:api` / `docker:restart:web` | Restart one service |
| `pnpm docker:build` / `docker:rebuild` | Rebuild images (`rebuild` skips the cache) |
| `pnpm docker:ps` | Service status and health |
| `pnpm docker:logs` (`:api`, `:web`, `:db`) | Follow logs |
| `pnpm docker:sh:api` (`:web`, `:db`) | Shell into a container |
| `pnpm docker:psql` | psql session in the database |
| `pnpm docker:db:migrate` | Apply pending migrations to the dev database (needs `pnpm docker:up`) |
| `pnpm docker:adminer` / `docker:mail` / `docker:open` | Open Adminer, Mailpit or the web app in the browser |
| `pnpm docker:db:dump` | Dump the database to `backups/` |
| `pnpm docker:db:restore backups/<file>.dump` | Restore a dump |
| `pnpm docker:db:reset` | Wipe only the database volume and start again |
| `pnpm docker:clean` | Remove containers **and all volumes** (database, mail) |
| `pnpm docker:reset` | `docker:clean` then `docker:up` |
| `pnpm docker:nuke` | `docker:clean` plus remove the locally built images |
| `pnpm docker:prune:cache` | Clear the Docker build cache (machine wide) |

### Docker, production style

Copy `.env.production.example` to `.env.production` and fill it in first. The prod stack uses optimised images, runs as a non root user on a read only filesystem, does not publish Postgres, and has no Mailpit.

Production has no way to migrate the database yet, so it starts without tables. See section 5.4 of the [Setup Guide](docs/SETUP.md).

| Command | What it does |
|---|---|
| `pnpm docker:prod:build` | Build the production images |
| `pnpm docker:prod:up` / `docker:prod:down` | Start or stop the prod stack |
| `pnpm docker:prod:ps` / `docker:prod:logs` | Status and logs |
| `pnpm docker:prod:psql` | psql session in the prod database |
| `pnpm docker:prod:adminer` | Start Adminer on 127.0.0.1 only (opt in `tools` profile) |
| `pnpm docker:prod:db:dump` | Dump the prod database to `backups/` |
| `pnpm docker:prod:clean` | Remove prod containers **and volumes** (asks to confirm, dumps the DB first) |

## How the Docker setup works

* `compose.yaml` holds what every environment shares. `compose.dev.yaml` and `compose.prod.yaml` layer on top and use separate project names (`inventory-dev`, `inventory-prod`), so their containers and volumes never collide.
* Each app has one multi stage `Dockerfile` (`apps/*/Dockerfile`) with `dev` and `prod` targets. The build context is the repo root; `turbo prune` cuts it down to the one app plus its workspace deps, so lockfile and dependency layers cache well.
* The API prod image contains only `dist/` and production `node_modules` (via `pnpm deploy`). The web prod image contains only the Next.js standalone server.
* Every service has a healthcheck and `depends_on` waits for health: Postgres, then API, then web.
* `NEXT_PUBLIC_API_URL` is inlined into the browser bundle at build time, so rebuild the web image after changing it. Server components call the API through `API_INTERNAL_URL` (`http://api:4000`) on the Docker network.

## Database and migrations

The API uses [Drizzle ORM](https://orm.drizzle.team/) on its `pg` pool. Tables are declared in TypeScript under `apps/api/src/database/schema/`, and every table file is exported from `index.ts` there. Migrations are SQL files in `apps/api/drizzle/`, generated by `drizzle-kit` and committed with the code.

To change the schema:

1. Edit or add a table under `apps/api/src/database/schema/`.
2. Run `pnpm --filter @inventory/api db:generate --name <what_changed>` and review the generated SQL.
3. Apply it with `pnpm docker:db:migrate` (or `pnpm --filter @inventory/api db:migrate` when the API runs on the host).

Migrations never run on their own when a container or the app starts. Running the migrate command again is safe: Drizzle records applied migrations in `drizzle.__drizzle_migrations` and skips them. There are no down migrations, so fix a bad migration with a new one, or restore a dump taken with `pnpm docker:db:dump` (see `DECISIONS.md`). Never edit a migration that has already been applied somewhere shared.

## Tests and the scratch database

`pnpm test` runs the API unit tests and needs no database. `pnpm test:e2e` needs Postgres running (`pnpm docker:services` or `pnpm docker:up`) and never touches the dev database:

* Both `pnpm test:e2e` at the root and `pnpm --filter @inventory/api test:e2e` take `DATABASE_URL` from the environment when it is set, and otherwise from `apps/api/.env`. They swap the database name for `<name>_test`, which is `inventory_test` by default, on the same server.
* Before the tests start, it creates `inventory_test` if it is missing and applies every migration to it.
* Each test runs inside a transaction that is rolled back afterwards, so nothing a test writes is kept. Code that calls `db.transaction()` still works inside a test, because the nested transaction becomes a savepoint.
* The concurrency tests are the exception. They need real parallel transactions, so they commit on their own connection pool and delete their rows before and after the file (see `apps/api/AGENTS.md`).

## Health endpoints

* `GET /api/health/live` liveness, no dependencies
* `GET /api/health` readiness, checks Postgres
* `GET /healthz` web liveness
