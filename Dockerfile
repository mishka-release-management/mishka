# The Mishka App service (#60). See docs/app.md.

FROM node:24-alpine AS build
WORKDIR /src
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable
# The manifests first, so that the install is cached until a dependency changes.
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/app/package.json packages/app/
COPY packages/cli/package.json packages/cli/
COPY packages/core/package.json packages/core/
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages ./packages
RUN pnpm --filter "@mishka-release/app..." run build \
  && pnpm --filter @mishka-release/app --prod deploy --legacy /out

FROM node:24-alpine
# tini is PID 1, so that signals arrive and hooks' processes are reaped. GNU tar unpacks the
# meta repo for hooks, which run in this image's /bin/sh.
RUN apk add --no-cache tar tini
WORKDIR /app
COPY --from=build /out ./
ENV NODE_ENV=production PORT=3000
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+process.env.PORT+'/healthz').then((r)=>process.exit(r.ok?0:1),()=>process.exit(1))"]
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/main.js"]
