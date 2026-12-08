# syntax=docker/dockerfile:1.7
# Build context is the monorepo root:
#   docker build -f apps/api/Dockerfile --target prod .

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

# ---------- pruner: only the files the api actually needs ----------
FROM base AS pruner
ARG TURBO_VERSION
RUN npm install -g turbo@${TURBO_VERSION}
COPY . .
RUN turbo prune @inventory/api --docker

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
EXPOSE 4000 9229
# Debugger listens on 9229 so you can attach from the host.
CMD ["pnpm", "--filter", "@inventory/api", "dev:docker"]

# ---------- builder: compile and produce a prod only node_modules ----------
FROM deps AS builder
COPY --chown=node:node --from=pruner /app/out/full/ .
RUN pnpm turbo run build --filter=@inventory/api
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store,uid=1000,gid=1000 \
    pnpm --filter @inventory/api deploy --prod --store-dir=/pnpm/store /app/deploy

# ---------- prod: minimal runtime, no pnpm, no dev deps, non root ----------
FROM node:${NODE_VERSION}-alpine AS prod
RUN apk add --no-cache libc6-compat
ENV NODE_ENV=production \
    PORT=4000
WORKDIR /app
COPY --chown=node:node --from=builder /app/deploy/package.json ./package.json
COPY --chown=node:node --from=builder /app/deploy/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/deploy/dist ./dist
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||4000)+'/api/health/live').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
