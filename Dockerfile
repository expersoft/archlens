# The server of archlens: https://github.com/expersoft/archlens/blob/main/docs/GUI.md. Runs without privileges and with
# the root read only; it writes in /data (the bases), /backups and /tmp.
#   docker build -t archlens .
#   docker run --read-only --tmpfs /tmp -v <config>:/config:ro -v archlens:/data -p 5180:5180 archlens

FROM --platform=$BUILDPLATFORM node:22-trixie-slim AS build
WORKDIR /src
COPY apps/gui/package.json apps/gui/package-lock.json apps/gui/
RUN npm --prefix apps/gui ci --no-audit --no-fund
COPY . .
# Nothing here is compiled for a processor: what one builds, the other runs.
RUN npm --prefix apps/gui run build \
 && npm --prefix apps/gui ci --omit=dev --no-audit --no-fund \
 && node scripts/licenses.mjs LICENSES.txt \
 && rm -rf apps/gui/web apps/gui/vite.config.ts apps/gui/tsconfig.json apps/gui/package-lock.json

FROM node:22-trixie-slim
# npm and its kind are for building: here they would only be more to keep up to date.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates git openssh-client tini \
 && rm -rf /var/lib/apt/lists/* /usr/local/lib/node_modules /usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /usr/local/bin/yarn* /opt/yarn* \
 && groupadd --gid 10001 archlens \
 && useradd --uid 10001 --gid 10001 --no-create-home --home-dir /tmp --shell /usr/sbin/nologin archlens \
 && install -d -o 10001 -g 10001 /data /backups \
 && install -d /config \
 && ln -s /app/deploy/image/entrypoint.sh /usr/local/bin/archlens
COPY --from=build /src /app
ENV NODE_ENV=production HOME=/tmp ARCHLENS_LOG_FORMAT=json ARCHLENS_INTERNAL_HOST=0.0.0.0 ARCHLENS_INTERNAL_PORT=9464
ARG VERSION=dev
ARG REVISION=
LABEL org.opencontainers.image.title="archlens" \
      org.opencontainers.image.description="Arquitetura como modelo, diagramas como consultas" \
      org.opencontainers.image.source="https://github.com/expersoft/archlens" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.version="$VERSION" \
      org.opencontainers.image.revision="$REVISION"
# by number: Kubernetes only trusts a number to say that it is not root
USER 10001:10001
WORKDIR /data
EXPOSE 5180 9464
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --start-interval=2s --retries=3 \
  CMD ["node", "-e", "fetch(`http://127.0.0.1:${process.env.ARCHLENS_INTERNAL_PORT}/healthz`).then(r => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# tini: a process 1 ignores the signals it does not handle, and the second SIGTERM must end the server at once
ENTRYPOINT ["tini", "--", "/app/deploy/image/entrypoint.sh"]
CMD ["serve", "--config", "/config/archlens-gui.json", "--host", "0.0.0.0"]
