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
pnpm docker:up        # starts everything in the background
pnpm docker:ps        # all services should be healthy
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
| `pnpm format` | Prettier over the repo |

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

## Health endpoints

* `GET /api/health/live` liveness, no dependencies
* `GET /api/health` readiness, checks Postgres
* `GET /healthz` web liveness
