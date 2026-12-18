# Builder: implementation

The technology, package layout and configuration behind
[ARCHITECTURE.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/ARCHITECTURE.md).
To run it locally, see
[DEV.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/DEV.md);
to run it with Docker, see
[SELF_HOST.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/SELF_HOST.md).

## Stack

| Concern           | Choice                                                                    |
| ----------------- | ------------------------------------------------------------------------- |
| Runtime and tools | Bun (version pinned in `package.json`), `bun fmt`, oxlint                 |
| Hub HTTP          | Hono, with `hono-openapi` describing the routes                           |
| Database          | Postgres 17: Builder's tables through drizzle-orm, Core's through its own |
| Sign-in           | better-auth                                                               |
| Schemas           | arktype, shared through `packages/schemas`                                |
| Agent runtime     | Corbits Core (`@corbits-experimental/core*`, from npm)                    |
| Sandboxes         | `@anthropic-ai/sandbox-runtime` (srt)                                     |
| App repository    | A bare git repository per project, written with isomorphic-git            |
| Documents         | `@corbits-builder/artifact-store`, on Builder's own tables                |
| Interface         | React and Vite with `@corbits/react-ui`                                   |
| Client cache      | TanStack Query, persisted to IndexedDB through `idb-keyval`               |
| Logs              | LogTape: JSON lines to the console, and OpenTelemetry when configured     |

## Corbits Core in the hub

Core records every run as an append-only log, decides runs in workers that
hold a lease on them, opens a gate for each question to a person and closes it
on the answer, starts child runs and tells the parent when one ends, and
compacts a conversation that grows too long. Builder uses that and adds the
product around it.

### Processes

```
bun apps/hub/src/server.ts                one Bun.serve
 ├─ Hono app: Builder's routes
 ├─ the Core node (run-control), its stores in Postgres schema `core`
 │    ├─ /internal/core/*                    the executor binding, for external workers
 │    └─ POST /internal/deltas/:runId        live model output from external workers
 ├─ the worker (worker-host), unless WORKER_MODE=external
 │    ├─ directors: the coordinator and one per plugin agent
 │    ├─ ports: inference, access, tools
 │    └─ one sandbox process per open workspace
 └─ the live-app runner and proxy

bun run worker                            optional, any number; same image, environment, database and data volume
 └─ the same worker, deciding runs through the hub's binding with WORKER_TOKEN
```

`createHubServices`
([hub-services.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/hub-services.ts))
builds `HubServices`
([services.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/services.ts))
and every feature on one database and one `RunControl`; `createHubRuntime`
([app.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/app.ts)),
the composition root, adds the Core node, the routes and the embedded worker. An external worker
([worker.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/worker.ts))
builds the same services on its own node over the same stores, and decides
runs through the hub's executor binding. A tool handler calls a hub service as
a function, never over HTTP.

Live model output is not part of a run's log. The inference port streams each
text, thinking or tool-call fragment into an `InferenceDeltaSink`. In the hub
that is the in-memory delta bus
([runs/delta-bus.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/runs/delta-bus.ts)),
which the run stream merges with the run's events. An external worker posts
its fragments to the hub's delta relay in batches; the relay accepts them only
from the worker holding the run's lease, and drops fragments of a call whose
outcome is already recorded. Fragments are lossy by design: the finished turn
in the log is what counts. Because the bus is in memory, one hub process serves
live text.

### The seam

Five packages are the only importers of `@corbits-experimental/core*`. Everything they
export to the rest of Builder is a Builder type.

