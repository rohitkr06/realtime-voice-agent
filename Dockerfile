# Backend (NestJS API + voice agent). The web dashboard deploys separately.
# glibc base, not alpine: @livekit/rtc-node ships prebuilt native binaries
# for linux-gnu only.

# Node 24: the undici keep-alive dispatcher (main.ts) must match the undici
# that Node's built-in fetch bundles (7.x from Node 24).
FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json tsconfig.build.json nest-cli.json ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-slim
ENV NODE_ENV=production
# The slim image has no system CA store. Node's own TLS carries its CAs, but
# @livekit/rtc-node (native) verifies HTTPS against the OS store; without it
# the agent can't reach LiveKit ("failed to retrieve region info").
RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
# Recordings are written here (KNOWN_ISSUES S2) — mount a volume.
RUN mkdir -p recordings && chown node:node recordings
USER node
EXPOSE 3000
# Liveness only; point the orchestrator's readiness probe at /health/ready.
HEALTHCHECK --interval=30s --timeout=3s --start-period=20s \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# exec form so SIGTERM reaches Node and live calls are finalized on shutdown.
CMD ["node", "dist/main"]
