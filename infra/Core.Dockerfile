FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS manifests
WORKDIR /core
ENV SCARF_ANALYTICS=false
COPY package.json package-lock.json ./
COPY apps/api-gateway/package.json apps/api-gateway/
COPY apps/web/package.json apps/web/
COPY packages/contracts/package.json packages/contracts/
COPY packages/messaging/package.json packages/messaging/
COPY packages/owner-snapshot/package.json packages/owner-snapshot/
COPY services/identity/package.json services/identity/
COPY services/catalog/package.json services/catalog/
COPY services/ticketing/package.json services/ticketing/
COPY services/recommendations/package.json services/recommendations/
COPY services/waiting-room/package.json services/waiting-room/
FROM manifests AS runtime
ARG CORE_RELEASE=core-dev
LABEL org.opencontainers.image.version=$CORE_RELEASE
ENV NODE_ENV=production CORE_BIND_ADDRESS=0.0.0.0
RUN npm ci --omit=dev
COPY apps/api-gateway apps/api-gateway
COPY packages packages
COPY services services
USER node

FROM manifests AS web-build
RUN npm ci --workspace @ticketera/web
COPY apps/web apps/web
RUN npm run build -w @ticketera/web

FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS web
WORKDIR /web
ENV NODE_ENV=production CORE_BIND_ADDRESS=0.0.0.0
COPY --from=web-build /core/apps/web/dist ./dist
COPY --from=web-build /core/apps/web/server.js ./server.js
USER node
CMD ["node", "server.js"]
