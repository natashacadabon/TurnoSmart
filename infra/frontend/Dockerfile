# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
FROM ${NODE_IMAGE} AS base
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS dependencies
COPY package.json package-lock.json ./
COPY .husky/install.mjs .husky/install.mjs
COPY apps/frontend/package.json apps/frontend/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN HUSKY=0 npm ci --include=dev --workspace=apps/frontend --workspace=packages/shared --no-audit --no-fund

FROM dependencies AS build
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
COPY packages/shared/src/ packages/shared/src/
COPY packages/shared/tsconfig.json packages/shared/
RUN npm run build:shared
COPY apps/frontend/src/ apps/frontend/src/
COPY apps/frontend/scripts/ apps/frontend/scripts/
COPY apps/frontend/next.config.ts apps/frontend/tsconfig.json apps/frontend/
RUN --mount=type=bind,source=apps/frontend,target=/frontend-input,readonly \
    mkdir -p apps/frontend/public \
    && if [ -d /frontend-input/public ]; then cp -R /frontend-input/public/. apps/frontend/public/; fi
# Exclusivamente configuración pública: ARG queda visible en metadatos de build.
# Nunca pasar credenciales privadas, tokens Resend/Gemini ni claves service_role.
ARG NEXT_PUBLIC_USE_AZURE=false
ARG NEXT_PUBLIC_API_URL_RENDER
ARG NEXT_PUBLIC_API_URL_AZURE
ARG NEXT_PUBLIC_SUPABASE_URL
ARG NEXT_PUBLIC_SUPABASE_ANON_KEY
RUN npm run build --workspace=apps/frontend \
    && npm run verify:public-build --workspace=apps/frontend \
    && test -f apps/frontend/.next/standalone/apps/frontend/server.js \
    && mkdir -p apps/frontend/public

FROM base AS runtime
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 HOSTNAME=0.0.0.0 PORT=3000
# Parches Debian disponibles: no cambia dependencias npm ni la versión mayor de Node.
# Retries=0 evita la condición vulnerable de APT durante su propia actualización.
RUN apt-get -o Acquire::Retries=0 update \
    && DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=0 upgrade -y --no-install-recommends \
    && rm -rf /var/lib/apt/lists/* \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg \
    && rm -f /usr/bin/apt* /usr/bin/dpkg*
COPY --from=build /app/apps/frontend/.next/standalone/ ./
COPY --from=build /app/apps/frontend/.next/static/ ./apps/frontend/.next/static/
COPY --from=build /app/apps/frontend/public/ ./apps/frontend/public/
COPY infra/frontend/start.mjs ./start.mjs
# Caché efímera escribible sin hacer escribibles los bundles ni .next/server.
RUN rm -rf apps/frontend/.next/cache \
    && ln -s /tmp/turnosmart-next-cache apps/frontend/.next/cache
USER node
EXPOSE 3000
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/login').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "start.mjs"]
