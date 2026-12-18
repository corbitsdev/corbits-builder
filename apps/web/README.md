# Interface

The Builder web interface built with Vite, React, TanStack Query, and CSS Modules. Users sign in, talk with the coordinator, review documents, pick designs, and preview apps.

## Connection

The app calls `apps/server` over HTTP using `src/api/` and shared contracts in `packages/schemas`. It never imports server or database code. In development, Vite proxies `/api` to `UI_SERVER_ORIGIN` (configured in `environment.ts` with `UI_PORT`).

## Layout

- `src/main.tsx`, `src/App.tsx`: entry point and top-level routing.
- `src/config.ts`: product name and user-visible wording outside plugin screens.
- `src/pages/`: sign-in, library, settings, providers, and `workspace/`.
- `src/api/`: typed HTTP calls to server routes.
- `src/queries/`: TanStack Query keys and shared client.
- `DESIGN.md`: workspace layout and styling contract.

## Commands

Run `bun run dev` here for live reload and CSS Module types. Run `bun run web` at the root to serve without CSS type watching. Run `bun run check` at the root to type-check and lint.
