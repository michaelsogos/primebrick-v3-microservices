# primebrick-waker — infra-transversal lifecycle adapter (tiering Parte G).
# Bespoke minimal build: the waker is NOT a createMicroservice domain service —
# no DB, no HTTP, no entities — so the pnpm-deploy artifact pipeline does not
# apply. One runtime dependency, vendored in a builder stage; the final image
# carries exactly the sources and the vendored module.
FROM oven/bun:1.1.0-alpine AS deps
WORKDIR /build
COPY package.json ./
RUN bun install --production --no-save --ignore-scripts 2>/dev/null || bun install --production

FROM oven/bun:1.1.0-alpine
WORKDIR /app
COPY --from=deps /build/node_modules ./node_modules
COPY package.json ./
COPY src ./src

ENV NODE_ENV=production
# No port, no healthcheck HTTP — the waker is a pure NATS subscriber.
# Liveness is the process itself; docker restart policy handles the rest.
CMD ["bun", "src/index.ts"]
