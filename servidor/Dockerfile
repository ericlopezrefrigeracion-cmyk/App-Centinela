# Imagen de la API de Centinela. Se arma en GitHub Actions (nunca en el VPS: tiene 512 MB) y se publica en GHCR
# (ESTANDARES.md B1); el VPS solo la descarga. Contexto: la carpeta servidor/.
FROM node:26-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c AS base
RUN npm install -g npm@11.11.0
WORKDIR /app
COPY package.json package-lock.json ./

FROM base AS deps
RUN npm ci --omit=dev --ignore-scripts

FROM base AS build
RUN npm ci --ignore-scripts
COPY tsconfig.json tsup.config.ts ./
COPY src src
RUN npm run build

FROM node:26-bookworm-slim@sha256:c54438ba7af5c051f986abcbd084d07111a0c442343f3c27941806a4dddcb57c
LABEL org.opencontainers.image.source="https://github.com/ericlopezrefrigeracion-cmyk/App-Centinela"
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates curl tzdata && rm -rf /var/lib/apt/lists/*
WORKDIR /app
ENV NODE_ENV=production
# Hora de Buenos Aires para los logs del sistema; el código no depende de esto (lib/fecha.ts).
ENV TZ=America/Argentina/Buenos_Aires
COPY package.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY migraciones ./migraciones
COPY --from=build /app/dist ./dist
USER node
EXPOSE 4100
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 CMD curl -fsS http://localhost:4100/api/salud || exit 1
CMD ["node", "--enable-source-maps", "--max-old-space-size=128", "dist/index.js"]
