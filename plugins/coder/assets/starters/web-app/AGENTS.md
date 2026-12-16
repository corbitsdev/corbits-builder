# This app

A Bun workspace:

- `client/`: Vite, React, React Router, TanStack Query, Tailwind CSS v4 and the `@corbits/react-ui` kit, reaching the server only through `/api`.
- `server/`: Hono on Bun, every route under `/api`.
- `packages/shared/`: zod schemas for what crosses the wire, used by both sides.

## Conventions

- `client/src/api.ts` holds the queries, and `getJson` and `sendJson`, which parse each response with its shared schema.
- `QueryState` (`client/src/components/query-state.tsx`) renders a query's loading, error and empty states. Failed mutations already show a toast.
- `serveClient(app)` in `server/src/index.ts` stays after every `/api` route: it serves the built client and a JSON 404 for unknown `/api` paths.
- `createStore(name, schema, initial)` (`server/src/store.ts`) keeps a collection as validated JSON under `server/data`. Data the app ships with goes in `server/src/data/`.
- Server routes validate inputs with `packages/shared/src/index.ts` `zod` schemas and return `{ error }` on 4xx responses.
- Parse every route output through its shared `zod` schema, and coerce SQLite `0`/`1` integers to booleans first.
- Write API route integration tests that prove server requirements and multi-step state invariants, such as transfers or balance updates.
- Point tests at an isolated temp directory or `:memory:` database, and never mutate live `server/data/` files.

## The UI kit

Build screens from the kit. `client/react-ui.d.ts` gives each component's props, defaults and import path; for others, read the kit's `dist/ui/<name>.d.ts`.

- `ui/toast`, `ui/dialog`, `ui/menu`, `ui/tooltip`, `ui/command-palette` and `ui/sidebar-search` import from `@corbits/react-ui/ui/<name>`. Dialog, menu and tooltip first need `@radix-ui/react-dialog`, `@radix-ui/react-dropdown-menu` and `@radix-ui/react-tooltip` in the client.
- Style with token utilities such as `bg-background`. A link styled as a button is `<Button asChild>` around `Link`.
- Theme overrides go in `client/src/styles.css` after the theme import: apps default to light mode on `:root, .light`, with dark mode toggled via `.dark`; `--font-sans` and `--font-mono` in `@theme inline`. A design's Google Fonts `@import` lines from `.builder/tokens.css` go at the very top.

## Sign-in

An app with sign-in calls `seedDemoAccount({ has, create })` from `server/src/demo-account.ts` once it has an account store, and offers a one-click "Try demo account" button on the sign-in screen when `isDemoEnabled()` is true (outside production). Both disable automatically when `NODE_ENV=production` (`bun run start`), so the published app needs its own way to make a first account. Without sign-in, delete `server/src/demo-account.ts`.

## Commands, from the root

`bun run dev` runs the client on `CLIENT_PORT` and the API on `PORT`, reloading on change; `bun run start` serves the built app on `PORT`; also `typecheck` and `build`. Add a dependency with `bun add` in the package that imports it, so `bun.lock` stays in step for frozen installs.
