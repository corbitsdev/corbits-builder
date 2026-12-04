# Builder: implementation

The technology, package layout and configuration behind
[ARCHITECTURE.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/ARCHITECTURE.md).
To run it locally, see
[DEV.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/DEV.md);
to run it with Docker, see
[SELF_HOST.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/SELF_HOST.md).

## Stack

| Concern           | Choice                                                                |
| ----------------- | --------------------------------------------------------------------- |
| Runtime and tools | Bun (version pinned in `package.json`), `bun fmt`, oxlint             |
| Hub HTTP          | Hono, with `hono-openapi` describing the routes                       |
| Database          | Postgres 17 through drizzle-orm; migrations with drizzle-kit          |
| Sign-in           | better-auth                                                           |
| Schemas           | arktype, shared through `packages/schemas`                            |
| Agent runtime     | Interchange (`@intx/*`)                                               |
| Sandboxes         | `@anthropic-ai/sandbox-runtime` (srt)                                 |
| App repository    | isomorphic-git against the runtime's git smart-HTTP repositories      |
| Documents         | `@corbits/artifacts` storage and migrations                           |
| Interface         | React and Vite with `@corbits/react-ui`                               |
| Client cache      | TanStack Query, persisted to IndexedDB through `idb-keyval`           |
| Logs              | LogTape: JSON lines to the console, and OpenTelemetry when configured |

## Interchange in the hub

The hub runs Interchange's control plane in its own process
([apps/hub/src/app.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/app.ts)).
One Hono app holds the hub's own routes and these Interchange parts: the
database stores from `@intx/db`; the session service, sidecar router and
workflow services from `@intx/hub-sessions`; and the native routes from
`@intx/hub-api` (`mountHubRoutes`).

Every `@intx/*` package resolves to `vendor/interchange`, even one pinned to a
version number. Scripts run with `--conditions=intx-src` so the vendored
packages load from source.

### Sidecars

Agents run on sidecars, which the hub provisions
([apps/hub/src/provisioning/workflow-services.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/provisioning/workflow-services.ts)):

- **Local process sidecars** are always available. The hub spawns them from
  the vendored sidecar app on the same machine, keeps their state under
  `HUB_DATA_DIR`, and restores them after a restart. Each holds up to
  `SIDECAR_LOCAL_MAX_ACTIVE` deployments.
