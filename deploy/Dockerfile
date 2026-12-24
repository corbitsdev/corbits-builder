FROM --platform=$BUILDPLATFORM oven/bun:1.4.5-debian AS build

WORKDIR /app

COPY package.json bun.lock tsconfig.json ./
COPY patches ./patches
COPY packages ./packages
COPY plugins ./plugins
COPY apps ./apps

RUN bun install --frozen-lockfile && bun run --cwd apps/web build

FROM oven/bun:1.4.5-debian AS deps

WORKDIR /app

COPY package.json bun.lock ./
COPY patches ./patches
# apps/web is left out on purpose: the server serves its built files and needs none of its packages.
COPY packages/ai/package.json ./packages/ai/package.json
COPY packages/isolation/package.json ./packages/isolation/package.json
COPY packages/plan/package.json ./packages/plan/package.json
COPY packages/plugin/package.json ./packages/plugin/package.json
COPY packages/plugin-ui/package.json ./packages/plugin-ui/package.json
COPY packages/publish-contract/package.json ./packages/publish-contract/package.json
COPY packages/schemas/package.json ./packages/schemas/package.json
COPY packages/zip/package.json ./packages/zip/package.json
COPY plugins/cloudflare/package.json ./plugins/cloudflare/package.json
COPY plugins/coder/package.json ./plugins/coder/package.json
COPY plugins/designer/package.json ./plugins/designer/package.json
COPY plugins/digitalocean/package.json ./plugins/digitalocean/package.json
COPY plugins/presenter/package.json ./plugins/presenter/package.json
COPY plugins/product/package.json ./plugins/product/package.json
COPY plugins/publish/package.json ./plugins/publish/package.json
COPY plugins/search/package.json ./plugins/search/package.json
COPY plugins/server/package.json ./plugins/server/package.json
COPY plugins/stakeholder-approvals/package.json ./plugins/stakeholder-approvals/package.json
COPY apps/server/package.json ./apps/server/package.json

# Without the plugins' sources here, the root postinstall that bundles their skills cannot run.
RUN bun install --frozen-lockfile --production --ignore-scripts

FROM oven/bun:1.4.5-slim AS runtime

# Debian fixes reach the image through the upgrade below, which the build cache would otherwise keep
# at an old day's packages. The Publish workflow passes a new value for each run.
ARG RUNTIME_CACHE_ID

RUN apt-get update \
  && apt-get upgrade -y --no-install-recommends \
  && apt-get install -y --no-install-recommends ca-certificates git curl bubblewrap socat ripgrep openssh-client netcat-openbsd \
    libasound2 libatk-bridge2.0-0 libcups2 libgbm1 libnss3 libpango-1.0-0 libcairo2 libxcomposite1 libxdamage1 libxfixes3 libxkbcommon0 libxrandr2 \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --from=build /app/package.json /app/bun.lock /app/tsconfig.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/plugins ./plugins
COPY --from=build /app/apps/server ./apps/server
COPY --from=build /app/apps/web/dist ./apps/web/dist
# The product's version, which the server reports beside the interface's own.
COPY --from=build /app/apps/web/package.json ./apps/web/package.json

RUN mkdir -p /data

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8100
ENV FILES_PORT=8101
ENV BUILDER_DATA=/data

EXPOSE 8100 8101 1455
VOLUME ["/data"]

# ChatGPT (1455) sends a subscription login back to a fixed localhost port, where the
# server listens on loopback only. When the container has a non-loopback IPv4 address,
# socat carries the published port from it to loopback; under --network=host, skip socat.
CMD ["sh", "-c", "ip=''; for a in $(hostname -i 2>/dev/null); do case \"$a\" in 127.*|*:*|'') ;; [0-9]*.[0-9]*.[0-9]*.[0-9]*) ip=$a; break ;; esac; done; if [ -n \"$ip\" ]; then socat TCP-LISTEN:1455,bind=\"$ip\",fork,reuseaddr TCP:127.0.0.1:1455 & fi; exec bun run start"]
