# Web image: the built static site served by Nginx, which also forwards /api and /socket.io
# to the services, the same path routing CloudFront does in AWS. Build from the repository root:
#   docker build -f apps/web/Dockerfile -t neon-arena/web .
#
# In AWS the pipeline does not run this image: it copies /usr/share/nginx/html out of it and
# uploads those files to S3 behind CloudFront. One build, two ways to serve it.

FROM node:22-alpine AS build
WORKDIR /repo
COPY package.json package-lock.json ./
COPY packages/shared/package.json packages/shared/
COPY apps/web/package.json apps/web/
RUN npm ci --workspace @neon-arena/web --include-workspace-root --no-audit --no-fund
COPY packages/shared packages/shared
COPY apps/web apps/web
# Build-time values are baked into the JavaScript: never a secret here (see apps/web/.env.example).
ENV VITE_USE_MOCK_API=false \
    VITE_API_BASE_URL=/api/v1 \
    VITE_SOCKET_PATH=/socket.io
RUN npm run build --workspace @neon-arena/web

# nginx-unprivileged runs as user 101 and listens on 8080, so no root and no privileged port.
# stable-alpine follows the current stable Nginx on the current Alpine; apk upgrade then pulls
# every security fix published since the base image was built, so the Trivy gate passes.
FROM nginxinc/nginx-unprivileged:stable-alpine AS runtime
USER root
RUN apk upgrade --no-cache
USER 101
COPY docker/nginx/default.conf /etc/nginx/conf.d/default.conf
COPY --from=build /repo/apps/web/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=15s --timeout=3s --retries=3 CMD wget -q -O /dev/null http://127.0.0.1:8080/healthz || exit 1
