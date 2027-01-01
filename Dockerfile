# Debian, e não Alpine: o onnxruntime da base de referências exige glibc.
FROM node:24-bookworm-slim AS base
WORKDIR /app

FROM base AS build
COPY package.json package-lock.json ./
RUN npm ci --ignore-scripts && npm rebuild esbuild sharp onnxruntime-node
COPY nuxt.config.ts tsconfig.json ./
COPY app app
COPY server server
COPY shared shared
COPY workers workers
COPY public public
RUN npx nuxt build

FROM base AS runtime
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 DATA_DIR=/dados CHROMIUM_PATH=/usr/bin/chromium
RUN apt-get update \
  && apt-get install -y --no-install-recommends chromium ffmpeg fonts-liberation tini \
  && mkdir -p /dados && chown node:node /dados
COPY --from=build --chown=node:node /app/.output .output
COPY --from=build --chown=node:node /app/workers workers
COPY --chown=node:node scripts/redefinir-senha.mjs scripts/redefinir-senha.mjs
USER node
VOLUME /dados
EXPOSE 3000
HEALTHCHECK --interval=15s --timeout=5s --start-period=40s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/saude').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["tini", "--"]
CMD ["node", ".output/server/index.mjs"]
