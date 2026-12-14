# @corbits-builder/schemas

Owns Arktype schemas and TypeScript types for wire and storage boundaries.

## Public surface

Each contract is a subpath export (for example, `@corbits-builder/schemas/project`):

- Projects and files: `project`, `project-status`, `project-import`, `repository-import`, `app-files`, `artifact`, `download-name`.
- Plans and conversations: `plan`, `conversation`, `activity`, `in-short`, `invitation`.
- Models, settings, and UI: `models`, `settings`, `plugin-settings`, `stylesheet`, `theme-tokens`.
- Plugin internals: `described-schema`, `installed-workflows`.

## Connection

Depends only on `arktype`, `ignore`, and `@intx/types`. `apps/server` validates requests and stored data with it, and `apps/web` and `plugins/*` share the same types. Run `bun run typecheck` at the root after any schema change.
