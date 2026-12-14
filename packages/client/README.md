# Client

`@corbits-builder/client`: a typed client for the hub's authenticated HTTP API.
`createProductApiClient` returns one object with a method for each hub
operation the interface uses, and failed calls throw `ProductApiError`.

## Where it fits

It imports only [`packages/schemas`][schemas] and talks HTTP to the
[hub][hub]; it never touches the database or Corbits Core. The
[interface][ui] and the end-to-end tests both use it, so the interface is
never the only way to reach an operation.

## Layout

- `src/index.ts`: `createProductApiClient` and the exported types.
- `src/client/`: one module per area (auth, projects, artifacts,
  conversations, credentials, invitations, reviews, roles,
  settings); `shared.ts` holds the request plumbing and error type.

## Working on it

Add a method in the module for its area, and keep request and response
shapes in `packages/schemas`. `bun run typecheck` checks this workspace with
the others. The API itself is tested against a running hub, as
[DEV.md][dev] describes.

[schemas]: https://github.com/corbitsdev/corbits-builder/tree/main/packages/schemas
[hub]: https://github.com/corbitsdev/corbits-builder/tree/main/apps/hub
[ui]: https://github.com/corbitsdev/corbits-builder/tree/main/apps/web
[dev]: https://github.com/corbitsdev/corbits-builder/blob/main/docs/DEV.md
