# syntax=docker/dockerfile:1.7

# ─── deps stage ───
FROM node:20-alpine AS deps
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app
COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund

# ─── builder ───
FROM node:20-alpine AS builder
RUN apk add --no-cache libc6-compat openssl
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY --from=deps /app/node_modules ./node_modules
COPY . .
RUN npx prisma generate
RUN npm run build

# ─── runtime ───
FROM node:20-alpine AS runner
RUN apk add --no-cache openssl ca-certificates tini && \
    addgroup --system --gid 1001 nodejs && \
    adduser --system --uid 1001 nationagent
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0

# Copy standalone build output
COPY --from=builder --chown=nationagent:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nationagent:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nationagent:nodejs /app/public ./public

# Prisma needs the schema + migrations + generated client at runtime
COPY --from=builder --chown=nationagent:nodejs /app/prisma ./prisma
COPY --from=builder --chown=nationagent:nodejs /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder --chown=nationagent:nodejs /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder --chown=nationagent:nodejs /app/node_modules/prisma ./node_modules/prisma

# Worker process: the standalone server already runs the worker in-process when
# RUN_WORKER_IN_WEB=true. For a dedicated worker container we set WORKER_ONLY=true
# and reuse the same server.js entrypoint — instrumentation.register() handles the rest.
# No extra files needed; the standalone build already bundles bullmq+ioredis.

# Entrypoint runs migrations then starts the server
COPY --chown=nationagent:nodejs docker-entrypoint.sh /usr/local/bin/entrypoint.sh
RUN chmod +x /usr/local/bin/entrypoint.sh

# Data dir for SQLite (when DATABASE_URL points here)
RUN mkdir -p /data && chown nationagent:nodejs /data
VOLUME ["/data"]

USER nationagent
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- http://localhost:3000/api/health || exit 1

ENTRYPOINT ["/sbin/tini", "--", "/usr/local/bin/entrypoint.sh"]
CMD ["node", "server.js"]
