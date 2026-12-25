# heyy-sarvam API container.
#   build:   npm ci + nest build (dev deps), then prune to production deps
#   runtime: node:22-slim, non-root, compiled JS only. Migrations run from the same image:
#            node node_modules/typeorm/cli.js -d dist/data-source.js migration:run
FROM node:22-slim AS build
WORKDIR /app
ENV NODE_ENV=development
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build && test -f dist/main.js && test -f dist/data-source.js
RUN npm prune --omit=dev --no-audit --no-fund

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production \
    PORT=8080 \
    NODE_OPTIONS=--enable-source-maps
# tini reaps zombies and forwards SIGTERM so a graceful shutdown reaches Node.
RUN apt-get update && apt-get install -y --no-install-recommends tini ca-certificates && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /app/package.json ./
COPY --from=build --chown=node:node /app/node_modules ./node_modules
COPY --from=build --chown=node:node /app/dist ./dist
USER node
EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "dist/main.js"]