| Package                                | What it is                                                                                                                                             |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@corbits-builder/run-control`         | The Core node in process and `RunControl`: start, send, answer, cancel, erase, status, gates, conversation, events and follow, for one `Actor`.        |
| `@corbits-builder/agent-runtime`       | Turns a Builder agent description into a Core director: prompt variants, supervision (finish checks, held replies, brakes), delegation, compaction.    |
| `@corbits-builder/worker-host`         | The Core worker with Builder's ports: model binding, tool policy, host and plugin tools, MCP servers, the delta sink.                                  |
| `@corbits-builder/inference-providers` | One inference port per provider kind (Anthropic, OpenAI-compatible, OpenAI Responses, Codex, xAI, Google), with retries, resampling and failure codes. |
| `@corbits-builder/workspace-tools`     | The file and shell tools, built from Core's POSIX tools, that run in a workspace's sandbox process.                                                    |

Hub feature code knows runs only as `RunControl`. Only `apps/hub/src/worker/`
imports the worker-side packages, and it may import their types elsewhere.
Every `RunControl` call carries an `Actor` scoped to the labels of the tenant
the route resolved; every run carries the labels `workspace` and `project`,
and Core refuses a run outside the actor's scope.

### Runs and delegation

Each project has one active coordinator run
([projects/coordinators.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/projects/coordinators.ts)),
recorded in `project_coordinator` before Core has started it and started by
the first message. A coordinator run that has ended, or that rests long past
`COORDINATOR_ROTATE_AT_EVENTS` with no child at work, is replaced on the next
message by a run that opens on the earlier conversation. A model failure of the
coordinator becomes a reply, so the conversation stays usable.

A specialist is a child run of the coordinator. `execute` admits the start
([projects/delegation.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/projects/delegation.ts)):
it checks the slot, derives the child's run id from the parent run, the call
and the slot, and records a `run_action` row under it. The delegation layer of
the coordinator's director then spawns the child. When the child ends, Core
hands the end to the coordinator, which shows it as the hub's note and is asked
again. Running the same tool call twice starts nothing twice.

A question or a screen is a gate. Only the answers route and the approvals
route answer gates, as the person; `gate_answer` is claimed before a screen's
effects apply, so a second answer applies nothing.

### Plugins

The hub reads `plugins/` once, when it loads, through
`@corbits-builder/plugin-host`
([apps/hub/src/plugins/catalog.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/plugins/catalog.ts)).
A wrong manifest or action folder stops the hub loading. The worker builds one
director per agent a plugin declares, under the ref
`specialist/<plugin>/<agent>`
([apps/hub/src/worker/directors.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/worker/directors.ts)).
A director names a logical source, not a model: the project's model is bound on
every call, so changing a project's model applies to the next request of a
running agent. A changed agent definition takes over the runs in flight.

The interface compiles in each plugin's manifest and its actions' definitions,
views and data with `import.meta.glob`
([apps/web/src/pages/workspace/screens/screen-files.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/web/src/pages/workspace/screens/screen-files.ts)),
and nothing else from the folder.

### Hub tools

The tools agents call are in
[apps/hub/src/worker/tools/](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/worker/tools):

- the coordinator's: `discover`, `execute`, `runs`, `plan`, `question`,
  `read_artifact` and `read_file`, over the logic in
  `packages/plugin-host/src/coordinator.ts`;
- documents: `read_artifact`, `write_artifact`;
- skills: `read_skill`;
- `report_blocked`, and `read_file` of a tool result that was cut short;
- workspace tools for the designer and coder (files, shell, search, package
  installs, app status, browser, `check_design`), in
  [apps/hub/src/builds/](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/builds).

A plugin's own tools are the list its tools module exports, each made with
`defineTool` from `@corbits-builder/plugin/tools`. A handler gets a `ToolContext`: the run's
`hub` (the project's values, the saved app, server keys, saved results,
filing), its workspace, and its credentials as an origin-pinned `fetch` or a
host-pinned `exec`, never as bytes. A tool declares its approval policy with
it: `approval: "ask"` asks the person, and `guard` may hold the call on a
screen ([worker/tool-policy.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/worker/tool-policy.ts)).
Every hub-changing handler is idempotent on its call id, because a worker that
dies mid-call runs the call again.

The coder's browser tools are Playwright's MCP server inside its sandbox,
limited to loopback; its web search is Exa's MCP server
([apps/hub/src/config/mcp.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/config/mcp.ts),
[apps/hub/src/worker/mcp.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/worker/mcp.ts)).

### Sandboxes and the live app

A workspace belongs to a project slot, not to a run, so installed packages stay
between runs
([builds/project-workspace.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/builds/project-workspace.ts)).
The designer's and coder's shell and file tools run in that workspace under
srt, in a sandbox process of its own
([builds/sandbox-host.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/builds/sandbox-host.ts),
[builds/posix-child.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/builds/posix-child.ts)),
because srt's sandbox manager is global to its process. A run that ends without
its work saved leaves the slot marked dirty, and the next run to open it starts
again from the saved app. `check-app` and `check_design` drive a shared Chrome
for Testing headless shell.

The live app
([apps/hub/src/live-app/](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/live-app))
is one hub-owned process per open project. It runs the project's `stack.run`
command under srt, behind a proxy that gives each project's app its own port.

### App repository

Each project's saved app is a bare git repository at
`app-repositories/<projectId>.git` on the data volume, read and written in
process through `@corbits-builder/app-repository`
([projects/app-repository.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/projects/app-repository.ts)).
Environment files, installs and build output never leave the workspace.

### Trust boundary

The worker's code is Builder's own and trusted: the coordinator, every plugin
agent and every plugin tool. While a tool uses a credential, its material is in
the worker's memory, and every use is recorded with the run, the handle and the
call. What the model directs (shell commands, file writes, checks, the browser)
runs in the sandbox. Core's isolation and secrets ports are not used; running
untrusted tool code would need them.

## Package layout

| Path                               | Package                                | What it holds                                                    |
| ---------------------------------- | -------------------------------------- | ---------------------------------------------------------------- |
| `apps/hub`                         | `@corbits-builder/hub`                 | The server: routes, services, the worker's tools, the live app.  |
| `apps/web`                         | `@corbits-builder/web`                 | The interface, built only on the client and the schemas.         |
| `packages/client`                  | `@corbits-builder/client`              | The typed client for the hub's API.                              |
| `workflows/coordinator`            | `@corbits-builder/coordinator`         | The coordinator as data: prompt, source and fixed tools.         |
| `packages/run-control`             | `@corbits-builder/run-control`         | The Core node and `RunControl` (seam).                           |
| `packages/agent-runtime`           | `@corbits-builder/agent-runtime`       | Agent descriptions to Core directors (seam).                     |
| `packages/worker-host`             | `@corbits-builder/worker-host`         | The Core worker with Builder's ports (seam).                     |
| `packages/inference-providers`     | `@corbits-builder/inference-providers` | One inference port per provider kind (seam).                     |
| `packages/workspace-tools`         | `@corbits-builder/workspace-tools`     | File and shell tools for the sandbox (seam).                     |
| `packages/credential-vault`        | `@corbits-builder/credential-vault`    | Encrypted credentials, mediated use, OAuth sign-in and refresh.  |
| `packages/artifact-store`          | `@corbits-builder/artifact-store`      | Documents and their versions.                                    |
| `packages/app-repository`          | `@corbits-builder/app-repository`      | The bare git repository of a project's saved app.                |
| `packages/log`                     | `@corbits-builder/log`                 | The logger every package writes through.                         |
| `packages/plugin`                  | `@corbits-builder/plugin`              | The plugin contract and tool contract every plugin imports.      |
| `packages/plugin-host`             | `@corbits-builder/plugin-host`         | Loading, searching, checking and starting plugins; the plan.     |
| `packages/plugin-ui`               | `@corbits-builder/plugin-ui`           | The shared pieces a screen's view draws with.                    |
| `packages/app-checks`              | `@corbits-builder/app-checks`          | The check scripts a coding or design workspace runs.             |
| `packages/publish-contract`        | `@corbits-builder/publish-contract`    | The publish contract every target plugin keeps.                  |
| `packages/ssh-publish`             | `@corbits-builder/ssh-publish`         | The SSH release that places on a Debian or Ubuntu machine share. |
| `packages/schemas`                 | `@corbits-builder/schemas`             | Types and schemas shared by the hub, client and plugins.         |
| `packages/plan`                    | `@corbits-builder/plan`                | The rules of a project's plan.                                   |
| `packages/environment`             | `@corbits-builder/environment`         | Reading and checking a process's environment.                    |
| `packages/pdf`, `slidedeck`, `zip` | `@corbits/pdf`, `slidedeck`, `zip`     | Corbits packages kept in this repository.                        |
| `plugins/*`                        | `@corbits-builder/<folder>`            | One package per plugin: specialists, ready-made plans and packs. |
| `deploy/`                          |                                        | The Dockerfile and Compose files.                                |
| `scripts/`                         |                                        | Dev and verification scripts.                                    |
| `skills/`                          |                                        | Agent skills to install Builder and drive it through its API.    |
| `test/integration`, `e2e`          |                                        | Cross-module and full-stack tests.                               |

Imports across workspaces use declared `@corbits-builder/*` exports and
`workspace:*` dependencies.
[.dependency-cruiser.cjs](https://github.com/corbitsdev/corbits-builder/blob/main/.dependency-cruiser.cjs)
(`bun run boundaries`) enforces the layers in
[ARCHITECTURE.md](https://github.com/corbitsdev/corbits-builder/blob/main/docs/ARCHITECTURE.md#layers-and-what-may-import-what).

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
- **Agents.** Turn bounds, budgets and the wording agents are shown in
  [apps/hub/src/config/agents.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/config/agents.ts).
- **Providers, models, roles, tiers and profiles.**
  [apps/hub/src/config/models.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/config/models.ts);
  each model's limits in
  [apps/hub/src/inference/model-limits.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/inference/model-limits.ts).
- **Preferences.**
  [apps/hub/src/config/preferences.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/config/preferences.ts).
- **Environment.** Every variable is described in
  [.env.hub.example](https://github.com/corbitsdev/corbits-builder/blob/main/.env.hub.example) and
  [.env.web.example](https://github.com/corbitsdev/corbits-builder/blob/main/.env.web.example).
  The hub needs `DATABASE_URL` (or the `DB_*` values), `BETTER_AUTH_SECRET` and
  `CREDENTIAL_ENCRYPTION_KEY`; an external worker also needs `WORKER_TOKEN` and
  `HUB_INTERNAL_URL`, with `WORKER_MODE=external` and the same `WORKER_TOKEN`
  on the hub.
- **Schema.**
  [apps/hub/src/db/schema.ts](https://github.com/corbitsdev/corbits-builder/blob/main/apps/hub/src/db/schema.ts)
  holds Builder's tables in the `public` schema: identities and tenancy,
  projects, documents, credentials, approvals and the records of runs' actions.
  Runs and their logs are Core's, in the `core` schema; Builder reads them only
  through `RunControl`.

## Corbits Core

Core is the npm dependency `@corbits-experimental/core*`. Every Core package a
Builder package declares names it as `catalog:`, and the root `package.json`
catalog pins all of them to one Core version, so they always move together.
Core publishes its TypeScript source, so `bun run typecheck` checks Core's
source with Builder's own compiler options as part of every program that
imports it.

A change Builder needs from Core is made in Core and published; Builder then
raises the catalog version and runs `bun install`. Nothing here patches Core.

## Who owns what

Builder sits on two sets of packages it does not own. Use what they provide
before you write your own.

- **Corbits Core** (`@corbits-experimental/core*`) owns running agents: runs and their logs,
  directors and the agent loop, gates, child runs, compaction, leases and
  workers, the inference and tools ports, and the provider adapters for
  Anthropic and OpenAI-compatible APIs. Each package documents itself in its
  `README.md` under `node_modules/@corbits-experimental/`. A design in Core's spec
  that is not yet built is not a capability; confirm the code exists before you
  rely on it.
- **Corbits packages** (`@corbits/*`) are shared across Corbits products: the
  interface kit `react-ui` from npm, and `pdf`, `slidedeck` and `zip`, kept in
  `packages/`.
- **Builder** owns the product on top: projects and their documents, tenancy
  and access, the coordinator, the plugin contract and host, the plugins with
  their prompts and skills, credentials and their mediated use, sign-ins at
  providers, the provider kinds Core does not ship (OpenAI Responses, Codex,
  xAI, Google), live model output, the app repository, product configuration
  and the interface.

If a change needs something none of them clearly owns, or something Core
almost covers, raise it before you build it. It may belong in Core, in a
Corbits package, or in Builder.

Several things fall between Core and Builder today and are Builder's:

- Live model output between processes. Core does not carry an intent's partial
  result to a reader; Builder's delta sink and relay do, which is why one hub
  process serves live text.
- Holding a tool call on a person before it runs. Builder's access adapter asks
  for a tool that declares `approval: "ask"` or a `guard`; refusals stay in the
  tool's handler.
- Credentials. Core's secrets port delivers material to an isolated tool;
  Builder's tools run in the trusted worker and get mediated use from
  `@corbits-builder/credential-vault`, which also resolves an optional handle
  to nothing and picks up a rotated credential on the next call.
- A working directory per run. Builder resolves a run's workspace from its
  project and slot in its own tool layer.
