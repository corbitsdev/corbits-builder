# Contributing to Builder

Builder is an app where a person talks to one coordinator. The coordinator
delegates work to sandboxed child directors to build, write, design, test, and
publish software and documents on a server built on Corbits Core `0.47.1`
(`createLocalRuntime`).
Start with [README.md](README.md), [USER_MANUAL.md](USER_MANUAL.md), and
[CONTRIBUTING.md](CONTRIBUTING.md).

Run `bun run check` (`typecheck`, `lint`, `boundaries`) and `bun run test`
before saying the tree passes. These conventions are enforced alongside those
checks:

## Layering

Dependencies flow strictly upward through five layers (enforced by
`.dependency-cruiser.cjs` and `lint/rules/`):

- **L0 (Core):** `@corbits-experimental/core*` (`0.47.1`, root catalog). Only
  `packages/ai`, `packages/isolation`, and `apps/server/src/core` import Core.
- **L0.5 (Schemas):** `packages/schemas`, `packages/plan`, `packages/zip`. Pure
  types and helpers with zero upward or Core imports.
- **L1 (Adapters/SDK):** `packages/ai`, `packages/isolation`, `packages/plugin`,
  `packages/plugin-ui`, `packages/publish-contract`. `ai` and `isolation` stay
  independent of each other.
- **L2 (Runtime/Directors):** `apps/server/src/core`,
  `apps/server/src/coordinator`, and the 10 plugins-as-code under `plugins/`
  (`cloudflare`, `coder`, `designer`, `digitalocean`, `presenter`, `product`,
  `publish`, `search`, `server`, `stakeholder-approvals`).
- **L3 (Consumers):** `apps/server` (Hono + Drizzle `bun:sqlite`) and `apps/web`
  (Vite + React 19 + TanStack Query).

## Architecture Rules

- **Build on Corbits Core:** Use Core's `createLocalRuntime` for runs,
  directors, gates, children, compaction, and the event log rather than
  reimplementing them. Core state lives in `core.db` and application state in
  `builder.db` (100% `bun:sqlite`).
- **Shell-only `builder` CLI:** Every agent capability runs through the
  sandboxed `builder` CLI via the single `shell` tool registered in
  `packages/ai/src/agent.ts`. Never add native LLM tools (`defineTool` or
  `createToolsFromHandlers`) outside `packages/ai/src/agent.ts` and tests.
- **Plugins-as-code isolation:** Each child director lives in its own folder
  under `plugins/` (manifest, roles, prompts, actions, screens, skills,
  starters, themes). The host in `apps/` and `packages/` never imports a plugin
  or hardcodes a plugin handle; plugins import only `@corbits-builder/plugin`,
  `@corbits-builder/plugin-ui`, `@corbits-builder/schemas`,
  `@corbits-builder/plan`, `@corbits-builder/publish-contract`, and
  `@corbits-builder/zip`. Packages that only a `.tsx` view imports go in
  `devDependencies`: the web build bundles them, and the server installs without
  them.
- **Coordinator in `apps/server/src/coordinator`:** The coordinator is the one
  agent outside `plugins/`. Add new child director work as a plugin action,
  not a new coordinator tool.
- **Decisions via screen actions:** Anything shown to the person for a decision
  is a screen action whose answer is recorded by the server's answers route.
  Never have an agent report a person's decision.
- **Extend before duplicating:** Extend the existing module, package, API, or
  component before adding an overlapping one. Interface work follows
  [apps/web/AGENTS.md](apps/web/AGENTS.md).
- **Web client transport:** `apps/web` talks to `apps/server` through
  `apps/web/src/api/`.
- **Secrets stay server-side:** Never leak secrets into responses, logs,
  documents, or prompts; the web interface shows only whether a secret is set.
- **Git and style:** Use Conventional Commits (`<type>(<scope>): <description>`),
  one logical change per commit. Comments explain why, not what the code already
  says. Prompts describe the task and domain; turn order, reply termination,
  and loop detection belong to the inference loop.
