FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci && npm cache clean --force
COPY . .
RUN npm run build && npm prune --omit=dev --ignore-scripts --no-audit --no-fund && \
    mkdir -p /runtime/src && \
    cp -a node_modules dist public server shared scripts package.json package-lock.json /runtime/ && \
    cp src/catalog.ts /runtime/src/catalog.ts && \
    cp -a src/illustration /runtime/src/illustration

FROM node:24-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production PORT=3000 DATA_DIR=/data
RUN mkdir -p /data/uploads /backups && chown -R node:node /data /backups
COPY --chown=node:node --from=build /runtime/ ./
USER node
VOLUME ["/data", "/backups"]
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s CMD node -e "fetch('http://127.0.0.1:3000/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "--import", "tsx", "server/index.ts"]
