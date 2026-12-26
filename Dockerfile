# The server runs straight from its TypeScript sources; only the web app is
# built, by Vite. No setting enters the build: all of them arrive when the
# server starts.
FROM node:26.15.0-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/i18n/package.json packages/i18n/
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund --workspace @turfer/server

# The web app, built by Vite into apps/web/dist. Its tools stay in this stage.
FROM node:26.15.0-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS web
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/i18n/package.json packages/i18n/
RUN npm ci --ignore-scripts --no-audit --no-fund --workspace @turfer/web
COPY tsconfig.base.json ./
COPY apps/web/index.html apps/web/vite.config.ts apps/web/tsconfig.json apps/web/
COPY apps/web/src apps/web/src
COPY packages/core/src packages/core/src
COPY packages/i18n/src packages/i18n/src
RUN npm run build --workspace @turfer/web

FROM node:26.15.0-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e
ENV NODE_ENV=production
# Alpine fixed busybox (CVE-2026-124747) before Docker Hub rebuilt the Node
# image; once a newer digest has the fix, the upgrade changes nothing. A
# running server installs nothing.
RUN apk upgrade --no-cache busybox busybox-binsh ssl_client \
  && rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx
WORKDIR /app
COPY --from=dependencies /app/node_modules node_modules
COPY apps/server/package.json apps/server/
COPY apps/server/src apps/server/src
# The rules for input that server and browser share.
COPY packages/core/package.json packages/core/
COPY packages/core/src packages/core/src
# The built web app, and the license of its fonts outside the folder the
# server serves.
COPY --from=web /app/apps/web/dist apps/web/dist
COPY apps/web/src/assets/fonts/OFL.txt apps/web/dist/OFL.txt
# The user "node". The files above belong to root, so it cannot change them.
USER 1000:1000
EXPOSE 8080
# Keep the heap well inside the container's memory limit (mem_limit in
# compose.yaml), so Node collects garbage before the kernel kills it. The two
# go up together: tests/compose.test.ts holds the room between them.
CMD ["node", "--max-old-space-size=384", "apps/server/src/index.ts"]
