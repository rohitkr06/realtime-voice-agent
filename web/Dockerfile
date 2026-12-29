# Web dashboard (Next.js). Reaches the API over the internal network via
# BACKEND_URL (runtime). NEXT_PUBLIC_* values are inlined at build time.

FROM node:24-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ARG NEXT_PUBLIC_APP_NAME=Yumi
ENV NEXT_PUBLIC_APP_NAME=$NEXT_PUBLIC_APP_NAME
ARG NEXT_PUBLIC_CONTACT_EMAIL=
ENV NEXT_PUBLIC_CONTACT_EMAIL=$NEXT_PUBLIC_CONTACT_EMAIL
ARG NEXT_PUBLIC_MATURE_CONTENT_ENABLED=false
ENV NEXT_PUBLIC_MATURE_CONTENT_ENABLED=$NEXT_PUBLIC_MATURE_CONTENT_ENABLED
# public/ isn't tracked; the runtime stage copies it either way.
# devDependencies stay: `next start` loads next.config.ts, which needs
# `typescript` at runtime (pruned, Next tries to install it and crash-loops).
RUN mkdir -p public && npm run build

FROM node:24-slim
ENV NODE_ENV=production
WORKDIR /app
COPY --from=build /app/package.json /app/next.config.ts ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/.next ./.next
COPY --from=build /app/public ./public
USER node
EXPOSE 3001
CMD ["node_modules/.bin/next", "start", "-p", "3001"]
