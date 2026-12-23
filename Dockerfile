# Stage 1: Build client and server
FROM node:24-slim AS builder
WORKDIR /app

COPY package.json ./
COPY server/package*.json ./server/
COPY client/package*.json ./client/

RUN npm --prefix server ci --no-audit --no-fund && npm --prefix client ci --no-audit --no-fund

COPY server ./server
COPY client ./client

RUN npm --prefix client run build && npm --prefix server run build

# Stage 2: Minimal production runtime (Hugging Face Spaces compatible: port 7860, non-root UID 1000)
FROM node:24-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV PORT=7860
ENV DB_PATH=/tmp/casino.db
ENV ALLOW_DEV_AUTH=false

COPY package.json ./
COPY server/package*.json ./server/
RUN npm --prefix server ci --omit=dev --no-audit --no-fund

COPY --from=builder /app/server/dist ./server/dist
COPY --from=builder /app/client/dist ./client/dist

RUN mkdir -p /data && chmod -R 777 /data /app

EXPOSE 7860

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://localhost:' + (process.env.PORT || 7860) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/dist/index.js"]
