FROM oven/bun:1-debian AS build

WORKDIR /app

COPY package.json bun.lock tsconfig.json ./
COPY patches ./patches
COPY vendor ./vendor
COPY packages ./packages
COPY plugins ./plugins
COPY apps ./apps

RUN bun install --frozen-lockfile && bun run --cwd apps/web build

FROM oven/bun:1-debian AS runtime

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates git curl bubblewrap socat \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=build /app/package.json /app/bun.lock /app/tsconfig.json ./
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/vendor ./vendor
COPY --from=build /app/packages ./packages
COPY --from=build /app/plugins ./plugins
COPY --from=build /app/apps/server ./apps/server
COPY --from=build /app/apps/web/dist ./apps/web/dist

RUN mkdir -p /data

ENV NODE_ENV=production
ENV PORT=8100
ENV FILES_PORT=8101
ENV BUILDER_DATA=/data

EXPOSE 8100 8101
VOLUME ["/data"]

CMD ["bun", "run", "start"]
