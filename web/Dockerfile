# heyy-sarvam web container (Next.js standalone output).
#   build:   npm ci (copies the ONNX Runtime Web files for the wake word), next build
#   runtime: node:22-slim, non-root, the standalone server only
FROM node:22-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts ./scripts
# protobufjs (a dependency of the Sarvam voice-agents SDK) runs node in its install script, which needs libatomic.
RUN apt-get update && apt-get install -y --no-install-recommends libatomic1 && rm -rf /var/lib/apt/lists/*
RUN npm ci --no-audit --no-fund
COPY . .
# Baked in at build: the public origin (canonical URLs) and where /api/v1 is proxied when the site serves it.
ARG NEXT_PUBLIC_SITE_URL=https://heyy.coach
ARG API_INTERNAL_URL=https://api.heyy.coach/api/v1
# Stripe's publishable key (pk_live_… / pk_test_…) for embedded Checkout. Public by design; pass it with --build-arg.
ARG NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=
ENV NEXT_PUBLIC_SITE_URL=$NEXT_PUBLIC_SITE_URL API_INTERNAL_URL=$API_INTERNAL_URL \
    NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY=$NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY NEXT_TELEMETRY_DISABLED=1
RUN npx next build
FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=8080 \
    HOSTNAME=0.0.0.0
RUN apt-get update && apt-get install -y --no-install-recommends tini && rm -rf /var/lib/apt/lists/*
COPY --from=build --chown=node:node /app/.next/standalone ./
COPY --from=build --chown=node:node /app/.next/static ./.next/static
COPY --from=build --chown=node:node /app/public ./public
USER node
EXPOSE 8080
ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server.js"]
