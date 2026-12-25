# syntax=docker/dockerfile:1

# Node.js Active LTS on Alpine. better-sqlite3 ships musl prebuilds for amd64 and arm64,
# so no compiler toolchain is needed in any stage.
ARG NODE_VERSION=26.12.1

# Dependencies and TypeScript output are the same for every platform, so these stages run
# natively once instead of under emulation for each target.
# Install everything once; lifecycle scripts stay off (prebuilt binaries need none).
FROM --platform=$BUILDPLATFORM node:${NODE_VERSION}-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
RUN --mount=type=cache,target=/root/.npm \
    npm ci --ignore-scripts --no-audit --no-fund

FROM deps AS build
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
# The only optional packages are TypeScript and @types, pulled in as optional peers of
# @nestjs/swagger and drizzle-orm; none is used at runtime. Revisit if a dependency adds an
# optional native binary. better-sqlite3 bundles every platform's binary and the SQLite
# sources; keep only the target platform's binary. The dashboard loads only part of pdfjs-dist.
RUN npm run build \
 && npm prune --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund \
 && rm -rf node_modules/better-sqlite3/deps node_modules/better-sqlite3/src \
    node_modules/pdfjs-dist/build node_modules/pdfjs-dist/web node_modules/pdfjs-dist/types \
    node_modules/pdfjs-dist/image_decoders node_modules/pdfjs-dist/legacy/web \
    node_modules/pdfjs-dist/legacy/image_decoders node_modules/pdfjs-dist/legacy/build/*.map
ARG TARGETARCH
RUN arch="$(echo "$TARGETARCH" | sed s/amd64/x64/)" \
 && find node_modules/better-sqlite3/prebuilds -type f ! -name "linuxmusl-$arch.node" -delete \
 && test -f "node_modules/better-sqlite3/prebuilds/linuxmusl-$arch.node"

FROM node:${NODE_VERSION}-alpine AS runtime
WORKDIR /app
# tini forwards signals so shutdown sends mDNS goodbyes and closes SQLite cleanly.
# npm is not needed at runtime; dropping it shrinks the image and its CVE surface.
RUN apk add --no-cache tini \
 && rm -rf /usr/local/lib/node_modules/npm /usr/local/bin/npm /usr/local/bin/npx \
 && mkdir -p /data \
 && chown node:node /data

ENV NODE_ENV=production \
    NOTIFLY_DATA_DIR=/data \
    NOTIFLY_PORT=6684

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY drizzle ./drizzle
COPY package.json ./
COPY public ./public
COPY --chmod=755 docker/notifly /usr/local/bin/notifly

ARG VERSION=dev
LABEL org.opencontainers.image.title="notifly-server" \
      org.opencontainers.image.description="Self-hosted LAN sync server for the notifly Android app" \
      org.opencontainers.image.source="https://github.com/kryoware/notifly-server" \
      org.opencontainers.image.version="${VERSION}"

USER node
VOLUME ["/data"]
EXPOSE 6684/tcp

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "dist/healthcheck.js"]

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
