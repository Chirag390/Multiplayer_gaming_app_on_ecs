# Runs the checks a pipeline must pass before anything is built for release (ci/scripts/test.sh).
# Each RUN failing fails the build, and so the pipeline.
FROM node:22-alpine
WORKDIR /repo
COPY package.json package-lock.json ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY services/api/package.json services/api/
COPY services/game/package.json services/game/
RUN npm ci --no-audit --no-fund
COPY . .
ENV CI=true
RUN npm run lint
RUN npm run typecheck
RUN npm test
# Known critical vulnerabilities in production dependencies stop the release.
RUN npm audit --omit=dev --audit-level=critical
