# syntax=docker/dockerfile:1.7
# Build context is the monorepo root:
#   docker build -f apps/web/Dockerfile --target prod .

ARG NODE_VERSION=24
ARG PNPM_VERSION=12.26.0
ARG TURBO_VERSION=2.11.14

# ---------- base: node + pnpm, shared by every stage ----------
FROM node:${NODE_VERSION}-alpine AS base
ARG PNPM_VERSION
RUN apk add --no-cache libc6-compat \
 && npm install -g pnpm@${PNPM_VERSION} \
 && npm cache clean --force
ENV PNPM_STORE_DIR=/pnpm/store \
    NEXT_TELEMETRY_DISABLED=1 \
    TURBO_TELEMETRY_DISABLED=1
WORKDIR /app
RUN chown node:node /app

# ---------- pruner: only the files the web app actually needs ----------
FROM base AS pruner
ARG TURBO_VERSION
RUN npm install -g turbo@${TURBO_VERSION}
COPY . .
RUN turbo prune @inventory/web --docker

# ---------- deps: install once, cached on lockfile changes only ----------
FROM base AS deps
USER node
COPY --chown=node:node --from=pruner /app/out/json/ .
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store,uid=1000,gid=1000 \
    pnpm install --frozen-lockfile --store-dir=/pnpm/store

# ---------- dev: hot reload, source is bind mounted by compose ----------
FROM deps AS dev
ENV NODE_ENV=development
COPY --chown=node:node --from=pruner /app/out/full/ .
# Pre-create so the anonymous volume compose mounts here is owned by node.
RUN mkdir -p apps/web/.next
EXPOSE 3000
CMD ["pnpm", "--filter", "@inventory/web", "dev", "--hostname", "0.0.0.0"]

# ---------- builder: next build with standalone output ----------
FROM deps AS builder
# NEXT_PUBLIC_* values are inlined into the client bundle at build time,
# so they must be passed as build args, not runtime env.
ARG NEXT_PUBLIC_API_URL=http://localhost:4000
ENV NEXT_PUBLIC_API_URL=${NEXT_PUBLIC_API_URL}
COPY --chown=node:node --from=pruner /app/out/full/ .
RUN pnpm turbo run build --filter=@inventory/web

# ---------- prod: standalone server only, non root ----------
FROM node:${NODE_VERSION}-alpine AS prod
RUN apk add --no-cache libc6-compat
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
WORKDIR /app
COPY --chown=node:node --from=builder /app/apps/web/.next/standalone ./
COPY --chown=node:node --from=builder /app/apps/web/.next/static ./apps/web/.next/static
COPY --chown=node:node --from=builder /app/apps/web/public ./apps/web/public
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/web/server.js"]
