# Corbits Builder

Corbits Builder is an app where a person talks to one coordinator. The coordinator delegates work to sandboxed child directors to build, write, design, test, and publish software and documents.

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

| Command                                  | Description                                                                 |
| ---------------------------------------- | --------------------------------------------------------------------------- |
| `bun run start`                          | Start `apps/server` on `PORT` (default `8100`).                             |
| `bun run web`                            | Start the `apps/web` Vite dev server.                                       |
| `bun run desktop`                        | Start the macOS desktop app; see [apps/desktop](apps/desktop/README.md).    |
| `bun run lint`                           | Run `oxlint --type-aware --deny-warnings`.                                  |
| `bun run boundaries`                     | Verify module and plugin import boundaries with `dependency-cruiser`.       |
| `bun run typecheck`                      | Run TypeScript typechecking (`tsc --noEmit`).                               |
| `bun run test`                           | Run unit and integration tests across `apps/`, `packages/`, and `plugins/`. |
| `bun run check`                          | Run `typecheck`, `lint`, and `boundaries`.                                  |
| `bun run --cwd apps/web build`           | Build the production web bundle.                                            |
| `bun run --cwd apps/web build-storybook` | Build Storybook 11 static docs for `apps/web`.                              |

## Visual evidence

A **story** is a small example file (`*.stories.tsx`) that shows one screen or component in one fixed state. The visual evidence pipeline photographs stories, not the running app, so a screen that has no story is never checked.

To compare your branch with a base locally:

```sh
bun run visual:local origin/main --workers=5
```

The base is the merge base of your branch and the ref you pass. Output goes to `test-results/visual/`; open `report.html` there. Staged and uncommitted changes are included, and the report says so. CI runs the same capture on pull requests that touch the web app, packages, plugins or the workflow, at a desktop width (1440 px) and a phone width (390 px), in light mode.

A run photographs the stories that import a changed file, directly or through other files, and nothing else. It reads each revision's imports with dependency-cruiser and captures every story it reaches, up to 80. Past that it keeps the ones closest to the change: the pages it reaches, the story files it edits, then the nearest components, dealt one story file at a time so no file takes every place. A change that reaches everything is spread across story files. The report says how many were left out. A change to the Storybook preview, the Storybook or Vite config, or a dependency or TypeScript settings file reaches every story. So does a change that reaches a plugin's `plugin.ts` or `definition.ts`, which the preview loads for every story. Only differences are shown in full; unchanged stories are counted. A pull request that reaches no story gets no comment. A later push to the same pull request reuses the "before" pictures, so it takes about half the capture time. They are taken again when the merge base, the capture code, the browser or the runner image changes. Stories with a play function (an interaction test) are never captured, since some cannot finish in an automated run. The report counts them, and also lists changed images or fonts that no import leads to.

## Repository layout

| Path            | Role                                                                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/server/`  | Hono, Drizzle (`bun:sqlite`), Corbits Core, and Arktype server (`main.ts` plus `auth/`, `coordinator/`, `core/`, `credentials/`, `db/`, `plugins/`, `projects/`, `settings/`). |
| `apps/web/`     | Vite, React 19, TanStack Query, CSS Modules, and Storybook 11 web interface.                                                                                                   |
| `apps/desktop/` | Electron shell that runs `apps/server` as a sidecar and shows the web interface in its windows.                                                                                |
| `packages/`     | Shared workspace packages: `ai`, `isolation`, `plan`, `plugin`, `plugin-ui`, `publish-contract`, `schemas`, and `zip`.                                                         |
| `plugins/`      | Eleven built-in plugins: `cloudflare`, `coder`, `designer`, `digitalocean`, `native-apps`, `presenter`, `product`, `publish`, `search`, `server`, and `stakeholder-approvals`. |

## Self-Hosting & Upgrading

Corbits Builder runs as a single container (`deploy/Dockerfile` and `deploy/compose.yaml`) with embedded SQLite (`builder.db` and `core.db`) stored in `/data` (`BUILDER_DATA`). No external database container is required.

### Environment variables

| Variable                    | Required      | Description                                                                                                                                                       |
| --------------------------- | ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BUILDER_DATA`              | No            | Directory for SQLite databases (`builder.db`, `core.db`), vault key, project files, and artifacts (defaults to an OS-native user data folder; `/data` in Docker). |
| `BUILDER_DB_PATH`           | No            | Optional override for the `builder.db` SQLite file path (defaults to `<BUILDER_DATA>/builder.db`).                                                                |
| `HOST`                      | No            | Bind address for `apps/server` (default `127.0.0.1`; set `0.0.0.0` in Docker).                                                                                    |
| `PORT`                      | No            | Main HTTP port for `apps/server` (default `8100`).                                                                                                                |
| `FILES_PORT`                | No            | Local HTTP port for preview/file serving (default `PORT + 1`).                                                                                                    |
| `SERVER_PUBLIC_URL`         | Reverse proxy | Public base URL of `apps/server` when hosted behind a reverse proxy (used for trusted origins and OAuth callbacks).                                               |
| `UI_PUBLIC_URL`             | Reverse proxy | Public base URL of `apps/web` when hosted behind a reverse proxy (added to trusted origins).                                                                      |
| `FILES_ORIGIN`              | Reverse proxy | Public origin serving built preview files when behind a reverse proxy.                                                                                            |
| `BUILDER_ISOLATION`         | No            | Sandbox target backend (`auto`, `seatbelt`, `docker`, `apple-container`, or `smolvm`).                                                                            |
| `BUILDER_SINGLE_USER`       | No            | Set to `1` for local single-user mode with a one-time boot token. Leave unset for multi-user Better-Auth.                                                         |
| `BETTER_AUTH_SECRET`        | Multi-user    | Random secret signing Better-Auth sessions when `BUILDER_SINGLE_USER` is unset.                                                                                   |
| `CREDENTIAL_ENCRYPTION_KEY` | Upgrading     | 32-byte hex key from an existing `origin/main` install so legacy encrypted credentials decrypt and re-seal into the vault.                                        |
| `BUILDER_COLLABORATORS`     | No            | Boolean flag (`1`/`true` or `0`/`false`, default off) enabling multi-user collaborator invitations in Settings.                                                   |
| `BUILDER_STOP_ON_STDIN_EOF` | No            | Boolean flag (default off) set by the desktop app: the server shuts down when its stdin closes, so it stops when its launcher dies.                               |
| `HF_OAUTH_CLIENT_ID`        | No            | Hugging Face OAuth client ID for PKCE sign-in in Settings -> Models.                                                                                              |

### Upgrading from `origin/main`

1. Back up your `BUILDER_DATA` directory (including `builder.db`, `core.db`, and `vault.key`) before upgrading.
2. Set `CREDENTIAL_ENCRYPTION_KEY` to your existing encryption key so stored credentials remain readable.
3. Start the new server image. It applies SQLite schema migrations on startup.

## Contributing and license

- Read [CONTRIBUTING.md](CONTRIBUTING.md) and [AGENTS.md](AGENTS.md) before opening a pull request.
- Report security issues through [SECURITY.md](SECURITY.md).
- Licensed under [GPLv2 with the AI Exception](LICENSE.md).
