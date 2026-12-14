# Hub

The Builder server. It runs a Corbits Core node and adds Builder's tenancy,
sign-in, projects, versioned documents and approvals on Postgres. Its worker
runs the coordinator and the plugins' specialists, and it serves the built
interface on the same origin.

## Where it fits

The hub opens a Core node in-process and, unless the worker runs apart
(`WORKER_MODE=external`), an embedded worker that takes the node's runs. When
it starts, it reads every plugin under [`plugins/`][plugins] through
`@corbits-builder/plugin-host`. The worker directs the coordinator in
[`workflows/coordinator`][workflows] and each plugin's agents with tools the
hub supplies. Its code names no plugin, and it shares types with the client
through [`packages/schemas`][schemas]. The [client][client] and the
[interface][web] reach it only over HTTP. Scripts and tests use a few of its
package exports.

## Layout

- `src/server.ts`: the process entry; `src/app.ts` composes the runtime.
- `src/config/`: user-visible wording, model tiers and other settings.
- `src/projects/`, `src/artifacts/`, `src/settings/`, `src/invitations/`,
  `src/audit/`: services and routes for each product area.
- `src/plugins/`: the plugin catalog read from `plugins/`, plugin checks and
  the facts a plan step waits on.
- `src/runs/`: the routes the interface follows runs through: a person's
  message, a run's stream and steps, the conversation, tool approvals.
- `src/worker/`: the embedded worker's directors, run tools and model
  binding.
- `src/answers/`, `src/plans/`, `src/values/`: screen answers, the project's
  plan and its values.
- `src/builds/`, `src/live-app/`: the designer's and coder's sandbox and
  tools, and the live preview.
- `src/db/`: the Drizzle schema and its migration, Builder's tables only; Core
  keeps its own in schema `core`.

## Working on it

The hub needs a real Postgres and reads its settings from `.env.hub`, copied
from `.env.hub.example`; [setup][setup] covers both. `bun run dev` migrates
the database and starts the hub with the interface, and `bun run start` runs
the hub alone. `bun run lint`, `bun run format:check`, `bun run typecheck`
and `bun run test` check it. The
[ownership notes][ownership] say what Corbits Core, Corbits packages and the
hub each own.

[plugins]: https://github.com/corbitsdev/corbits-builder/tree/main/plugins
[workflows]: https://github.com/corbitsdev/corbits-builder/tree/main/workflows/coordinator
[schemas]: https://github.com/corbitsdev/corbits-builder/tree/main/packages/schemas
[client]: https://github.com/corbitsdev/corbits-builder/tree/main/packages/client
[web]: https://github.com/corbitsdev/corbits-builder/tree/main/apps/web
[setup]: https://github.com/corbitsdev/corbits-builder/blob/main/CONTRIBUTING.md#setup
[ownership]: https://github.com/corbitsdev/corbits-builder/blob/main/docs/IMPLEMENTATION.md#who-owns-what
