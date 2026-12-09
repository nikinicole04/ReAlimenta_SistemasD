# Imagen única para los servicios Node.js; SERVICIO elige cuál arranca (api, asignador, emisor, whatsapp-mock).
# Una sola imagen base compartida: las capas se almacenan una vez por nodo (sección 7).
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY common/package.json common/
COPY scripts/package.json scripts/
COPY services/api/package.json services/api/
COPY services/asignador/package.json services/asignador/
COPY services/emisor/package.json services/emisor/
COPY services/whatsapp-mock/package.json services/whatsapp-mock/
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY common common
COPY scripts scripts
COPY db db
COPY services services
ARG SERVICIO=api
ENV SERVICIO=${SERVICIO}
USER node
EXPOSE 3000
CMD ["sh", "-c", "exec node services/${SERVICIO}/src/index.js"]
