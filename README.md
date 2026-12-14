# Corbits Builder

Corbits Builder is an app where a person talks to one coordinator that directs sandboxed specialists to build, write, design, test, and publish software and documents.

See [USER_MANUAL.md](USER_MANUAL.md) for the complete user guide, provider setup, and plugin reference.

## Quick start

```sh
bun install
bun run start   # starts apps/server on PORT (default 8100)
bun run web     # starts apps/web and proxies /api to UI_SERVER_ORIGIN
```

Or run the full stack with Docker Compose:

```sh
docker compose -f deploy/compose.yaml up --build
```

## Scripts

| Command | Description |
| --- | --- |
| `bun run start` | Start `apps/server` on `PORT` (default `8100`). |
| `bun run web` | Start the `apps/web` Vite dev server. |
| `bun run lint` | Run `oxlint --type-aware --deny-warnings`. |
| `bun run boundaries` | Verify module and plugin import boundaries with `dependency-cruiser`. |
| `bun run typecheck` | Run TypeScript typechecking (`tsc --noEmit`). |
| `bun run test` | Run unit and integration tests across `apps/`, `packages/`, and `plugins/`. |
| `bun run check` | Run `typecheck`, `lint`, and `boundaries`. |
| `bun run --cwd apps/web build` | Build the production web bundle. |
| `bun run --cwd apps/web build-storybook` | Build Storybook 11 static docs for `apps/web`. |

## Repository layout

| Path | Role |
| --- | --- |
| `apps/server/` | Hono, Drizzle, and Arktype server (`main.ts` plus `core/`, `runtime/`, `session/`, `http/`, `adapters/`, `plugin-host/`, `projects/`). |
| `apps/web/` | Vite, React 19, TanStack Query, CSS Modules, and Storybook 11 web interface. |
| `packages/` | Shared workspace packages: `ai`, `isolation`, `plan`, `plugin`, `plugin-ui`, `publish-contract`, `schemas`, and `zip`. |
| `plugins/` | Ten built-in plugins: `cloudflare`, `coder`, `designer`, `digitalocean`, `exa`, `presenter`, `product`, `publish`, `server`, and `stakeholder-approvals`. |

## Self-Hosting & Upgrading

Corbits Builder runs as a single container (`deploy/Dockerfile`) paired with Postgres 17 (`deploy/compose.yaml`).

### Environment variables

| Variable | Required | Description |
| --- | --- | --- |
| `DATABASE_URL` | Yes | Postgres 17 connection string (for example `postgres://builder:builder@postgres:5432/builder`). |
| `HOST` | No | Bind address for `apps/server` (default `127.0.0.1`; set `0.0.0.0` in Docker). |
| `PORT` | No | Main HTTP port for `apps/server` (default `8100`). |
| `FILES_PORT` | No | Local HTTP port for preview/file serving (default `PORT + 1`). |
| `SERVER_PUBLIC_URL` | Reverse proxy | Public base URL of `apps/server` when hosted behind a reverse proxy (used for trusted origins and OAuth callbacks). |
| `UI_PUBLIC_URL` | Reverse proxy | Public base URL of `apps/web` when hosted behind a reverse proxy (added to trusted origins). |
| `FILES_ORIGIN` | Reverse proxy | Public origin serving built preview files when behind a reverse proxy. |
| `BUILDER_DATA` | No | Directory for project files, artifacts, and local state (defaults to an OS-native user data folder; `/data` in Docker). |
| `BUILDER_ISOLATION` | No | Sandbox target backend (`seatbelt`, `docker`, `apple-container`, or `smolvm`). |
| `BUILDER_SINGLE_USER` | No | Set to `1` for local single-user mode with a one-time boot token. Leave unset for multi-user Better-Auth. |
| `BETTER_AUTH_SECRET` | Multi-user | Random secret signing Better-Auth sessions when `BUILDER_SINGLE_USER` is unset. |
| `CREDENTIAL_ENCRYPTION_KEY` | Upgrading | 32-byte hex key from an existing `origin/main` install so legacy encrypted credentials decrypt and re-seal into the vault. |
| `BUILDER_MIGRATE_LEGACY` | Upgrading | Set to `1` on first boot to also copy a legacy `vault.key` into `BUILDER_DATA`. Database project and credential migration runs idempotently on startup whenever legacy tables exist. |
| `BUILDER_COLLABORATORS` | No | Boolean flag (`1`/`true` or `0`/`false`, default off) enabling multi-user collaborator invitations in Settings. |
| `HF_OAUTH_CLIENT_ID` | No | Hugging Face OAuth client ID for PKCE sign-in in Settings -> Models. |

### Upgrading from `origin/main`

1. Back up your Postgres database and data volume before upgrading.
2. Set `CREDENTIAL_ENCRYPTION_KEY` to your existing encryption key so stored credentials remain readable.
3. Set `BUILDER_MIGRATE_LEGACY=1` in your environment or `.env` file for `deploy/compose.yaml`.
4. Start the new server image. It applies schema migrations and migrates legacy records on startup.
5. Remove `BUILDER_MIGRATE_LEGACY` after the upgrade succeeds.

## Contributing and license

- Read [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) before opening a pull request.
- Report security issues through [SECURITY.md](SECURITY.md).
- Licensed under [GPLv2 with the AI Exception](LICENSE.md).
