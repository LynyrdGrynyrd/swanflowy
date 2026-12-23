# syntax=docker/dockerfile:1
FROM node:24-alpine AS build
WORKDIR /src
COPY package.json package-lock.json tsconfig.base.json ./
COPY core/package.json core/
COPY server/package.json server/
COPY app/package.json app/
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:24-alpine
WORKDIR /app
COPY --from=build /src/server/dist/server.js ./server.mjs
COPY --from=build /src/app/dist ./web
ENV NODE_ENV=production DATA_DIR=/data STATIC_DIR=/app/web PORT=8420
# So that `docker compose exec swanflowy swanflowy backup` works.
RUN printf '#!/bin/sh\nexec node /app/server.mjs "$@"\n' > /usr/local/bin/swanflowy && chmod +x /usr/local/bin/swanflowy \
  && mkdir /data && chown node:node /data
USER node
VOLUME /data
EXPOSE 8420
HEALTHCHECK --interval=60s --timeout=5s --start-period=10s CMD wget -qO- http://127.0.0.1:8420/api/status > /dev/null || exit 1
CMD ["node", "/app/server.mjs"]
