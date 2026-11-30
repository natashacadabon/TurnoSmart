# syntax=docker/dockerfile:1
ARG NODE_IMAGE=node:22-bookworm-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb
FROM ${NODE_IMAGE} AS base
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app

FROM base AS dependencies
COPY package.json package-lock.json ./
COPY .husky/install.mjs .husky/install.mjs
COPY apps/backend/package.json apps/backend/package.json
COPY packages/shared/package.json packages/shared/package.json
RUN HUSKY=0 PRISMA_SKIP_POSTINSTALL_GENERATE=true npm ci --include=dev \
    --workspace=apps/backend --workspace=packages/shared --no-audit --no-fund

FROM dependencies AS build
COPY apps/backend/src/ apps/backend/src/
COPY apps/backend/scripts/ apps/backend/scripts/
COPY apps/backend/tsconfig*.json apps/backend/prisma.config.ts apps/backend/
COPY apps/backend/prisma/schema.prisma apps/backend/prisma/schema.prisma
COPY packages/shared/src/ packages/shared/src/
COPY packages/shared/tsconfig.json packages/shared/
# generate no conecta: no secretos, migraciones ni seed dentro del build.
RUN DATABASE_URL=postgresql://build@127.0.0.1:1/build \
    npm run prisma:generate --workspace=apps/backend \
    && npm run build:shared && npm run build --workspace=apps/backend \
    && find apps/backend/dist packages/shared/dist -type f \
       \( -name '*.map' -o -name '*.d.ts' \) -delete
# npm puede ubicar el cliente dentro del workspace; resolverlo en lugar de asumir hoisting.
RUN node --input-type=module -e "import {createRequire} from 'node:module'; import {dirname} from 'node:path'; import {cpSync} from 'node:fs'; const backend=createRequire('/app/apps/backend/package.json'); const client=createRequire(backend.resolve('@prisma/client')); cpSync(dirname(client.resolve('.prisma/client/default')), '/prisma-client', {recursive:true});"

FROM base AS production-dependencies
COPY package.json package-lock.json ./
COPY .husky/install.mjs .husky/install.mjs
COPY apps/backend/package.json apps/backend/package.json
COPY packages/shared/package.json packages/shared/package.json
# Los peers de generación (Prisma CLI/TypeScript) no se necesitan para ejecutar el cliente.
RUN HUSKY=0 PRISMA_SKIP_POSTINSTALL_GENERATE=true npm ci --omit=dev --omit=optional --omit=peer \
    --workspace=apps/backend --workspace=packages/shared --no-audit --no-fund \
    && npm cache clean --force

FROM base AS runtime
ENV NODE_ENV=production PORT=10000
RUN apt-get -o Acquire::Retries=0 update \
    && DEBIAN_FRONTEND=noninteractive apt-get -o Acquire::Retries=0 upgrade -y --no-install-recommends \
    && rm -rf /var/lib/apt/lists/* \
    && rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack /opt/yarn-* \
    && rm -f /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn /usr/local/bin/yarnpkg
COPY --from=production-dependencies /app/package.json ./package.json
COPY --from=production-dependencies /app/node_modules/ ./node_modules/
COPY --from=production-dependencies /app/apps/backend/ ./apps/backend/
COPY --from=production-dependencies /app/packages/shared/ ./packages/shared/
RUN --mount=type=bind,from=build,source=/prisma-client,target=/prisma-client,readonly \
    node --input-type=module -e "import {createRequire} from 'node:module'; import {dirname,join} from 'node:path'; import {cpSync} from 'node:fs'; const backend=createRequire('/app/apps/backend/package.json'); const modules=join(dirname(backend.resolve('@prisma/client/package.json')), '..', '..'); cpSync('/prisma-client', join(modules, '.prisma/client'), {recursive:true});"
COPY --from=build /app/apps/backend/dist/ ./apps/backend/dist/
COPY --from=build /app/packages/shared/dist/ ./packages/shared/dist/
USER node
EXPOSE 10000
STOPSIGNAL SIGTERM
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+process.env.PORT+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "apps/backend/dist/index.js"]
