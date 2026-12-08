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

**Open.** ORM and migration tooling (Prisma, Drizzle, TypeORM) is not chosen yet. The API currently uses a plain `pg` pool only for its readiness check.

**Consequences.** One command brings up the full stack. Changing `NEXT_PUBLIC_*` values needs a web image rebuild.
