# @corbits-builder/coder

Owns code generation and code changes inside the project app workspace.

## Public surface

`plugin.ts` registers the plugin:

- Actions: `build` (first build from filed requirements or build plan) and `change` (edits to existing code).
- App starters: `starters/web-app/` (Bun, Vite, React, Hono) and `starters/bare/` (plain TypeScript on Bun).
- Agent files: `prompt.md`, `src/start.ts`, `src/workspace.ts`, and `src/workspace-map.ts`.

## Connection

Depends on `@corbits-builder/plugin` and `@corbits-builder/schemas`. The coordinator runs it via `builder execute coder build` or `builder execute coder change`. Fix generated-app defects in `prompt.md` or `starters/`.
