# Setup Guide

This guide walks you through running the Inventory Restocking System for the first time, first on your own machine and then as a production style deployment. If you only want the list of commands, see the [README](../README.md#commands).

## 1. What you need

| Tool | Version | Check with |
|---|---|---|
| Git | any recent | `git --version` |
| Docker Desktop (macOS, Windows) or Docker Engine (Linux) | Compose v2 or newer | `docker compose version` |
| Node.js | 24 (22 works) | `node -v` |
| pnpm | 12, through corepack | `corepack enable` then `pnpm -v` |

Windows users: WSL 2 is required. Several scripts use `sh`, which plain PowerShell or cmd does not have. Keep the repo inside the WSL filesystem, otherwise hot reload and file watching are slow.

Make sure Docker is running before you continue (`docker info` should not error).

## 2. Get the code

```bash
git clone <repo-url> inventory-system
cd inventory-system
corepack enable
pnpm install
```

`pnpm install` puts dependencies on your machine so your editor gets types and linting. The containers install their own copy, so the two never clash.

## 3. Run locally with Docker (recommended)

### 3.1 Create your env files

```bash
pnpm env:init
```

This copies the example files without overwriting anything you already have:

| Created | From | Used by |
|---|---|---|
| `.env` | `.env.example` | Docker Compose (dev) |
| `apps/api/.env` | `apps/api/.env.example` | API when run outside Docker |
| `apps/web/.env.local` | `apps/web/.env.example` | Web app when run outside Docker |

One value has no default: `JWT_SECRET`, which signs the sign in tokens. The API refuses to start until it is at least 32 characters long. Generate one:

```bash
openssl rand -base64 48
```

Paste the output after `JWT_SECRET=` in `.env`, and the same value in `apps/api/.env` if you also run the API outside Docker. Keep it out of git and never reuse it in production.

Everything else works as it is. Only change ports in `.env` if something else on your machine already uses 3000, 4000, 5432, 8080, 8025 or 1025. `ACCESS_TOKEN_TTL` (default `15m`) and `REFRESH_TOKEN_TTL` (default `7d`, at most `30d`) set how long tokens last, and a sign in ends after 30 days however often it refreshes.

The API keeps the sign in in a `__Host-refresh_token` cookie that is always `Secure`, even in dev. Chrome and Firefox accept a Secure cookie from `http://localhost`, and so does curl 8.7.1, the one macOS ships, in a cookie jar. Safari has been known to refuse Secure cookies over plain `http://localhost`; if Safari signs you out after 15 minutes in dev, use Chrome or Firefox locally.

### 3.2 Start the stack

```bash
pnpm docker:up
```

The first run builds the images and takes a few minutes. Later runs are fast because of the build cache.

Check that everything is healthy:

```bash
pnpm docker:ps
```

You should see `postgres`, `api`, `web`, `adminer` and `mailpit`, with the first three marked `(healthy)`. The API waits for Postgres and the web app waits for the API, so give it a minute on the first start.

Then create or update the database tables:

```bash
pnpm docker:db:migrate
```

This runs `drizzle-kit migrate` inside the API container against the dev database. Migrations never run on their own, so run it again whenever you pull changes that add files to `apps/api/drizzle/`. Running it when nothing is pending is safe and changes nothing.

### 3.3 Open the apps

| What | URL | Shortcut |
|---|---|---|
| Web app | http://localhost:3000 | `pnpm docker:open` |
| API health | http://localhost:4000/api/health | |
| Adminer (database UI) | http://localhost:8080 | `pnpm docker:adminer` |
| Mailpit (caught emails) | http://localhost:8025 | `pnpm docker:mail` |

The home page has a **System status** card. If it shows API `ok` and Database `up`, the whole chain works.

Adminer login:

| Field | Value |
|---|---|
| System | PostgreSQL |
| Server | `postgres` |
| Username | `inventory` |
| Password | `inventory_dev_password` |
| Database | `inventory` |

(These come from `.env`. Use your own values if you changed them.)

### 3.4 Day to day

* Edit files in `apps/api/src` or `apps/web/src` and the running containers reload on their own.
* Watch logs with `pnpm docker:logs`, or one service with `pnpm docker:logs:api` / `pnpm docker:logs:web`.
* Open a database shell with `pnpm docker:psql`.
* After adding or upgrading a dependency, run `pnpm docker:up` again. It rebuilds the images and refreshes the `node_modules` inside the containers.
* After changing a table in `apps/api/src/database/schema/`, generate a migration with `pnpm --filter @inventory/api db:generate --name <what_changed>`, review the SQL it writes to `apps/api/drizzle/`, then apply it with `pnpm docker:db:migrate`.
* Attach a debugger (VS Code, Chrome DevTools) to the API on `localhost:9229`.
* Stop for the day with `pnpm docker:down`. Your database data is kept.

### 3.5 Starting over

| Want to | Run |
|---|---|
| Wipe only the database | `pnpm docker:db:reset` |
| Wipe all data (database and emails) and restart | `pnpm docker:reset` |
| Remove containers, volumes and built images | `pnpm docker:nuke` |
| Keep a copy of the database first | `pnpm docker:db:dump` (saved to `backups/`) |
| Load a saved copy | `pnpm docker:db:restore backups/<file>.dump` |

## 4. Run the apps on your machine instead (optional)

Some people prefer running Node directly for faster debugging. Keep the database and mail in Docker:

```bash
pnpm docker:services                        # Postgres, Mailpit and Adminer only
pnpm --filter @inventory/api db:migrate     # apply migrations to the dev database
pnpm dev                                    # API on :4000 and web on :3000, both with hot reload
```

This uses `apps/api/.env` and `apps/web/.env.local` from step 3.1. Do not run this at the same time as `pnpm docker:up`, the ports would clash. Run `pnpm docker:down` first.

Other useful commands on the host:

```bash
pnpm lint
pnpm typecheck
pnpm test        # unit tests, no database needed
pnpm test:e2e    # API e2e tests, needs Postgres running
pnpm build
```

The e2e tests never use the dev database. They run on `inventory_test` on the same Postgres server, which they create and migrate on their own, and each test is rolled back when it ends. The concurrency tests commit on their own pool instead and delete their rows before and after the file. See [Tests and the scratch database](../README.md#tests-and-the-scratch-database).

## 5. Run in production

The production setup uses small, hardened images: no source code mounts, no dev dependencies, a non root user and a read only filesystem. Postgres is not published to the host and Mailpit is not included.

### 5.1 Create the production env file

```bash
cp .env.production.example .env.production
```

Fill in every value. In particular:

| Variable | What to put |
|---|---|
| `POSTGRES_PASSWORD` | A strong secret, e.g. `openssl rand -hex 32`. Required. |
| `CORS_ORIGIN` | The web app's bare origin, e.g. `https://app.example.com`: lowercase, no trailing slash, no path, no default port. Required. Never `*`, because the sign in cookie is sent with requests. The web app and the API must share a registrable domain (see 5.3). |
| `JWT_SECRET` | Signs the sign in tokens. Its own value, never the dev one: `openssl rand -base64 48`. Required, at least 32 characters. Changing it makes every access token invalid at once; browsers then get a new one through the refresh cookie. |
| `NEXT_PUBLIC_API_URL` | The public URL of the API as the browser sees it, e.g. `https://api.example.com`. Required. |
| `TRUST_PROXY_HOPS` | How many reverse proxies sit in front of the API: `1` for the setup in 5.3. Required. Sign in rate limits count per client address, and with a wrong value every client shares one counter, or clients can fake their address. |
| `BIND_ADDR` | Host interface for the app ports. Keep `127.0.0.1` (see 5.3). |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_FROM` | Your real email provider. Required. |
| `IMAGE_TAG` | A version for the images, e.g. a git tag or commit SHA |

Never commit `.env.production`. It is already in `.gitignore`. On a real server, prefer injecting these values from your platform's secret manager.

**Upgrading an existing `.env.production`.** Sign in added required values. Before the next `pnpm docker:prod:up`:

1. Add `JWT_SECRET` with a fresh value from `openssl rand -base64 48`. Never copy the dev value.
2. Add `TRUST_PROXY_HOPS=1` for one reverse proxy in front of the API. Do not set `0` just to silence the error: behind a proxy every client would then share one sign in rate limit.
3. Make sure `CORS_ORIGIN` is the bare origin, with no trailing slash or path, or the API refuses to start and names the entry by its position.
4. Run `pnpm docker:prod:config --quiet` and fix what it names, then run it again until it passes. It stops at the first missing value and only checks that each value is there. The API checks their formats, such as `CORS_ORIGIN` and the length of `JWT_SECRET`, when it starts.

`NEXT_PUBLIC_API_URL` is baked into the web app when the image is built. If you change it, rebuild with `pnpm docker:prod:build`.

### 5.2 Build and start

```bash
pnpm docker:prod:config --quiet   # optional: fails on the first missing value; without --quiet it prints every secret
pnpm docker:prod:up       # builds the images and starts the stack
pnpm docker:prod:ps       # api and web should become (healthy)
```

The web app listens on `WEB_PORT` (default 3000) and the API on `API_PORT` (default 4000). These are the same defaults as the dev stack, so run `pnpm docker:down` first if you try the prod stack on your laptop, or pick other ports in `.env.production`.

### 5.3 Put a reverse proxy in front

The containers speak plain HTTP. The web app and the API must share a registrable domain, for example `app.example.com` and `api.example.com`, because the refresh cookie is `SameSite=Lax` and a browser would not send it from another site. On a real server, put a reverse proxy such as Caddy, Nginx or Traefik (or your cloud load balancer) in front to:

* terminate HTTPS for your domains,
* send `app.example.com` to port 3000 and `api.example.com` to port 4000,
* put the client's address last in `X-Forwarded-For` on requests to the API, and pass the original `Host` on. Caddy and Traefik do both by default; in Nginx set `proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;` and `proxy_set_header Host $host;`, because the API's CSRF check compares the browser's `Origin` with `Host`. Each proxy in the chain counts as one hop in `TRUST_PROXY_HOPS`,
* keep the app ports private. By default the prod stack publishes them on `127.0.0.1` only (`BIND_ADDR` in `.env.production`), because Docker's port rules bypass host firewalls such as UFW. Only change `BIND_ADDR` to `0.0.0.0` if the proxy runs on a different machine, and then firewall those ports at your cloud provider.

### 5.4 Operating it

| Task | Command |
|---|---|
| Follow logs | `pnpm docker:prod:logs` |
| Database shell | `pnpm docker:prod:psql` |
| Database UI (localhost only) | `pnpm docker:prod:adminer`, reach it through an SSH tunnel on a server |
| Back up the database | `pnpm docker:prod:db:dump` |
| Restore a backup | `sh scripts/db.sh restore prod backups/<file>.dump` (asks for confirmation) |
| Deploy a new version | `git pull`, update `IMAGE_TAG`, then `pnpm docker:prod:up` |
| Stop | `pnpm docker:prod:down` (data is kept) |

`pnpm docker:prod:clean` deletes the production database volume. It asks you to type `inventory-prod` and takes a dump to `backups/` first.

**Production has no way to migrate the database yet.** The production API image contains only the built app: no `drizzle-kit`, no `apps/api/drizzle` folder and no production migrate script, and `pnpm docker:db:migrate` only reaches the dev stack. A migration path has to be built before the first production deploy; that work belongs to the platform side (bastion), and until it exists the production database stays without tables. A second item for the same review, a pooled connection that drizzle never releases when `BEGIN` fails, is listed under Later phases in `docs/plans/core-api.md`.

## 6. Troubleshooting

Work through these one at a time.

**`Set POSTGRES_PASSWORD in your env file`.** The env file is missing. Run `pnpm env:init` for dev, or create `.env.production` for prod.

**`Missing required environment variables: JWT_SECRET` or `JWT_SECRET must be at least 32 characters`.** In dev the API container stays unhealthy until it has a secret. Set `JWT_SECRET` in `.env` as shown in 3.1, then run `pnpm docker:up` again.

**`Set JWT_SECRET in .env.production` (or `Set TRUST_PROXY_HOPS in .env.production`).** In production, `pnpm docker:prod:up` stops before starting anything. Add the value as described under "Upgrading an existing `.env.production`" in 5.1, then run `pnpm docker:prod:up` again.

**`port is already allocated`.** Another program uses that port. Change the matching `*_PORT` in `.env` and run `pnpm docker:up` again.

**A container stays `(unhealthy)` or restarts.** Look at its logs, for example `pnpm docker:logs:api`. The first line of the error usually says what is wrong.

**Status card shows API `unreachable`.** The API is not up yet or crashed. Check `pnpm docker:ps`, then `pnpm docker:logs:api`.

**A route answers 500 and `pnpm docker:logs:api` says a relation or column does not exist.** The database is missing a newer migration. Run `pnpm docker:db:migrate`.

**Status card shows Database `down`.** The API cannot reach Postgres. If you changed `POSTGRES_PASSWORD` after the database was first created, the old password is still stored in the volume. Run `pnpm docker:db:reset` (this deletes dev data).

**Changes in my code do not show up.** Make sure you edit files under `apps/*/src`. On Linux or WSL, uncomment `WATCHPACK_POLLING` in `compose.dev.yaml` and restart.

**Something is badly stuck.** `pnpm docker:reset` gives you a clean dev environment. `pnpm docker:prune:cache` clears Docker's build cache if builds keep failing.
