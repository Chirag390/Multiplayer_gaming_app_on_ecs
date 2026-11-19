# API service image. Build from the repository root (the npm workspace needs the shared package):
#   docker build -f services/api/Dockerfile -t neon-arena/api .
#
# Three stages, so the final image holds only what runs in production:
#   build      all dependencies, typecheck, bundle to dist/ with esbuild
#   prod-deps  production dependencies only (no TypeScript, test tools or esbuild)
#   runtime    node, prod node_modules, the bundle, the migrations. Runs as a non-root user.

FROM node:22-alpine AS build
WORKDIR /repo
# Package manifests first: this layer (the slow npm ci) is reused until a dependency changes.
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY services/api/package.json services/api/
RUN npm ci --workspace @neon-arena/api --include-workspace-root --no-audit --no-fund
COPY packages/shared packages/shared
COPY services/api services/api
RUN npm run build --workspace @neon-arena/api

FROM node:22-alpine AS prod-deps
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY services/api/package.json services/api/
RUN npm ci --workspace @neon-arena/api --omit=dev --no-audit --no-fund

FROM node:22-alpine AS runtime
# Patch the OS packages, and remove npm and yarn: the running service only needs node, and
# package managers in a production image are attack surface (and most of Trivy's findings).
RUN apk upgrade --no-cache \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
           /opt/yarn-* /usr/local/bin/yarn /usr/local/bin/yarnpkg
ENV NODE_ENV=production \
    API_PORT=3000 \
    MIGRATIONS_DIR=/app/db/migrations
WORKDIR /app
# The bundle is ESM: package.json ("type": "module") tells Node to load dist/*.js as ES modules.
COPY services/api/package.json ./package.json
COPY --from=prod-deps /repo/node_modules ./node_modules
COPY --from=build /repo/services/api/dist ./dist
COPY db/migrations ./db/migrations
# Amazon RDS certificate authorities, so connections to RDS are encrypted AND the server is
# verified (sslmode=verify-full in DATABASE_URL). A public file, not a secret.
# (The folder is created first: ADD --chmod would otherwise apply 0644 to a folder it creates,
# and the non-root user could not open it.)
ARG RDS_CA_URL=https://truststore.pki.rds.amazonaws.com/global/global-bundle.pem
RUN mkdir -p /app/certs
ADD --chmod=0644 ${RDS_CA_URL} /app/certs/rds-global-bundle.pem
# The official image ships an unprivileged "node" user. Nothing in /app is writable by it.
USER node
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=3s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# The same image runs migrations with: node dist/migrate.js (the ECS migration task, ADR 0008).
CMD ["node", "--enable-source-maps", "dist/index.js"]
