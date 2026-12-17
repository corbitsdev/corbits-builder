# @corbits-builder/plugin

Owns the plugin SDK contract for manifests, surfaces, directors, intents, and UI slots.

## Public surface

Exports from `src/`:

- Definitions: `definePlugin`, `definePlan`, `defineSurface` (`Surface`, `isSurface`), `defineDirector` (`Director`, `isDirector`), `defineIntent` (`Intent`, `isIntent`, `bindIntents`).
- UI contracts: `UiSlot`, `surfacePlacement` (with `checkSurfacePlacement` for the refusals alone), `SurfaceStatus`.
- Project reads: `ProjectRead`, which a surface's `state` and an intent's `run` read: values, settings, facts, the plan, runs as `RunRead`, plan steps as `PlanStepRead`, and the project's saved artifacts as `ArtifactRead` (id, kind, version, when filed, approved version), without their content. `coordinator.working` says the coordinator has a waking message it has not finished with; `coordinator.settledAt` is when it last finished with all of them.
- Surface status: a stateful surface in a main-pane slot (`stage`, `canvas`, `corner`, `rail`) may declare `status`, where it stands in a word or two: a `label` that names its subject as well as where it stands ("Publish failed"), an `icon`, and a `tone` from `neutral` to `failed`. The host decides where it shows, the same for every plugin: every shown main-pane surface has a row in the project sidebar's Live group, with its status, or its tab label without one; a `corner` surface (`surfacePlacement(...).topRight`) is also listed at the room's top right, drawn the same way.
- Subpaths: `./settings`; `./testing` for tests, with `fakeProjectRead`.

## Intent

Defines everything a plugin declares without importing host code. Keeps `plugins/*` decoupled from `apps/server` and `apps/web`.
