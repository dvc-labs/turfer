# The server runs straight from its TypeScript sources, so there is nothing to
# compile. No setting enters the build: all of them arrive when it starts.
FROM node:26.15.0-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e AS dependencies
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/core/package.json packages/core/
COPY packages/i18n/package.json packages/i18n/
RUN npm ci --omit=dev --ignore-scripts --no-audit --no-fund --workspace @turfer/server

FROM node:26.15.0-alpine@sha256:86e5f875d14818ce8131f24a3e8936c20694140045b8f03b645e60534852424e
ENV NODE_ENV=production
# A running server installs nothing.
RUN rm -rf /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx
WORKDIR /app
COPY --from=dependencies /app/node_modules node_modules
COPY apps/server/package.json apps/server/
COPY apps/server/src apps/server/src
# The rules for input that server and browser share.
COPY packages/core/package.json packages/core/
COPY packages/core/src packages/core/src
# The fonts the server serves, with their license.
COPY apps/web/src/assets/fonts apps/web/src/assets/fonts
# The user "node". The files above belong to root, so it cannot change them.
USER 1000:1000
EXPOSE 8080
# Keep the heap well inside the container's memory limit, so Node collects
# garbage before the kernel kills it.
CMD ["node", "--max-old-space-size=256", "apps/server/src/index.ts"]
