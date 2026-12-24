# syntax=docker/dockerfile:1
# What this stage makes runs on every processor, so it runs on the one of the machine that builds.
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json tsconfig.base.json ./
COPY core/package.json core/
COPY server/package.json server/
COPY app/package.json app/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build
# So that `docker compose exec swanflowy swanflowy backup` works.
RUN printf '#!/bin/sh\nexec node /app/server.mjs "$@"\n' > swanflowy && chmod +x swanflowy && mkdir data

# Nothing is run in here: that makes it for Intel, AMD and ARM on one machine.
FROM node:24-alpine
WORKDIR /app
COPY --from=build /src/server/dist/server.js ./server.mjs
COPY --from=build /src/app/dist ./web
COPY --from=build /src/swanflowy /usr/local/bin/
COPY --from=build --chown=node:node /src/data /data
ENV NODE_ENV=production DATA_DIR=/data STATIC_DIR=/app/web PORT=8420
USER node
VOLUME /data
EXPOSE 8420
HEALTHCHECK --interval=60s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:8420/api/status > /dev/null || exit 1
CMD ["node", "/app/server.mjs"]
