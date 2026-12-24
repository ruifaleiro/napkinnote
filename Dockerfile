# Multi-arch (linux/arm64 + linux/amd64) — compatível com Oracle Cloud Ampere A1 (ARM64) e AMD64
FROM node:22-alpine

WORKDIR /app

# Copia apenas o necessário para a API (zero segredos, sem apps/mobile)
COPY package.json ./
COPY config ./config
COPY packages/ble-protocol/src ./packages/ble-protocol/src
COPY services/api/src ./services/api/src

# Diretório persistente para snapshot durável do beta fechado (permissão restrita)
RUN mkdir -p /data && chown -R node:node /app /data && chmod 700 /data

USER node

ENV API_HOST=0.0.0.0
ENV API_PORT=3000
ENV APP_REGION=BR-SP
ENV NAPKIN_STATE_FILE=/data/napkin-state.json
ENV SEED_DEV_ACCOUNTS=false
ENV DATING_MODE_ENABLED=false

EXPOSE 3000

HEALTHCHECK --interval=15s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/healthz').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "--experimental-strip-types", "services/api/src/server.ts"]