- **Docker sidecars** are added when `SIDECAR_IMAGE` names an image (built
  from the `sidecar` target of
  [deploy/Dockerfile](https://github.com/corbitsdev/corbits-builder/blob/main/deploy/Dockerfile)),
  with memory, process and CPU limits from `SIDECAR_*`.

Placement uses the local sidecar until it is full, then the first matching
sandbox
([apps/hub/src/sidecar/placement.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/sidecar/placement.ts)).
Default lifetimes and retention come from `WORKFLOW_DEFAULT_*`. A completed
run's files are kept for fifteen minutes after it ends, and a failed run's
files for a day.

### Plugins

The hub reads `plugins/` once, when it loads, through
`@corbits-builder/plugin-host`
([apps/hub/src/plugins/catalog.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/plugins/catalog.ts)).
A wrong manifest or action folder stops the hub loading. The hub bundles each
workflow package a plugin declares, and each agent the plugin asks the host to
build from a prompt, once per set of model bindings
([apps/hub/src/workflows/build-packages.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/workflows/build-packages.ts)).
It then installs them into the project's tenant
([apps/hub/src/workflows/install-for-tenant.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/workflows/install-for-tenant.ts)).
A bundle cannot read a folder when it runs. So the bundler swaps the folder
reader for one that carries every file the manifests name, and Bun macros
inline a plugin's skills, starters and themes.

The interface compiles in each plugin's manifest and its actions' definitions,
views and data with `import.meta.glob`
([apps/web/src/pages/workspace/screens/screen-files.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/web/src/pages/workspace/screens/screen-files.ts)),
and nothing else from the folder.

### Hub tools

The tools agents call live in the hub. They reach the hub's API with the
run's own credential:

- documents: `read_artifact`, `write_artifact`
  ([apps/hub/src/artifacts/tools.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/artifacts/tools.ts));
- the coordinator's way to act: `discover`, `execute`, `runs`, `plan` and
  Interchange's `question` in Builder's words
  ([apps/hub/src/plugins/tools.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/plugins/tools.ts)),
  over the logic in `packages/plugin-host/src/coordinator.ts`;
- design validation and filing: `check_design`
  ([apps/hub/src/builds/design-submission.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/builds/design-submission.ts));
- skills: `read_skill`
  ([apps/hub/src/skills/tools.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/skills/tools.ts));
- workspace tools for the designer and coder (files, shell, search, package
  installs, app status, browser)
  ([apps/hub/src/builds/](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/builds)).

The coder's browser tools are Playwright's MCP server inside its sandbox,
limited to loopback; its web search is Exa's MCP server
([apps/hub/src/config/mcp.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/config/mcp.ts)).

### Sandboxes and the live app

The designer's and coder's shell and file tools run under srt
([apps/hub/src/builds/posix-sandbox.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/builds/posix-sandbox.ts)).
srt's sandbox manager is global to its process, so each job uses its own
sidecar process. `check-app` and `check_design` drive a shared Chrome for Testing
headless shell.

The live app
([apps/hub/src/live-app/](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/live-app))
is one host process per open project. It runs the project's `stack.run`
command under srt, behind a proxy that gives each project's app its own port.

### App repository

Each project's app repository is an Interchange asset repository
([apps/hub/src/projects/app-repository.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/projects/app-repository.ts)).
A coder run gets a service token for `refs/heads/main`, and its workspace
clones and pushes with isomorphic-git
([apps/hub/src/builds/app-repository.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/builds/app-repository.ts)).
Environment files, installs and build output never leave the workspace.

## Package layout

| Path                        | Package                             | What it holds                                                    |
| --------------------------- | ----------------------------------- | ---------------------------------------------------------------- |
| `apps/hub`                  | `@corbits-builder/hub`              | The server: routes, services, hub tools, provisioning, live app. |
| `packages/client`           | `@corbits-builder/client`           | The typed client for the hub's API.                              |
| `apps/web`                  | `@corbits-builder/web`              | The interface, built only on the client and the schemas.         |
| `workflows/coordinator`     | `@corbits-builder/coordinator`      | The coordinator's agent, prompt and workflow.                    |
| `packages/plugin`           | `@corbits-builder/plugin`           | The plugin contract every plugin and the hub import.             |
| `packages/plugin-host`      | `@corbits-builder/plugin-host`      | Loading, searching, checking and starting plugins; the plan.     |
| `packages/plugin-ui`        | `@corbits-builder/plugin-ui`        | The shared pieces a screen's view draws with.                    |
| `packages/app-checks`       | `@corbits-builder/app-checks`       | The check scripts a coding or design workspace runs.             |
| `packages/publish-contract` | `@corbits-builder/publish-contract` | The publish contract every target plugin keeps.                  |
| `packages/ssh-publish`      | `@corbits-builder/ssh-publish`      | The SSH release that places on a Debian or Ubuntu machine share. |
| `plugins/*`                 | `@corbits-builder/<folder>`         | One package per plugin: specialists, ready-made plans and packs. |
| `packages/schemas`          | `@corbits-builder/schemas`          | Types and schemas shared by the hub, client and plugins.         |
| `vendor/interchange`        |                                     | Interchange at the pinned revision.                              |
| `deploy/`                   |                                     | The Dockerfile and Compose files.                                |
| `scripts/`                  |                                     | Dev and verification scripts.                                    |
| `skills/`                   |                                     | Agent skills to install Builder and drive it through its API.    |
| `test/integration`, `e2e`   |                                     | Cross-module and full-stack tests.                               |

The coordinator and each plugin with agent code declare their agents and
workflows with Interchange's definition exports (`@intx/agent/authoring`,
`@intx/workflow/definition`). Imports across workspaces use declared
`@corbits-builder/*` exports and `workspace:*` dependencies.
[test/integration/architecture.test.ts](https://github.com/corbitsdev/corbits-builder/blob/main/test/integration/architecture.test.ts)
checks that code imports Interchange by package name and that the interface
never imports the server or the database.

The coder's `web-app` starter is a Bun workspace: a Vite and React client with
`@corbits/react-ui`, a Hono server and a shared schema package. Its `bare`
starter is one TypeScript package on Bun with tests and no framework. Each has
its own `AGENTS.md`
([web-app](https://github.com/corbitsdev/corbits-builder/blob/main/plugins/coder/starter/AGENTS.md),
[bare](https://github.com/corbitsdev/corbits-builder/blob/main/plugins/coder/starters/bare/AGENTS.md))
that tells the coder where each kind of code goes. A first build may also start
from an empty workspace in whatever stack the build plan names.

## Configuration

- **Product name and wording.** The hub's in
  [apps/hub/src/config/](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/config),
  the interface's in
  [apps/web/src/config.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/web/src/config.ts).
  The default name is Builder.
- **Providers, models, roles, tiers and profiles.**
  [apps/hub/src/config/models.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/config/models.ts);
  each model's limits in
  [apps/hub/src/inference/model-limits.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/inference/model-limits.ts).
- **Preferences.**
  [apps/hub/src/config/preferences.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/config/preferences.ts).
- **Environment.** Every variable is described in
  [.env.hub.example](https://github.com/corbitsdev/corbits-builder/blob/main/.env.hub.example) and
  [.env.web.example](https://github.com/corbitsdev/corbits-builder/blob/main/.env.web.example).
- **Schema.**
  [apps/hub/src/db/schema.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/db/schema.ts)
  holds the hub's own tables; identities, grants, approvals and runs are
  Interchange's.

## Vendor policy

`vendor/interchange` is upstream
[Interchange](https://github.com/faremeter/interchange) at the commit in
[vendor/VENDORED_REVISION](https://github.com/corbitsdev/corbits-builder/blob/main/vendor/VENDORED_REVISION),
plus deliberate changes. Only what Builder runs is vendored: the packages
Builder depends on, directly or through other vendored packages, and
`apps/sidecar`, without their tests or the database migration snapshots. The
root `package.json`, `tsconfig.json`, `tsconfig.base.json`, `bunfig.toml` and
`LICENSE` are vendored too. `bun run vendor:verify` rejects anything else.

Each change is its own `(vendor)` commit that also updates
[vendor/interchange.manifest.json](https://github.com/corbitsdev/corbits-builder/blob/main/vendor/interchange.manifest.json).
`bun run vendor:verify` fails on any unrecorded change.

## Who owns what

Builder sits on two sets of packages it does not own. Use what they provide
before you write your own.

- **Interchange** (`@intx/*`) owns running agents: workflows, triggers and
  gates, the agent loop, tools and tool packages, directors and compaction,
  inference providers, mail, approvals, grants and credentials, sidecars and
  isolation, lifetimes and cancellation. Its docs are in
  [Interchange's](https://github.com/faremeter/interchange) `docs/` folder at
  the commit in `vendor/VENDORED_REVISION`. Each package documents itself in
  `vendor/interchange/packages/<name>/`. A vendor design marked as not yet
  built is not a capability; confirm the code exists before you rely on it.
- **Corbits packages** (`@corbits/*`) are shared across Corbits products:
  document storage (`artifacts`), the interface kit (`react-ui`), provider
  adapters and logins, MCP and agent tokens.
- **Builder** owns the product on top: projects and their documents, the
  hub's own routes and tenant state, the coordinator, the plugin contract and
  host, the plugins with their prompts and skills, its tool packages, product
  configuration and the interface.

If a change needs something none of them clearly owns, or something
Interchange or Corbits almost covers, raise it before you build it. It may
belong upstream, in a deliberate vendor change, or in a Corbits package.

Making a credential on the server for a run falls between Interchange and
Builder. Interchange stores credentials and binds them to runs, but has no
route a run can call to get one created. The hub does it in
`apps/hub/src/credentials/`, the one place where the hub writes a plugin's
provider and credential rows itself. This should be raised upstream.

Signing in at a plugin's provider falls between Builder and Corbits. The hub
does it itself (`apps/hub/src/credentials/sign-ins.ts` and
`sign-in-routes.ts`), beside `@corbits/oauth-core/hub`, whose
`mountOAuthLogin`, `mountOAuthCallback` and `createOAuthLoginStore` serve model
logins (`apps/hub/src/inference/oauth-login.ts` mounts the first). Builder
needs five things they do not do: exchange the callback only for the session
that started the sign-in; take the authorize, token and revoke addresses from the
plugin's manifest; save the token as the plugin's `plugin.<name>` credential
under a workspace provider row, replacing a pasted key; keep the client it
registered dynamically, so every sign-in uses the same one; and revoke the
grant at the provider on disconnect. This should be raised with Corbits so the
two can become one.

`@intx/*` packages come from npm where a published version serves. A package
is vendored only when Builder patches it or needs Interchange's main past the
published release.
