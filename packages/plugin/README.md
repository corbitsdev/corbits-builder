# @corbits-builder/plugin

Owns the plugin SDK contract for manifests, surfaces, directors, intents, and UI slots.

## Public surface

Exports from `src/`:

- Definitions: `definePlugin`, `definePlan`, `defineSurface` (`Surface`, `isSurface`), `defineDirector` (`Director`, `isDirector`), `defineIntent` (`Intent`, `isIntent`, `bindIntents`).
- UI contracts: `UiSlot`, `PersistenceMode`, `resolveSlot`, `surfacePlacement`.
- Subpaths: `./server-key`, `./settings`.

## Intent

Defines everything a plugin declares without importing host code. Keeps `plugins/*` decoupled from `apps/server` and `apps/web`.
